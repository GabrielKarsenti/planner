import Foundation

/// What the app and its widgets share: the last state from the Mac, changes still on their way, and the choices in Settings.
enum Shelf {
  static let group = Bundle.main.object(forInfoDictionaryKey: "PlannerGroup") as? String ?? ""
  static let folder: URL = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) ?? URL.documentsDirectory
  static var defaults: UserDefaults { UserDefaults(suiteName: group) ?? .standard }
  private static let state = folder.appending(path: "state.json"), out = folder.appending(path: "out.json"), tag = folder.appending(path: "tag.txt"), picture = folder.appending(path: "picture.json")

  static func readState() -> String? { try? String(contentsOf: state, encoding: .utf8) }
  static func readTag() -> String? { FileManager.default.fileExists(atPath: state.path) ? try? String(contentsOf: tag, encoding: .utf8) : nil }
  static func waiting() -> [Outgoing] { (try? Data(contentsOf: out)).flatMap { try? JSONDecoder().decode([Outgoing].self, from: $0) } ?? [] }
  static var updated: Date? {
    get { defaults.object(forKey: "updated") as? Date }
    set { defaults.set(newValue, forKey: "updated") }
  }

  /// What the widgets show, and the state it was drawn from.
  static func savePicture(_ data: Data, tag: String) {
    try? data.write(to: picture, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]); defaults.set(tag, forKey: "picture tag")
  }
  static func readPicture() -> Picture? { (try? Data(contentsOf: picture)).flatMap { try? JSONDecoder().decode(Picture.self, from: $0) } }
  static var pictureTag: String { defaults.string(forKey: "picture tag") ?? "" }

  static func add(_ o: Outgoing) { locked { save(waiting() + [o]) } }
  static func drop(_ keys: Set<String>) { locked { save(waiting().filter { !keys.contains($0.key) }) } }
  /// Takes a new state and lets go of the changes that are in it, in one step, so nothing flickers back.
  static func take(_ data: Data, tag new: String?, sent: Set<String>) {
    locked {
      try? data.write(to: state, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      try? Data((new ?? "").utf8).write(to: tag, options: .atomic)
      if !sent.isEmpty { save(waiting().filter { !sent.contains($0.key) }) }
    }
  }
  private static func save(_ all: [Outgoing]) {
    try? JSONEncoder().encode(all).write(to: out, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }
  /// The app and a widget are separate processes and can both write.
  private static func locked(_ work: () -> Void) {
    let fd = open(folder.appending(path: "lock").path, O_CREAT | O_RDWR, 0o600)
    if fd >= 0 { flock(fd, LOCK_EX) }
    work()
    if fd >= 0 { flock(fd, LOCK_UN); close(fd) }
  }
}

/// The reminder choices. The names match Prefs in web/src/phone/rules.ts.
struct Prefs: Codable, Equatable, Sendable {
  var starts = true, lead = 0, suggested = false
  var brief = true, briefAt = "08:00"
  var due = true, dueAt = "19:00"
  static func load() -> Prefs { Shelf.defaults.data(forKey: "prefs").flatMap { try? JSONDecoder().decode(Prefs.self, from: $0) } ?? Prefs() }
  func save() { Shelf.defaults.set(try? JSONEncoder().encode(self), forKey: "prefs") }
}
