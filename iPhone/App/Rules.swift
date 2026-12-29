import Foundation
import UserNotifications
import JavaScriptCore

/// Runs the planner's own rules, so the phone suggests the same times as the Mac.
final class Rules: @unchecked Sendable {
  static let shared = Rules()
  private let lock = NSLock()
  private var js: JSContext?

  private func call(_ name: String, _ with: [Any], file: String = "rules") -> Data? {
    lock.withLock {
      #if DEBUG
      let began = Date.now
      defer { NSLog("Planner rules: %@ took %.0f ms, %.1f MB free of the limit", name, Date.now.timeIntervalSince(began) * 1000, Double(os_proc_available_memory()) / 1e6) }
      #endif
      if js == nil { js = JSContext() }
      guard let js else { return nil }
      js.exception = nil
      if js.objectForKeyedSubscript(name)?.isUndefined ?? true {
        guard let url = Bundle.main.url(forResource: file, withExtension: "js"), let code = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        js.evaluateScript(code)
      }
      let out = js.objectForKeyedSubscript(name)?.call(withArguments: with)
      if let error = js.exception { NSLog("Planner rules: %@", error.toString() ?? "unknown"); return nil }
      return out?.toString().map { Data($0.utf8) }
    }
  }
  private func text(_ value: some Encodable) -> String { (try? JSONEncoder().encode(value)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]" }

  /// The planner as it looks at each of these moments. Suggested times move on as the day goes by.
  func plans(at times: [Date] = [.now], days: Int = 7) -> [Plan] {
    guard let state = Shelf.readState() else { return [] }
    return call("plans", [state, text(Shelf.waiting()), times.map { $0.timeIntervalSince1970 * 1000 }, days]).flatMap { try? JSONDecoder().decode([Plan].self, from: $0) } ?? []
  }
  func reminders(_ prefs: Prefs, now: Date = .now) -> [Reminder]? {
    guard let state = Shelf.readState() else { return nil }
    return call("reminders", [state, text(Shelf.waiting()), text(prefs), now.timeIntervalSince1970 * 1000]).flatMap { try? JSONDecoder().decode([Reminder].self, from: $0) }
  }
  /// The widgets' picture, saved for them so they follow the app at once.
  func draw() {
    guard let state = Shelf.readState() else { return }
    let tag = Shelf.readTag() ?? ""
    guard let data = call("picture", [state, text(Shelf.waiting()), text(Prefs.load()), Date.now.timeIntervalSince1970 * 1000]) else { return }
    Shelf.savePicture(data, tag: tag)
  }
  func drafts(_ words: String, day: String = "", now: Date = .now) -> [Draft] {
    struct Names: Decodable { var names: [String: [String]] }
    guard let state = Shelf.readState(), let names = try? JSONDecoder().decode(Names.self, from: Data(state.utf8)).names else { return [] }
    return call("drafts", [words, text(names), day, now.timeIntervalSince1970 * 1000], file: "words").flatMap { try? JSONDecoder().decode([Draft].self, from: $0) } ?? []
  }
}

extension Reminders {
  /// Replaces what was set before with what the planner says now.
  static func renew() async { if let all = Rules.shared.reminders(Prefs.load()) { await set(all) } }
  /// Asks once, as soon as there are tasks to remind him of. After that iOS keeps the answer, and Settings shows it.
  static func ask() async {
    let center = UNUserNotificationCenter.current()
    guard await center.notificationSettings().authorizationStatus == .notDetermined, (try? await center.requestAuthorization(options: [.alert, .sound])) == true else { return }
    await renew()
  }
}
