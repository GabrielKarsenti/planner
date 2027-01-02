import Foundation
import UserNotifications

/// Sets the coming week's reminders on the phone itself, so they arrive even when the Mac sleeps.
enum Reminders {
  enum Button: String { case done, hour, tomorrow }

  static func prepare() {
    func button(_ b: Button, _ title: String, _ icon: String) -> UNNotificationAction { UNNotificationAction(identifier: b.rawValue, title: title, icon: UNNotificationActionIcon(systemImageName: icon)) }
    let done = button(.done, "Done", "checkmark.circle"), hour = button(.hour, "In 1 Hour", "clock"), tomorrow = button(.tomorrow, "Tomorrow", "arrow.turn.up.right")
    let kinds = ["start": [done, hour, tomorrow], "repeat": [done], "due": [done], "new": [], "brief": []] // moving one round of a repeating task would move them all
    UNUserNotificationCenter.current().setNotificationCategories(Set(kinds.map { UNNotificationCategory(identifier: $0.key, actions: $0.value, intentIdentifiers: []) }))
  }

  static func set(_ all: [Reminder]) async {
    guard await allowed() else { return }
    let center = UNUserNotificationCenter.current()
    let old = Set(await center.pendingNotificationRequests().map(\.identifier)), new = Set(all.map(\.id))
    center.removePendingNotificationRequests(withIdentifiers: Array(old.subtracting(new)))
    for r in all { try? await center.add(request(r)) } // one with the same name is replaced
  }
  static func allowed() async -> Bool {
    #if DEBUG
    if ProcessInfo.processInfo.environment["PLANNER_SHELF"] != nil { return false } // the tests in test_iphone.py have no screen to show one on
    #endif
    return [.authorized, .provisional].contains(await UNUserNotificationCenter.current().notificationSettings().authorizationStatus)
  }
  /// Nothing should ring for a task that was just finished.
  static func drop(_ id: String) async {
    guard await allowed() else { return }
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: await center.pendingNotificationRequests().filter { $0.content.userInfo["item"] as? String == id }.map(\.identifier))
  }

  static func request(_ r: Reminder) -> UNNotificationRequest {
    let c = UNMutableNotificationContent()
    c.title = r.title; c.body = r.body; c.sound = .default
    c.categoryIdentifier = r.kind; c.threadIdentifier = r.kind == "brief" || r.kind == "due" ? "summary" : "tasks"
    c.relevanceScore = r.kind == "brief" ? 0.5 : 1
    c.userInfo = ["item": r.item, "day": r.day, "at": r.at]
    let when = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: Date(timeIntervalSince1970: r.at))
    return UNNotificationRequest(identifier: r.id, content: c, trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false))
  }

  /// What a button on a reminder does to the task.
  static func change(_ button: Button, row: Row, now: Date = .now) -> Op {
    switch button {
    case .done: return .finish(row)
    case .hour:
      let five = 300.0, next = Date(timeIntervalSince1970: ((now.timeIntervalSince1970 + 3600) / five).rounded(.up) * five), c = Calendar.current.dateComponents([.hour, .minute], from: next)
      return .update(row, ["day": .text(localDay(next)), "time": .text(String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)), "accepted": .text("yes")]) // he picked this time
    case .tomorrow: return .update(row, ["day": .text(localDay(Calendar.current.date(byAdding: .day, value: 1, to: now) ?? now))])
    }
  }
  static func localDay(_ d: Date) -> String {
    let c = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: d)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }
}

extension Reminders {
  /// Something he has to know about while the app is closed, such as a button on a reminder that didn't work.
  static func say(_ title: String, _ body: String) async {
    let c = UNMutableNotificationContent()
    c.title = title; c.body = body
    try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "problem \(UUID())", content: c, trigger: nil)) // its own name, so it doesn't replace one he hasn't read
  }
  /// Says why a change wasn't saved when the app isn't there to show it. Without permission it waits for the app.
  static func tell() async {
    guard await allowed() else { return }
    for why in Shelf.problems() { await say("A change didn't go through", why) }
  }
}
