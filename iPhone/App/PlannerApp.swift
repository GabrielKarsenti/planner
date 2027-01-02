import BackgroundTasks
import SwiftUI
import UserNotifications
import WidgetKit

@main
struct PlannerApp: App {
  @UIApplicationDelegateAdaptor private var delegate: Delegate
  @Environment(\.scenePhase) private var phase
  @State private var store = Store.shared

  init() {
    #if DEBUG
    if let test = ProcessInfo.processInfo.environment["PLANNER_TEST"] { Shelf.defaults.set(test, forKey: "test address") }
    #endif
    Reminders.prepare()
  }
  var body: some Scene {
    WindowGroup { Home().environment(store).tint(.go).onOpenURL { store.open($0) }.task(id: phase) { if phase == .active { await store.watch() } } }
      .onChange(of: phase) { _, now in if now == .background { Background.plan() } }
      .backgroundTask(.appRefresh(Background.id)) {
        Background.plan()
        _ = await Sync.shared.refresh()
        await Reminders.tell()
        Rules.shared.draw()
        await Reminders.renew()
        WidgetCenter.shared.reloadAllTimelines()
      }
  }
}

enum Background {
  static let id = (Bundle.main.bundleIdentifier ?? "") + ".refresh"
  /// Asks iOS for a look in about an hour, sooner when changes still have to go out. iOS picks the real moment.
  static func plan() {
    let r = BGAppRefreshTaskRequest(identifier: id)
    r.earliestBeginDate = Date(timeIntervalSinceNow: Shelf.waiting().isEmpty ? 3600 : 900)
    try? BGTaskScheduler.shared.submit(r)
  }
}

final class Delegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  func application(_ app: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    UNUserNotificationCenter.current().delegate = self
    return true
  }
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent note: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) { done([.banner, .list, .sound]) }

  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive answer: UNNotificationResponse, withCompletionHandler done: @escaping @Sendable () -> Void) {
    let info = answer.notification.request.content.userInfo, id = info["item"] as? String ?? "", day = info["day"] as? String ?? "", action = answer.actionIdentifier
    // iOS ends the app if it's told this is finished from any thread but the main one, so not the async version.
    Task { @MainActor in await Self.answer(action, id: id, day: day); done() }
  }

  private nonisolated static func answer(_ action: String, id: String, day: String) async {
    guard let button = Reminders.Button(rawValue: action) else {
      if action == UNNotificationDefaultActionIdentifier { await MainActor.run { id.isEmpty ? Store.shared.show(day: day) : Store.shared.show(task: id) } }
      return
    }
    // The tap is saved before anything slow, because iOS gives this only a few seconds. The Mac turns it down if the task changed there since.
    var row = Rules.shared.plans().first?.row(id)
    if row == nil { _ = await Sync.shared.refresh(); row = Rules.shared.plans().first?.row(id) }
    guard let row else { return await Reminders.say("That didn't work", "This task isn't in your planner any more.") }
    // Finished already, or a repeating task that's on its next round: then there's nothing left to do.
    if !row.canFinish || (button == .done && !row.repeats.isEmpty && row.wasDay > day) { return }
    _ = await Sync.shared.act([Reminders.change(button, row: row)])
    await Reminders.tell()
    await Store.shared.load(); await Store.shared.spread()
  }
}
