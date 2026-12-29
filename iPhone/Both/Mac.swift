import Foundation
import Synchronization

/// The planner on the Mac. Tailscale carries every request and tells the Mac whose phone it is, so there is no password to keep.
enum Mac {
  enum Answer: Sendable { case ok(Data, tag: String?), same, refused(String), away }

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
    if let test = Shelf.defaults.string(forKey: "test address") { return URL(string: test) }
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
    switch http.statusCode {
    case 200: return .ok(data, tag: http.value(forHTTPHeaderField: "ETag"))
    case 304: return .same
    case 400: return .refused((try? JSONDecoder().decode([String: String].self, from: data))?["error"] ?? "The Mac couldn't save that change.")
    default: return .away
    }
  }
}

/// Sends changes and fetches the latest. The app, the widgets and the reminder buttons all go through here.
actor Sync {
  static let shared = Sync()
  struct Result: Sendable { var reached = false, problem: String?, undo: String? }
  private struct Sent: Decodable { var undo: String }

  /// Shows a change at once, then sends it. Without a connection it waits and goes out later.
  func act(_ ops: [Op], key: String = UUID().uuidString) async -> Result {
    Shelf.add(Outgoing(key: key, ops: ops, at: .now))
    return await refresh(watch: key)
  }

  func refresh(watch: String? = nil) async -> Result {
    var result = Result(), sent = Set<String>()
    for o in Shelf.waiting() {
      struct Body: Encodable { var key: String, ops: [Op] }
      guard let body = try? JSONEncoder().encode(Body(key: o.key, ops: o.ops)) else { Shelf.drop([o.key]); continue }
      switch await Mac.ask("phone/change", body: body) {
      case .ok(let data, _):
        sent.insert(o.key)
        if o.key == watch { result.undo = (try? JSONDecoder().decode(Sent.self, from: data))?.undo }
      case .refused(let why): Shelf.drop([o.key]); result.problem = why
      case .same, .away: return result // the order matters, so the rest waits too
      }
    }
    switch await Mac.ask("phone/state", tag: sent.isEmpty ? Shelf.readTag() : nil) {
    case .ok(let data, let tag): Shelf.take(data, tag: tag, sent: sent); Shelf.updated = .now; result.reached = true
    case .same: Shelf.updated = .now; result.reached = true
    case .refused(let why): result.problem = why
    case .away: break
    }
    return result
  }

  /// The widgets' way to get the latest: the state for the app, then the finished picture when it changed or is getting old.
  func look() async -> Picture? {
    let old = Shelf.readPicture(), reached = await refresh().reached, tag = Shelf.readTag() ?? ""
    if let old, !reached || (tag == Shelf.pictureTag && Date.now.timeIntervalSince1970 - (old.plans.first?.at ?? 0) < 600) { return old }
    struct Body: Encodable { var prefs = Prefs.load(), zone = TimeZone.current.identifier }
    guard reached, let body = try? JSONEncoder().encode(Body()), case .ok(let data, _) = await Mac.ask("phone/picture", body: body), let new = try? JSONDecoder().decode(Picture.self, from: data) else { return old }
    Shelf.savePicture(data, tag: tag)
    await Reminders.set(new.reminders)
    return new
  }

  func undo(_ token: String) async -> Result {
    let answer = await Mac.ask("phone/undo", body: try? JSONEncoder().encode(["token": token]))
    var result = await refresh()
    if case .refused(let why) = answer { result.problem = why }
    if case .away = answer { result.problem = "Your Mac didn't answer, so nothing was undone." }
    return result
  }
}
