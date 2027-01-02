import SwiftUI
import UserNotifications
import WidgetKit

@MainActor @Observable
final class Store {
  static let shared = Store()
  enum Page: Hashable { case today, tasks, search }
  /// `undo` is the name of the change that can still be taken back.
  struct Said: Equatable { var text: String, undo: String?, bad = false; let id = UUID() }

  private(set) var plan: Plan?
  private(set) var loaded = false
  private(set) var reached = true
  private(set) var working = false
  /// Changes the Mac doesn't have yet, and how many of those it couldn't save so far.
  private(set) var waiting = 0
  private(set) var stuck = 0
  private(set) var updated: Date?
  var said: Said?
  var page = Page.today
  var day = ""
  var task: Row?
  var adding = false
  var settings = false
  /// A tapped widget or reminder can come before the plan is there.
  private var wanted: String?
  /// When the widgets last followed.
  private var spreadAt = Date.distantPast

  init() {
    NotificationCenter.default.addObserver(forName: .addTask, object: nil, queue: .main) { _ in MainActor.assumeIsolated { Store.shared.checkAdd() } }
  }

  /// Works out the plan from what's on the phone.
  func load() async {
    if let fresh = await Task.detached(priority: .userInitiated, operation: { Rules.shared.plans().first }).value { withAnimation(.snappy) { plan = fresh } }
    count(); loaded = true
    if !(plan?.days.contains { $0.day == day } ?? false) { day = plan?.today ?? "" }
    if let id = wanted, let row = plan?.row(id) { task = row; wanted = nil }
  }
  private func count() { let all = Shelf.waiting(); waiting = all.count; stuck = all.count(where: \.stuck); updated = Shelf.updated }

  /// While the app is open: now and every minute, sooner while something still has to go out.
  func watch() async {
    while !Task.isCancelled {
      await refresh()
      try? await Task.sleep(for: .seconds(waiting > 0 || !reached ? 20 : 60))
    }
  }
  func refresh() async {
    checkAdd()
    if plan == nil || plan?.today != Reminders.localDay(.now) || Date.now.timeIntervalSince1970 - (plan?.at ?? 0) > 300 { await load() }
    working = true
    let r = await Sync.shared.refresh()
    working = false; reached = r.reached
    complain()
    if r.changed || plan == nil { await load() } else { count() }
    if r.changed || abs(spreadAt.timeIntervalSinceNow) > 600 { await spread() } // suggested times move on with the day
  }
  /// Says why something wasn't saved.
  @discardableResult private func complain(_ more: String? = nil) -> Bool {
    let why = Shelf.problems() + [more].compactMap { $0 }
    if !why.isEmpty { said = Said(text: why.joined(separator: " "), undo: nil, bad: true) }
    return !why.isEmpty
  }
  func act(_ ops: [Op], _ text: String) async {
    let key = UUID().uuidString, hold = Hold()
    defer { hold.end() }
    // Shown at once. The Mac hears about it right after.
    async let sending = Sync.shared.act(ops, key: key)
    try? await Task.sleep(for: .milliseconds(60))
    await load()
    let r = await sending
    reached = r.reached
    if !complain(r.lost) { said = Said(text: Shelf.waiting().contains { $0.key == key } ? "\(text). Your Mac gets it later." : text, undo: key) }
    await load(); await spread()
  }
  func undo(_ key: String) async {
    let hold = Hold()
    defer { hold.end() }
    said = nil
    async let asking = Sync.shared.undo(key)
    try? await Task.sleep(for: .milliseconds(60))
    await load()
    switch await asking {
    case .yes: complain()
    case .no(let why): complain(why)
    case .tryAgain(let why): said = Said(text: why, undo: key, bad: true)
    }
    await load(); await spread()
  }
  /// Widgets and reminders follow every change.
  func spread() async {
    spreadAt = .now
    await Task.detached(priority: .utility) { Rules.shared.draw() }.value
    WidgetCenter.shared.reloadAllTimelines()
    await Reminders.renew()
  }

  func finish(_ row: Row) { Task { await act([.finish(row)], row.repeats.isEmpty ? "Finished \(row.title)" : "Done for this time") } }
  func accept(_ row: Row) { Task { await act([.accept(row)], "\(row.title) is set for \(row.dayName.lowercased() == "today" ? "" : "\(row.dayName) ")\(row.clock)") } }
  /// Every suggested time of a day at once, the way "Accept all" works on the Mac.
  func accept(all rows: [Row]) { Task { await act(rows.map { .accept($0) }, "\(rows.count) tasks are on your calendar") } }
  func tomorrow(_ row: Row) {
    let t = Reminders.localDay(Calendar.current.date(byAdding: .day, value: 1, to: .now) ?? .now)
    Task { await act([.update(row, ["day": .text(t)])], "Moved to tomorrow") }
  }

  func open(_ url: URL) {
    switch url.host() {
    case "add": adding = true
    case "task": if let id = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "id" })?.value { show(task: id) }
    default: show(day: plan?.today ?? "")
    }
  }
  func show(task id: String) { if let row = plan?.row(id) { adding = false; settings = false; task = row } else { wanted = id; Task { await load() } } }
  func show(day d: String) { page = .today; task = nil; if !d.isEmpty { day = d } }
  func checkAdd() { if Shelf.defaults.bool(forKey: "add") { Shelf.defaults.removeObject(forKey: "add"); adding = true } }
}

/// Keeps the app running for the seconds it takes to send, even if he leaves it right after a tap.
@MainActor private final class Hold {
  private var id = UIBackgroundTaskIdentifier.invalid
  init() { id = UIApplication.shared.beginBackgroundTask { self.end() } }
  func end() { if id != .invalid { UIApplication.shared.endBackgroundTask(id); id = .invalid } }
}
