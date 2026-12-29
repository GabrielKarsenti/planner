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
    if let row = Shelf.readPicture()?.plan(at: .now)?.row(id), row.canFinish, row.repeats.isEmpty || row.wasDay == day { _ = await Sync.shared.act([.finish(row)]); await Reminders.drop(id) }
    WidgetCenter.shared.reloadAllTimelines()
    return .result()
  }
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
