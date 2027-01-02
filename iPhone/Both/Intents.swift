import AppIntents
import WidgetKit

/// The check circle in a widget. It works without opening the app.
struct FinishTask: AppIntent {
  static let title: LocalizedStringResource = "Finish Task"
  static let isDiscoverable = false
  @Parameter(title: "Task") var id: String
  @Parameter(title: "Day") var day: String
  init() {}
  init(_ row: Row) { id = row.id; day = row.wasDay }

  func perform() async throws -> some IntentResult {
    let row = Shelf.readPicture()?.plan(at: .now)?.row(id)
    // Already done, or already on its next round: then the widget was only behind.
    if let row, !row.canFinish || (!row.repeats.isEmpty && row.wasDay != day) { WidgetCenter.shared.reloadAllTimelines(); return .result() }
    let op = row.map(Op.finish) ?? Op(op: .finish, id: id, was: ["day": .text(day)]) // not in the picture any more, so the Mac says what became of it
    await Reminders.drop(id)
    if await !patiently(.seconds(4), { _ = await Sync.shared.act([op]); await Reminders.tell() }) { Shelf.away = .now }
    WidgetCenter.shared.reloadAllTimelines()
    return .result()
  }
}

/// Waits for the work, but no longer than this. After that it goes on by itself, so a tap shows soon even when the Mac sleeps. False when it isn't done yet.
func patiently(_ most: Duration, _ work: @escaping @Sendable () async -> Void) async -> Bool {
  let (done, end) = AsyncStream.makeStream(of: Bool.self)
  Task { await work(); end.yield(true) }
  Task { try? await Task.sleep(for: most); end.yield(false) }
  return await done.first { _ in true } ?? false
}

/// Opens the app ready to type. For the Control Center button, the Action button, Siri and Shortcuts.
struct AddTask: AppIntent {
  static let title: LocalizedStringResource = "Add Task"
  static let description = IntentDescription("Opens Planner so you can type a new task.")
  static let supportedModes: IntentModes = .foreground
  @MainActor func perform() async throws -> some IntentResult {
    Shelf.defaults.set(true, forKey: "add")
    NotificationCenter.default.post(name: .addTask, object: nil)
    return .result()
  }
}
extension Notification.Name { static let addTask = Notification.Name("addTask") }
