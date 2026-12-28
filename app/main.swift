// Planner.app: opens the planner in its own window, keeps the server running while it's open,
// copies events from the Mac's calendar for the server, and runs Apple's built-in model.
// With "--calendar PID" it has no window: it keeps the calendar copy fresh for the website until that server stops.
// With "--school canvas" or "--school gradescope" it reads assignments from that site and prints them (see School below).
import AppKit
import EventKit
import FoundationModels
import WebKit

setvbuf(stdout, nil, _IOLBF, 0)
if CommandLine.arguments.contains("--model") { await runModel(); exit(0) }

// MARK: - Plain text to plans

@Generable struct Plan {
    @Guide(description: "The words from the text that belong to this plan, copied exactly, including any day, time or deadline words")
    var words: String
    @Guide(description: "The part of life it belongs to", .anyOf(["Classes", "Internships", "Tutoring", "Projects", "Personal"]))
    var area: String
    @Guide(description: "How many minutes it will probably take", .range(5...480))
    var minutes: Int
}
@Generable struct Plans { @Guide(description: "One entry for each separate plan in the text, in order") var plans: [Plan] }

func runModel() async {
    guard case .available = SystemLanguageModel.default.availability else { return }
    while let line = readLine() {
        guard let ask = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: String], let text = ask["text"], let key = ask["key"] else { continue }
        let session = LanguageModelSession(instructions: """
        You turn a college student's quick notes into separate plans for a planner. Make one plan for each separate thing to do. Never invent a plan and never leave one out.
        Classes is for homework, studying, exams and professors. Internships is for applications, resumes, recruiters and interviews. Tutoring is for lessons the student teaches to others. \
        Projects is for things the student builds. Personal is for everything else, such as health, family, friends, errands, chores, travel, sport and fun.
        \(ask["about"] ?? "")
        """)
        var reply: [String: Any] = ["key": key, "items": []]
        if let r = try? await session.respond(to: "Notes: \(text)", generating: Plans.self, options: GenerationOptions(samplingMode: .greedy)) {
            reply["items"] = r.content.plans.map { ["words": $0.words, "area": $0.area, "minutes": $0.minutes] as [String: Any] }
        }
        if let d = try? JSONSerialization.data(withJSONObject: reply) { print(String(decoding: d, as: UTF8.self)) }
    }
}

// MARK: - Calendar

@MainActor final class CalendarCopy {
    let store = EKEventStore(), file: URL
    private var waiting: Task<Void, Never>?
    init(folder: URL) { file = folder.appendingPathComponent("calendar.json") }

    func start() async {
        await read()
        NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.soon() } }
    }
    private func read() async {
        if (try? await store.requestFullAccessToEvents()) == true { copy(); return }
        var last = (try? Data(contentsOf: file)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? ["calendars": [], "events": []]
        last["status"] = "denied"; save(last) // keep the last copy, and ask again at the next refresh
    }
    func soon() { waiting?.cancel(); waiting = Task { try? await Task.sleep(for: .seconds(1)); if !Task.isCancelled { await read() } } }
    func refresh() { store.refreshSourcesIfNecessary(); soon() }

    private func copy() {
        let cals = store.calendars(for: .event)
        if cals.isEmpty { return } // the Mac's calendars aren't loaded yet, and it says so when they are
        let today = Calendar.current.startOfDay(for: .now), iso = ISO8601DateFormatter()
        let find = store.predicateForEvents(withStart: today.addingTimeInterval(-62 * 86400), end: today.addingTimeInterval(190 * 86400), calendars: cals)
        let events: [[String: Any]] = store.events(matching: find).filter { $0.status != .canceled }.map { e in
            let me = e.attendees?.first { $0.isCurrentUser }
            return ["id": "\(e.calendarItemIdentifier)/\(Int(e.startDate.timeIntervalSince1970))", "title": e.title ?? "Untitled", "start": iso.string(from: e.startDate), "end": iso.string(from: e.endDate),
                    "allDay": e.isAllDay, "calendar": e.calendar.calendarIdentifier, "free": e.availability == .free, "declined": me?.participantStatus == .declined, "place": e.location ?? ""]
        }
        save(["status": "ok", "copied": iso.string(from: .now), "events": events, "calendars": cals.map { c in
            let rgb = c.color.usingColorSpace(.sRGB) ?? .gray
            return ["id": c.calendarIdentifier, "title": c.title, "source": c.source.title, "extra": c.type == .birthday || c.type == .subscription,
                    "color": String(format: "#%02x%02x%02x", Int(rgb.redComponent * 255), Int(rgb.greenComponent * 255), Int(rgb.blueComponent * 255))] as [String: Any]
        }])
    }
    private func save(_ d: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: d) else { return }
        try? data.write(to: file, options: .atomic); try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    }
}

// MARK: - Window

@MainActor final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    let page = URL(string: ProcessInfo.processInfo.environment["PLANNER_URL"] ?? "http://127.0.0.1:8015")!
    let data = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Planner")
    var window: NSWindow!, web: WKWebView!, server: Process?, events: CalendarCopy!

    let serving: pid_t? = CommandLine.arguments.firstIndex(of: "--calendar").flatMap { CommandLine.arguments.indices.contains($0 + 1) ? pid_t(CommandLine.arguments[$0 + 1]) : nil }

    func applicationDidFinishLaunching(_: Notification) {
        try? FileManager.default.createDirectory(at: data, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        events = CalendarCopy(folder: data)
        Task { await events.start() }
        Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.events.refresh() } }
        if let serving {
            Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in MainActor.assumeIsolated { if kill(serving, 0) != 0, self?.window?.isVisible != true { NSApp.terminate(nil) } } }
        } else { show() }
    }
    func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows: Bool) -> Bool { if !hasVisibleWindows { show() }; return true }

    func show() {
        NSApp.setActivationPolicy(.regular)
        if window != nil { window.makeKeyAndOrderFront(nil); NSApp.activate(); return }
        NSApp.mainMenu = menu()
        let setup = WKWebViewConfiguration(); setup.applicationNameForUserAgent = "PlannerApp"
        web = WKWebView(frame: .zero, configuration: setup); web.navigationDelegate = self; web.uiDelegate = self; web.underPageBackgroundColor = .clear; web.setValue(false, forKey: "drawsBackground")
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1320, height: 880), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = "Planner"; window.titlebarAppearsTransparent = true; window.titleVisibility = .hidden; window.minSize = NSSize(width: 560, height: 560)
        window.contentView = web; window.center(); window.setFrameAutosaveName("Planner"); window.isReleasedWhenClosed = false; window.makeKeyAndOrderFront(nil); NSApp.activate()
        Task { await open() }
    }

    func running() async -> Bool {
        var r = URLRequest(url: page.appendingPathComponent("api/ping")); r.timeoutInterval = 2; r.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (d, _) = try? await URLSession.shared.data(for: r) else { return false }
        return String(decoding: d, as: UTF8.self).contains("\"planner\"")
    }
    func open() async {
        if !(await running()) {
            let p = Process(), folder = Bundle.main.object(forInfoDictionaryKey: "PlannerFolder") as? String ?? ""
            p.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
            p.arguments = [(folder as NSString).expandingTildeInPath + "/server.py", "--helper", Bundle.main.executablePath!]
            p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
            try? p.run(); server = p
            for _ in 0..<80 { if await running() { break }; try? await Task.sleep(for: .milliseconds(250)) }
        }
        if await running() { web.load(URLRequest(url: page)) } else {
            web.loadHTMLString("<body style='font:16px system-ui;padding:80px 40px;color:#1d2a3d;background:#eef3f5'><h2>The planner didn’t start</h2><p>Something else may be using port 8015. Quit Planner and open it again, or ask Claude or ChatGPT to look at the Low Power Planner folder.</p></body>", baseURL: nil)
        }
    }
    func applicationDidBecomeActive(_: Notification) { events?.refresh() }
    func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool {
        if serving == nil { return true }
        if window != nil { NSApp.setActivationPolicy(.accessory) } // keep copying the calendar for the website
        return false
    }
    func applicationWillTerminate(_: Notification) { server?.terminate() }

    // Links to Obsidian, chats and websites open in their own apps.
    func webView(_: WKWebView, decidePolicyFor a: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let u = a.request.url, u.scheme != "about", u.host != page.host else { return .allow }
        if ["obsidian", "claude", "codex", "https"].contains(u.scheme) { NSWorkspace.shared.open(u) }
        return .cancel
    }
    func webView(_: WKWebView, createWebViewWith _: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
        if let u = a.request.url, ["obsidian", "claude", "codex", "https"].contains(u.scheme) { NSWorkspace.shared.open(u) }
        return nil
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { w.reload() }

    @objc func reload() { events.refresh(); web.reload() }
    @objc func write() { web.evaluateJavaScript("location.hash = 'plan'") }
    func menu() -> NSMenu {
        let bar = NSMenu()
        func add(_ title: String, _ items: [(String, Selector?, String)]) {
            let top = NSMenuItem(), m = NSMenu(title: title)
            for (t, s, k) in items { t == "-" ? m.addItem(.separator()) : { m.addItem(withTitle: t, action: s, keyEquivalent: k) }() }
            top.submenu = m; bar.addItem(top)
        }
        add("Planner", [("Hide Planner", #selector(NSApplication.hide(_:)), "h"), ("-", nil, ""), ("Quit Planner", #selector(NSApplication.terminate(_:)), "q")])
        add("File", [("Write Plans", #selector(write), "n"), ("Close Window", #selector(NSWindow.performClose(_:)), "w")])
        add("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"), ("-", nil, ""), ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
        add("View", [("Reload", #selector(reload), "r"), ("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f")])
        add("Window", [("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m")])
        return bar
    }
}

// MARK: - Canvas and Gradescope

/// Opens the real site so the owner can sign in himself, then prints his assignments for the server and closes.
/// "--quiet" never shows a window: it uses the earlier sign-in, or reports that there isn't one. "--forget" signs the planner out.
/// Passwords go straight to the site's own page. This only reads pages; it never submits or changes anything.
@MainActor final class School: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate {
    let kind: String, site: URL, quiet = CommandLine.arguments.contains("--quiet")
    let store = WKWebsiteDataStore(forIdentifier: UUID(uuidString: "5C0F7E0A-6B1D-4F5E-9C55-0B8A2D3E4F61")!)
    var window: NSWindow?, web: WKWebView!, reading = false, looks = 0

    init?(_ args: [String]) {
        func after(_ k: String) -> String? { args.firstIndex(of: k).flatMap { args.indices.contains($0 + 1) ? args[$0 + 1] : nil } }
        guard let k = after("--school"), ["canvas", "gradescope"].contains(k), let s = after("--site").flatMap(URL.init(string:)), s.host != nil else { return nil }
        kind = k; site = s
    }
    func done(_ d: [String: Any]) { if let j = try? JSONSerialization.data(withJSONObject: d) { print(String(decoding: j, as: UTF8.self)) }; exit(0) }

    func applicationDidFinishLaunching(_: Notification) {
        if CommandLine.arguments.contains("--forget") {
            Task { for c in await store.httpCookieStore.allCookies() where ours(c) { await store.httpCookieStore.deleteCookie(c) }; done(["signedIn": false]) }
            return
        }
        let setup = WKWebViewConfiguration(); setup.websiteDataStore = store; setup.applicationNameForUserAgent = "Version/19.0 Safari/605.1.15"
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 980, height: 760), configuration: setup); web.navigationDelegate = self; web.uiDelegate = self
        if !quiet {
            NSApp.mainMenu = editMenu()
            let w = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
            w.title = "Sign in to \(kind == "canvas" ? "Canvas" : "Gradescope")"; w.contentView = web; w.delegate = self; w.isReleasedWhenClosed = false
            w.center(); w.makeKeyAndOrderFront(nil); w.orderFrontRegardless(); NSApp.activate(ignoringOtherApps: true); window = w
        } else { Task { try? await Task.sleep(for: .seconds(75)); done([:]) } }
        web.load(URLRequest(url: kind == "canvas" ? site : site.appendingPathComponent(quiet ? "account" : "login")))
    }
    func windowWillClose(_: Notification) { if !reading { done(["signedIn": false, "closed": true]) } }
    func webView(_ w: WKWebView, didCommit _: WKNavigation!) { window?.subtitle = w.url?.host ?? "" } // so it's clear whose page asks for the password
    func webView(_: WKWebView, didFinish _: WKNavigation!) { Task { await look() } }
    func webView(_: WKWebView, didFail _: WKNavigation!, withError _: Error) { if quiet { done([:]) } }
    func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError e: Error) { if quiet { done([:]) } }
    func webView(_ w: WKWebView, createWebViewWith _: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? { w.load(a.request); return nil }
    func ours(_ c: HTTPCookie) -> Bool { let d = c.domain.hasPrefix(".") ? String(c.domain.dropFirst()) : c.domain, h = site.host!; return h == d || h.hasSuffix("." + d) }

    /// Back on the site after a page loads? Then see whether he's signed in.
    func look() async {
        guard !reading, web.url?.host == site.host, web.url?.port == site.port else {
            if quiet, !reading { try? await Task.sleep(for: .seconds(8)); if !reading, web.url?.host != site.host { done(["signedIn": false]) } } // sent off to a sign-in page
            return
        }
        reading = true
        if let r = try? await web.callAsyncJavaScript(kind == "canvas" ? canvas : gradescope, contentWorld: .defaultClient) as? [String: Any], r["signedIn"] as? Bool == true {
            // The site's own sign-in lasts until the browser quits. Keeping it a month saves signing in at every check. The school's sign-in page isn't kept.
            for c in await store.httpCookieStore.allCookies() where ours(c) && c.isSessionOnly {
                var p = c.properties ?? [:]; p[.expires] = Date(timeIntervalSinceNow: 30 * 86400); p[.discard] = nil
                if let kept = HTTPCookie(properties: p) { await store.httpCookieStore.setCookie(kept) }
            }
            try? await Task.sleep(for: .seconds(1)) // let the cookies reach the disk
            done(r)
        }
        reading = false; looks += 1
        if quiet { done(["signedIn": false]) }
    }

    let canvas = """
    const get = async u => { const r = await fetch(u, { headers: { Accept: 'application/json' } }); if (!r.ok) return null; const t = await r.text(); try { return [JSON.parse(t.replace(/^while\\(1\\);/, '')), r] } catch { return null } }
    const me = await get('/api/v1/users/self/profile')
    if (!me || !me[0].id) return { signedIn: false }
    const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), items = []
    let next = `/api/v1/planner/items?start_date=${day(-14)}&end_date=${day(180)}&per_page=100`
    for (let i = 0; next && i < 12; i++) {
      const page = await get(next); if (!page) break
      items.push(...page[0].map(x => ({ plannable_type: x.plannable_type, plannable_id: x.plannable_id, context_name: x.context_name, html_url: x.html_url, submissions: x.submissions, plannable: { title: x.plannable?.title, name: x.plannable?.name, due_at: x.plannable?.due_at, assignment_id: x.plannable?.assignment_id } })))
      const more = (page[1].headers.get('Link') || '').match(/<([^>]+)>; rel="next"/); next = more ? more[1] : null
    }
    return { signedIn: true, feed: me[0].calendar?.ics || '', items: JSON.parse(JSON.stringify(items)) }
    """
    let gradescope = """
    const r = await fetch('/account'); if (!r.ok || /\\/login/.test(r.url)) return { signedIn: false }
    const page = new DOMParser().parseFromString(await r.text(), 'text/html')
    if (!page.querySelector('#account-show, .courseList')) return { signedIn: false }
    const links = [...page.querySelectorAll('.courseList a[href^="/courses/"]')].filter(a => !a.closest('.courseList--inactiveCourses')).slice(0, 14), courses = []
    for (const a of links) {
      const id = (a.getAttribute('href').match(/courses\\/(\\d+)/) || [])[1]; if (!id || courses.some(c => c.id === id)) continue
      const c = await fetch('/courses/' + id); if (!c.ok) continue
      courses.push({ id, name: (a.querySelector('.courseBox--shortname')?.textContent || '').trim(), page: await c.text() })
    }
    return { signedIn: true, courses }
    """
}

@MainActor func editMenu() -> NSMenu { // without it, paste and select all don't work in the window
    let bar = NSMenu(), first = NSMenuItem(), edit = NSMenuItem(), a = NSMenu(), e = NSMenu(title: "Edit")
    a.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    for (t, s, k) in [("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")] { e.addItem(withTitle: t, action: s, keyEquivalent: k) }
    first.submenu = a; edit.submenu = e; bar.addItem(first); bar.addItem(edit); return bar
}

if CommandLine.arguments.contains("--school") {
    guard let school = School(CommandLine.arguments) else { exit(2) }
    let app = NSApplication.shared
    app.setActivationPolicy(school.quiet || CommandLine.arguments.contains("--forget") ? .prohibited : .regular)
    app.delegate = school; app.run()
}

let app = NSApplication.shared, delegate = App()
app.setActivationPolicy(delegate.serving == nil ? .regular : .accessory); app.delegate = delegate
app.run()
