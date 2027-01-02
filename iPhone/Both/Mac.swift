import Foundation
import Synchronization

/// The planner on the Mac. Tailscale carries every request and tells the Mac whose phone it is, so there is no password to keep.
enum Mac {
  enum Answer: Sendable {
    case ok(Data, tag: String?, made: Double), same
    /// The Mac won't make this change.
    case refused(String)
    /// It wanted to and couldn't, so it's worth another try.
    case trouble(String)
    case away
  }

  /// iOS drops the connections of a sleeping app without telling it, and a request sent on a dead one waits out its whole time limit. So a pause means a fresh one.
  private static let line = Mutex<(session: URLSession, used: Date)>((fresh(), .now))
  private static func fresh() -> URLSession {
    let c = URLSessionConfiguration.ephemeral
    c.timeoutIntervalForRequest = 10; c.timeoutIntervalForResource = 20; c.waitsForConnectivity = false
    return URLSession(configuration: c)
  }
  private static func session() -> URLSession {
    line.withLock {
      if abs($0.used.timeIntervalSinceNow) > 10 { $0.session.finishTasksAndInvalidate(); $0.session = fresh() }
      $0.used = .now
      return $0.session
    }
  }

  static var address: URL? {
    #if DEBUG
    if let test = ProcessInfo.processInfo.environment["PLANNER_TEST"] ?? Shelf.defaults.string(forKey: "test address") { return URL(string: test) }
    #endif
    guard let host = Bundle.main.object(forInfoDictionaryKey: "PlannerMac") as? String, !host.isEmpty else { return nil }
    return URL(string: "https://\(host)")
  }

  static func ask(_ path: String, body: Data? = nil, tag: String? = nil) async -> Answer {
    guard let url = address?.appending(path: path) else { return .away }
    var r = URLRequest(url: url)
    if let body { r.httpMethod = "POST"; r.httpBody = body; r.setValue("application/json", forHTTPHeaderField: "Content-Type") }
    if let tag { r.setValue(tag, forHTTPHeaderField: "If-None-Match") }
    #if DEBUG
    if url.host() == "localhost" { r.setValue("test@example.com", forHTTPHeaderField: "Tailscale-User-Login") } // a pretend planner has no Tailscale in front
    #endif
    guard let (data, answer) = try? await session().data(for: r), let http = answer as? HTTPURLResponse else { return .away }
    let why = { (try? JSONDecoder().decode([String: String].self, from: data))?["error"] }
    switch http.statusCode {
    case 200: return .ok(data, tag: http.value(forHTTPHeaderField: "ETag"), made: http.value(forHTTPHeaderField: "Planner-Made").flatMap { Double($0) } ?? 0)
    case 304: return .same
    case 400: return .refused(why() ?? "Your Mac couldn't save that change.")
    case 500: return .trouble(why() ?? "Your Mac had trouble with that.")
    default: return .away
    }
  }
}

/// Sends changes and fetches the latest. The app, the widgets and the reminder buttons all go through here.
actor Sync {
  static let shared = Sync()
  struct Result: Sendable {
    /// The Mac answered, and its latest plan is on this phone.
    var reached = false
    /// There's something new to show.
    var changed = false
    /// The changes the Mac has now.
    var sent = Set<String>()
    /// Why the change he just made isn't saved anywhere. Other problems wait in `Shelf.problems`.
    var lost: String?
  }

  /// Keeps a change on the phone, so it shows at once, then sends it. Without a connection it waits and goes out later.
  func act(_ ops: [Op], key: String = UUID().uuidString) async -> Result {
    let o = Outgoing(key: key, ops: ops, at: .now)
    if Shelf.add(o) { return await refresh() }
    // No room to keep it. Then the Mac has to take it right now.
    var lost: String?
    switch await send(o) {
    case .ok, .same: break
    case .refused(let why), .trouble(let why): lost = why
    case .away: lost = "Your iPhone had no room to keep that change and your Mac didn't answer, so it isn't saved."
    }
    var r = await refresh()
    if lost == nil { r.sent.insert(key) } else { r.lost = lost }
    return r
  }

  private var line: [Task<Result, Never>] = []
  /// One at a time, so a change isn't sent twice and an older answer can't replace a newer one. Whoever asks while one is running shares the next, which sees everything that's waiting by then.
  func refresh() async -> Result {
    if line.count > 1 { return await line[1].value }
    let before = line.first
    let mine = Task {
      var r = Result()
      if let before, await !before.value.reached {} else { r = await once() } // just found out that the Mac is away
      line.removeFirst()
      return r
    }
    line.append(mine)
    return await mine.value
  }
  private func once() async -> Result {
    var result = Result(), held = Set<String>()
    for o in Shelf.waiting() {
      if !held.isDisjoint(with: o.notes) { held.formUnion(o.notes); continue } // the order matters
      guard Shelf.going(o) else { continue }
      switch await send(o) {
      case .ok, .same: result.sent.insert(o.id)
      case .refused(let why): Shelf.refuse(o, why); result.changed = true
      case .trouble(let why): Shelf.stuck(o, "\(why) It stays on your iPhone and goes out again later."); held.formUnion(o.notes)
      case .away: Shelf.away = .now; return result // so the rest waits too
      }
    }
    var wrong: String?
    switch await Mac.ask("phone/state", tag: result.sent.isEmpty ? Shelf.readTag() : nil) {
    case .ok(let data, let tag, let made):
      result.reached = Shelf.take(data, tag: tag, made: made, sent: result.sent); result.changed = result.reached || result.changed
      if !result.reached { wrong = "Your iPhone couldn't store the latest plan. Check that it has free space." }
    case .same: result.reached = true
    case .refused(let why), .trouble(let why): wrong = why
    case .away: Shelf.away = .now
    }
    if result.reached { Shelf.updated = .now; Shelf.away = nil; Shelf.trouble = nil }
    if let wrong, wrong != Shelf.trouble { Shelf.trouble = wrong; Shelf.tell(wrong) }
    return result
  }
  private func send(_ o: Outgoing) async -> Mac.Answer {
    struct Body: Encodable { var key: String, ops: [Op]? = nil, at: Double? = nil }
    struct Part: Decodable { var left: String? }
    guard let body = try? JSONEncoder().encode(o.undo ? Body(key: o.key) : Body(key: o.key, ops: o.ops, at: o.at.timeIntervalSince1970)) else { return .refused("Your iPhone couldn't send that change.") }
    let answer = await Mac.ask(o.undo ? "phone/undo" : "phone/change", body: body)
    if case .ok(let data, _, _) = answer, let left = (try? JSONDecoder().decode(Part.self, from: data))?.left { Shelf.tell(left) }
    return answer
  }

  /// The widgets' way to get the latest: the state for the app, then the finished picture when it changed or is getting old.
  func look() async -> Picture? {
    let old = Shelf.readPicture()
    if let old, let away = Shelf.away, abs(away.timeIntervalSinceNow) < 60 { return old } // no use asking again yet
    let reached = await refresh().reached, tag = Shelf.readTag() ?? ""
    await Reminders.tell()
    if let old, !reached || (tag == Shelf.pictureTag && Date.now.timeIntervalSince1970 - (old.plans.first?.at ?? 0) < 600) { return old }
    struct Body: Encodable { var prefs = Prefs.load(), zone = TimeZone.current.identifier }
    guard reached, let body = try? JSONEncoder().encode(Body()), case .ok(let data, _, _) = await Mac.ask("phone/picture", body: body), let new = try? JSONDecoder().decode(Picture.self, from: data) else { return old }
    Shelf.savePicture(data, tag: tag)
    await Reminders.set(new.reminders)
    return new
  }

  enum Undone: Equatable, Sendable { case yes, no(String), tryAgain(String) }
  /// Takes a change back, wherever it is by now.
  func undo(_ key: String) async -> Undone {
    switch Shelf.takeBack(key) {
    case .gone: return .yes
    case .failed: return .tryAgain("Your iPhone couldn't take that back.")
    case .waiting: _ = await refresh(); return .yes // gone here at once, and the Mac hears about it before anything newer
    case .sent:
      let answer = await send(Outgoing(key: key, ops: [], at: .now, undo: true))
      if case .away = answer { return .tryAgain("Your Mac didn't answer, so that isn't undone yet.") }
      _ = await refresh()
      switch answer {
      case .refused(let why): return .no(why)
      case .trouble(let why): return .tryAgain(why)
      default: return .yes
      }
    }
  }
}
