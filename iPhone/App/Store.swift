import SwiftUI
import UserNotifications
import WidgetKit

@MainActor @Observable
final class Store {
  static let shared = Store()
  enum Page: Hashable { case today, tasks, search }
  struct Said: Equatable { var text: String, undo: Undo?, bad = false; let id = UUID() }
  enum Undo: Equatable { case unsent(String), sent(String) }

  private(set) var plan: Plan?
  private(set) var loaded = false
  private(set) var reached = true
  private(set) var working = false
  private(set) var waiting = 0
  private(set) var updated: Date?
  var said: Said?
  var page = Page.today
  var day = ""
  var task: Row?
  var adding = false
  var settings = false
  /// A tapped widget or reminder can come before the plan is there.
  private var wanted: String?

  init() {
    NotificationCenter.default.addObserver(forName: .addTask, object: nil, queue: .main) { _ in MainActor.assumeIsolated { Store.shared.checkAdd() } }
  }

  /// Works out the plan from what's on the phone.
  func load() async {
    let fresh = await Task.detached(priority: .userInitiated) { Rules.shared.plans().first }.value
    withAnimation(.snappy) { plan = fresh }
    waiting = Shelf.waiting().count; updated = Shelf.updated; loaded = true
    if !(fresh?.days.contains { $0.day == day } ?? false) { day = fresh?.today ?? "" }
    if let id = wanted, let row = fresh?.row(id) { task = row; wanted = nil }
  }
  func refresh() async {
    checkAdd()
    if plan == nil || plan?.today != Reminders.localDay(.now) || Date.now.timeIntervalSince1970 - (plan?.at ?? 0) > 300 { await load() }
    working = true
    let r = await Sync.shared.refresh()
    working = false; reached = r.reached
    if let problem = r.problem { said = Said(text: problem, undo: nil, bad: true) }
    await load(); await spread()
  }
  func act(_ ops: [Op], _ text: String) async {
    let key = UUID().uuidString
    // Shown at once. The Mac hears about it right after.
    async let sending = Sync.shared.act(ops, key: key)
    try? await Task.sleep(for: .milliseconds(60))
    await load()
    let r = await sending
    reached = r.reached
    if let problem = r.problem { said = Said(text: problem, undo: nil, bad: true) } else {
      said = Said(text: r.reached || r.undo != nil ? text : "\(text). Your Mac gets it later.", undo: r.undo.map { .sent($0) } ?? .unsent(key))
    }
    await load(); await spread()
  }
  func undo(_ u: Undo) async {
    said = nil
    switch u {
    case .unsent(let key):
      // It may have gone out in the meantime.
      if Shelf.waiting().contains(where: { $0.key == key }) { Shelf.drop([key]) } else { said = Said(text: "Your Mac already has that change. Undo it there.", undo: nil, bad: true) }
    case .sent(let token):
      let r = await Sync.shared.undo(token)
      if let problem = r.problem { said = Said(text: problem, undo: nil, bad: true) }
    }
    await load(); await spread()
  }
  /// Widgets and reminders follow every change.
  func spread() async {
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
