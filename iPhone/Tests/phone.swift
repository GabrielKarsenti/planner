import AppIntents
import Foundation

/// The app's own code for keeping and sending changes, without its screens. `test_iphone.py` runs it on the Mac with steps like ["finish", "Milk"] and reads what it prints.
@main struct Phone {
  static func rows() -> [Row] {
    guard let p = Rules.shared.plans().first else { return [] }
    return p.days.flatMap { $0.rows + $0.done } + p.soon + p.later + p.tentative + p.due + p.done
  }
  static func row(_ title: String) -> Row? { rows().first { $0.title == title && !$0.again && !$0.isTail } }
  static func values(_ json: String) -> [String: Value] { (try? JSONDecoder().decode([String: Value].self, from: Data(json.utf8))) ?? [:] }

  /// What a step does, or nil when its task isn't on the phone.
  static func op(_ s: [String]) -> [Op]? {
    switch s[0] {
    case "add": return [Op(op: .create, fields: ["title": .text(s[1])].merging(s.count > 2 ? values(s[2]) : [:]) { $1 })]
    case "finish": return row(s[1]).map { [.finish($0)] }
    case "set": return row(s[1]).map { [.update($0, values(s[2]))] }
    case "delete": return row(s[1]).map { [.delete($0)] }
    case "accept": let all = s.dropFirst().compactMap(row); return all.isEmpty ? nil : all.map(Op.accept)
    case "button": return row(s[2]).map { [Reminders.change(Reminders.Button(rawValue: s[1])!, row: $0)] }
    default: return nil
    }
  }

  static func main() async {
    let steps = (try? JSONDecoder().decode([[String]].self, from: FileHandle.standardInput.readDataToEndOfFile())) ?? []
    var said: [[String: Any]] = [], keys: [String] = [], loose: [Task<Void, Never>] = []
    for s in steps {
      let began = Date.now
      var out: [String: Any] = ["step": s[0]]
      switch s[0] {
      case "refresh": let r = await Sync.shared.refresh(); out["reached"] = r.reached; out["changed"] = r.changed
      case "undo":
        switch await Sync.shared.undo(s.count > 1 ? s[1] : keys.last ?? "") { case .yes: out["undone"] = true; case .no(let why): out["no"] = why; case .tryAgain(let why): out["again"] = why }
      case "draw": Rules.shared.draw()
      case "look": out["rows"] = await Sync.shared.look()?.plan(at: .now)?.days.first?.rows.count ?? -1
      case "widget": // the row as the widget last drew it
        if let r = Shelf.readPicture()?.plan(at: .now)?.days.flatMap(\.rows).first(where: { $0.title == s[1] }) { for _ in 0..<(s.count > 2 ? Int(s[2])! : 1) { _ = try? await FinishTask(r).perform() } } else { out["missing"] = true }
      case "sleep": try? await Task.sleep(for: .milliseconds(Int(s[1])!))
      case "problems": out["problems"] = Shelf.problems()
      case "waiting": out["waiting"] = Shelf.waiting().map { ["key": $0.key, "tried": $0.tried, "stuck": $0.stuck, "undo": $0.undo, "at": $0.at.timeIntervalSince1970] as [String: Any] }
      case "rows": out["rows"] = rows().filter { !$0.again && !$0.isTail && $0.isTask || $0.kind == .done }.map { ["id": $0.id, "title": $0.title, "day": $0.wasDay, "time": $0.wasTime, "due": $0.due, "status": $0.status, "minutes": $0.minutes, "waiting": $0.waiting, "kind": "\($0.kind)"] as [String: Any] }
      case "reminders": out["reminders"] = (Rules.shared.reminders(Prefs()) ?? []).map { ["kind": $0.kind, "item": $0.item, "title": $0.title, "body": $0.body, "at": $0.at] as [String: Any] }
      case "meanwhile": // a change that doesn't wait for the one before it
        let key = UUID().uuidString
        keys.append(key); out["key"] = key
        if let ops = op(Array(s.dropFirst())) { loose.append(Task { _ = await Sync.shared.act(ops, key: key) }) } else { out["missing"] = true }
      default:
        let key = UUID().uuidString
        keys.append(key); out["key"] = key
        guard let ops = op(s) else { out["missing"] = true; break }
        let r = await Sync.shared.act(ops, key: key)
        out["reached"] = r.reached; out["sent"] = r.sent.contains(key); out["lost"] = r.lost ?? ""
      }
      out["ms"] = (Date.now.timeIntervalSince(began) * 1000).rounded()
      said.append(out)
    }
    for t in loose { await t.value }
    Shelf.defaults.synchronize()
    FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: said))
  }
}
