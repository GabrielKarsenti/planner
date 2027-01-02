import Foundation

/// What the app and its widgets share: the last state from the Mac, changes still on their way, and the choices in Settings.
enum Shelf {
  static let group = Bundle.main.object(forInfoDictionaryKey: "PlannerGroup") as? String ?? ""
  static let folder: URL = {
    #if DEBUG
    if let test = ProcessInfo.processInfo.environment["PLANNER_SHELF"] { return URL(filePath: test, directoryHint: .isDirectory) }
    #endif
    return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) ?? URL.documentsDirectory
  }()
  static var defaults: UserDefaults {
    #if DEBUG
    if let test = ProcessInfo.processInfo.environment["PLANNER_SHELF"] { return UserDefaults(suiteName: "\(test)/settings") ?? .standard }
    #endif
    return UserDefaults(suiteName: group) ?? .standard
  }
  private static let state = folder.appending(path: "state.json"), out = folder.appending(path: "out.json"), tag = folder.appending(path: "tag.txt"), picture = folder.appending(path: "picture.json"), untold = folder.appending(path: "problems.json")
  private static let safely: Data.WritingOptions = [.atomic, .completeFileProtectionUntilFirstUserAuthentication]

  static func readState() -> String? { try? String(contentsOf: state, encoding: .utf8) }
  /// The Mac's name for the state on this phone.
  static func readTag() -> String? { stamp().tag }
  /// That name, and when the Mac made the state.
  private static func stamp() -> (tag: String?, made: Double) {
    guard FileManager.default.fileExists(atPath: state.path), let lines = (try? String(contentsOf: tag, encoding: .utf8))?.components(separatedBy: "\n"), !lines[0].isEmpty else { return (nil, 0) }
    return (lines[0], lines.count > 1 ? Double(lines[1]) ?? 0 : 0)
  }
  static var updated: Date? {
    get { defaults.object(forKey: "updated") as? Date }
    set { defaults.set(newValue, forKey: "updated") }
  }

  /// What the widgets show, and the state it was drawn from.
  static func savePicture(_ data: Data, tag: String) {
    try? data.write(to: picture, options: safely); defaults.set(tag, forKey: "picture tag")
  }
  static func readPicture() -> Picture? { (try? Data(contentsOf: picture)).flatMap { try? JSONDecoder().decode(Picture.self, from: $0) } }
  static var pictureTag: String { defaults.string(forKey: "picture tag") ?? "" }

  /// The state, the changes that aren't in it yet and its name, read in one step so they always belong together.
  static func all() -> (state: String, waiting: [Outgoing], tag: String)? { locked { readState().map { ($0, waiting(), readTag() ?? "") } } }
  /// When the Mac last didn't answer. The widgets don't ask again right after, so they can follow a tap at once.
  static var away: Date? {
    get { defaults.object(forKey: "away") as? Date }
    set { defaults.set(newValue, forKey: "away") }
  }
  /// What went wrong the last time he was told about it, so he hears it once and not every minute.
  static var trouble: String? {
    get { defaults.string(forKey: "trouble") }
    set { defaults.set(newValue, forKey: "trouble") }
  }

  // MARK: Changes on their way

  /// Changes the Mac hasn't confirmed yet, oldest first.
  static func waiting() -> [Outgoing] { list() ?? [] }
  /// Nil when there are changes that can't be read right now. Then the file has to stay as it is.
  private static func list() -> [Outgoing]? {
    guard FileManager.default.fileExists(atPath: out.path) else { return [] }
    return (try? Data(contentsOf: out)).map { read($0).good }
  }
  /// One that can't be understood doesn't take the others with it.
  private static func read(_ data: Data) -> (good: [Outgoing], damaged: Bool) {
    struct Each: Decodable { let it: Outgoing?; init(from d: any Decoder) { it = try? Outgoing(from: d) } }
    let all = try? JSONDecoder().decode([Each].self, from: data), good = all?.compactMap(\.it) ?? []
    return (good, good.count != all?.count)
  }
  /// False when it couldn't be stored. Then it isn't saved anywhere yet.
  static func add(_ o: Outgoing) -> Bool { locked { edit { $0.append(o) } } }
  /// Notes that a change is going out now. False when he took it back in the meantime.
  static func going(_ o: Outgoing) -> Bool {
    locked {
      guard let all = list(), let n = all.firstIndex(where: { $0.id == o.id }) else { return false }
      if !all[n].tried { edit { $0[n].tried = true } }
      return true
    }
  }
  /// Lets go of a change the Mac turned down, and keeps the reason until he has seen it.
  static func refuse(_ o: Outgoing, _ why: String) { locked { note(why); edit { $0.removeAll { $0.id == o.id } } } }
  /// Keeps a change the Mac couldn't save right now. He hears about it once.
  static func stuck(_ o: Outgoing, _ why: String) {
    locked {
      guard let all = list(), let n = all.firstIndex(where: { $0.id == o.id }), !all[n].stuck else { return }
      note(why); edit { $0[n].stuck = true }
    }
  }
  enum Back { case gone, waiting, sent, failed }
  /// Takes a change back. One that never went out is simply gone. The Mac may have one that did, so then the taking back has to get there too.
  static func takeBack(_ key: String) -> Back {
    locked {
      guard let all = list() else { return .failed }
      guard let n = all.firstIndex(where: { $0.key == key }) else { return .sent }
      let tried = all[n].tried
      let saved = edit { if tried { $0[n] = Outgoing(key: key, ops: [], at: all[n].at, tried: true, undo: true) } else { $0.remove(at: n) } }
      return !saved ? .failed : tried ? .waiting : .gone
    }
  }

  /// Takes a new state and lets go of the changes that are in it, in one step, so nothing flickers back.
  /// False when it couldn't be stored. Then the changes stay as well, because the state here is still one without them.
  static func take(_ data: Data, tag new: String?, made: Double, sent: Set<String>) -> Bool {
    struct Got: Decodable { var got: [String]? }
    guard let got = try? JSONDecoder().decode(Got.self, from: data) else { return false }
    return locked {
      let last = stamp().made
      if !(made > 0 && made < last && last - made < 60) { // the app and a widget can ask at once, and then the older answer may come last
        try? FileManager.default.removeItem(at: tag) // never an old state under a new name
        guard (try? data.write(to: state, options: safely)) != nil else { return false }
        try? Data("\(new ?? "")\n\(made)".utf8).write(to: tag, options: safely)
      }
      let has = Set(got.got ?? [])
      edit { $0.removeAll { sent.contains($0.id) || (!$0.undo && has.contains($0.key)) } }
      return true
    }
  }

  // MARK: What he still has to hear

  /// Why changes weren't saved. Each reason is given out once, to whoever can show it first.
  static func problems() -> [String] {
    guard FileManager.default.fileExists(atPath: untold.path) else { return [] }
    return locked { let all = told(); try? FileManager.default.removeItem(at: untold); return all }
  }
  static func tell(_ why: String) { locked { note(why) } }
  private static func note(_ why: String) { let all = told(); if !all.contains(why) { try? JSONEncoder().encode(all + [why]).write(to: untold, options: safely) } }
  private static func told() -> [String] { (try? Data(contentsOf: untold)).flatMap { try? JSONDecoder().decode([String].self, from: $0) } ?? [] }

  /// Changes the list and saves it. False when it couldn't be read or saved, and then it's left as it was.
  @discardableResult private static func edit(_ work: (inout [Outgoing]) -> Void) -> Bool {
    guard let was = list() else { return false }
    var all = was
    work(&all)
    if all == was { return true }
    guard let data = try? JSONEncoder().encode(all) else { return false }
    if let damaged = try? Data(contentsOf: out), read(damaged).damaged { // kept aside instead of written over
      guard (try? damaged.write(to: folder.appending(path: "damaged.json"), options: safely)) != nil else { return false }
      note("Your iPhone couldn't read a change it still had to send. Check that your last changes are in the planner.")
    }
    return (try? data.write(to: out, options: safely)) != nil
  }
  /// The app and a widget are separate processes and can both write.
  private static func locked<T>(_ work: () -> T) -> T {
    let fd = open(folder.appending(path: "lock").path, O_CREAT | O_RDWR, 0o600)
    if fd >= 0 { flock(fd, LOCK_EX) }
    defer { if fd >= 0 { flock(fd, LOCK_UN); close(fd) } }
    return work()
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
