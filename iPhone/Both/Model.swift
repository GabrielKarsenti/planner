import Foundation

/// What rules.js answers. The names match web/src/phone/rules.ts.
struct Row: Codable, Hashable, Identifiable, Sendable {
  enum Kind: String, Codable, Sendable { case event, plan, hint, loose, list, done }
  var key: String, id: String, kind: Kind
  var title: String, under: String, group: String, color: String
  var from: Double, to: Double
  var clock: String, span: String
  var day: String, dayName: String, time: String, due: String, dueName: String, late: Bool
  var minutes: Int, repeats: String, again: Bool, accepted: Bool, status: String, open: Bool, notes: String, place: String
  var wasDay: String, wasTime: String, waiting: Bool
  var lane: Int, lanes: Int, range: String, quiet: Bool
  /// The part after midnight of one that began the evening before.
  var tail: Bool?

  var isTask: Bool { !id.isEmpty }
  /// A later round of a repeating task can't be finished before the one that comes first.
  var canFinish: Bool { isTask && !again && kind != .done }
  var isTail: Bool { tail ?? false }
  var start: Date { Date(timeIntervalSince1970: from) }
  var end: Date { Date(timeIntervalSince1970: to) }
  var hasTime: Bool { from > 0 }
  /// Where it stands in its day, in minutes.
  var minute: Double { let p = time.split(separator: ":").compactMap { Double($0) }; return p.count == 2 ? p[0] * 60 + p[1] : 0 }
  var long: Double { max(5, (to - from) / 60) }
}

struct AllDay: Codable, Hashable, Sendable { var title: String, color: String }

struct Day: Codable, Hashable, Identifiable, Sendable {
  var day: String, name: String, date: String, short: String, number: String
  var allDay: [AllDay], rows: [Row], done: [Row], dues: [Row]
  var meets: Double, plans: Double, over: Bool, room: String
  var suggested: Int, events: Int, tasks: Int, free: String
  var id: String { day }
  /// What's still ahead at a moment. Tasks without a time stay until they're done.
  func left(at now: Date) -> [Row] { rows.filter { !$0.hasTime || $0.end > now || ($0.kind == .plan && $0.isTask) } }
}

struct Plan: Codable, Hashable, Sendable {
  var at: Double, today: String, date: String
  var days: [Day], hours: [Double], soon: [Row], later: [Row], tentative: [Row], due: [Row], done: [Row]
  var first: Day? { days.first }
  /// The task or event that's on now or comes next today.
  func next(at now: Date) -> Row? {
    let rows = first?.left(at: now) ?? []
    return rows.first { $0.hasTime && $0.end > now } ?? rows.first
  }
  func row(_ id: String) -> Row? { days.lazy.flatMap(\.rows).first { $0.id == id && !$0.again } ?? (soon + later + tentative + due + done).first { $0.id == id } }
}

/// Drawn up by the Mac or the app, because a widget has too little memory to run the rules: the plan now, at each moment it changes today, and on the next mornings.
struct Picture: Codable, Sendable {
  var plans: [Plan], reminders: [Reminder]
  /// The plan for a moment. After the last morning it holds, there's nothing honest left to show.
  func plan(at now: Date) -> Plan? {
    let t = now.timeIntervalSince1970 + 1
    return plans.last { $0.at <= t }.flatMap { t - $0.at < 86400 ? $0 : nil }
  }
}

struct Reminder: Codable, Hashable, Sendable {
  var id: String, at: Double, title: String, body: String, kind: String, item: String, day: String
}

/// One edit to a note. `was` holds what the phone last saw, so the Mac can refuse an edit that came too late.
struct Op: Codable, Hashable, Sendable {
  enum Act: String, Codable, Sendable { case create, update, finish, delete }
  var op: Act
  var id: String?
  var fields: [String: Value]?
  var changes: [String: Value]?
  var was: [String: Value]?

  static func finish(_ row: Row) -> Op { Op(op: .finish, id: row.id, was: row.repeats.isEmpty ? nil : ["day": .text(row.wasDay)]) }
  /// Whether this already finishes the round in that row. The one after it stays.
  func finishes(_ row: Row) -> Bool { op == .finish && id == row.id && (row.repeats.isEmpty || was?["day"] == .text(row.wasDay)) }
  static func delete(_ row: Row) -> Op { Op(op: .delete, id: row.id) }
  static func update(_ row: Row, _ changes: [String: Value]) -> Op {
    let seen: [String: Value] = ["day": .text(row.wasDay), "time": .text(row.wasTime), "due": .text(row.due), "status": .text(row.status)]
    // A time belongs to the day he saw it on, and nothing here is for a task that was finished in the meantime.
    return Op(op: .update, id: row.id, changes: changes, was: seen.filter { changes[$0.key] != nil || $0.key == "status" || ($0.key == "day" && changes["time"] != nil && row.repeats.isEmpty) })
  }
  /// Says yes to a suggested time, which puts it on the real calendar. A repeating task keeps its day, and every round gets the time.
  static func accept(_ row: Row) -> Op {
    var c: [String: Value] = ["time": .text(row.time), "accepted": .text("yes")]
    if !row.again, row.day != row.wasDay { c["day"] = .text(row.day) }
    return .update(row, c)
  }
}

enum Value: Codable, Hashable, Sendable {
  case text(String), number(Int), none
  init(from decoder: Decoder) throws {
    let c = try decoder.singleValueContainer()
    if c.decodeNil() { self = .none } else if let n = try? c.decode(Int.self) { self = .number(n) } else { self = .text(try c.decode(String.self)) }
  }
  func encode(to encoder: Encoder) throws {
    var c = encoder.singleValueContainer()
    switch self { case .text(let s): try c.encode(s); case .number(let n): try c.encode(n); case .none: try c.encodeNil() }
  }
}

/// A plan read from typed words.
struct Draft: Codable, Hashable, Sendable { var fields: [String: Value], title: String, about: [String] }

/// A change on its way to the Mac. The Mac saves each key once, so sending it twice is safe.
struct Outgoing: Codable, Hashable, Sendable {
  var key: String, ops: [Op], at: Date
  /// It went out at least once, so the Mac may have it even if no answer came.
  var tried = false
  /// Takes the change with this key back instead of making one.
  var undo = false
  /// The Mac answered that it couldn't save this right now.
  var stuck = false
  var id: String { undo ? "undo \(key)" : key }
  /// The notes it touches. Changes to the same note have to arrive in order.
  var notes: Set<String> { Set(ops.enumerated().map { n, o in o.id ?? "new/\(key)-\(n)" }) }
}
extension Outgoing {
  private enum Name: CodingKey { case key, ops, at, tried, undo, stuck }
  init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: Name.self), t = try c.decode(Double.self, forKey: .at)
    self.init(key: try c.decode(String.self, forKey: .key), ops: try c.decode([Op].self, forKey: .ops),
              at: Date(timeIntervalSince1970: t < 1.2e9 ? t + Date.timeIntervalBetween1970AndReferenceDate : t), // the first version counted from 2001
              tried: try c.decodeIfPresent(Bool.self, forKey: .tried) ?? true, undo: try c.decodeIfPresent(Bool.self, forKey: .undo) ?? false, stuck: try c.decodeIfPresent(Bool.self, forKey: .stuck) ?? false)
  }
  /// The rules read this too, and they count in seconds since 1970.
  func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: Name.self)
    try c.encode(key, forKey: .key); try c.encode(ops, forKey: .ops); try c.encode(at.timeIntervalSince1970, forKey: .at)
    try c.encode(tried, forKey: .tried); try c.encode(undo, forKey: .undo); try c.encode(stuck, forKey: .stuck)
  }
}
