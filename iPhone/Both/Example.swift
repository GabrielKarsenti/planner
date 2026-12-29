import Foundation

extension Plan {
  /// Made-up tasks for the widget gallery, before the phone has been connected.
  static var example: Plan {
    let c = Calendar.current, start = c.startOfDay(for: .now), hour = min(18, c.component(.hour, from: .now))
    func row(_ title: String, _ group: String, _ color: String, _ after: Double, _ minutes: Int, _ kind: Row.Kind = .plan, due: String = "") -> Row {
      let at = Double(hour * 60) + after, from = start.timeIntervalSince1970 + at * 60, end = from + Double(minutes) * 60
      let say = { (t: Double) in Date(timeIntervalSince1970: t).formatted(date: .omitted, time: .shortened).replacingOccurrences(of: ":00", with: "") }
      return Row(key: title, id: kind == .event ? "" : title, kind: kind, title: title, under: "", group: group, color: color, from: from, to: end, clock: say(from), span: "", day: "", dayName: "Today", time: String(format: "%02d:%02d", Int(at) / 60, Int(at) % 60), due: "", dueName: due, late: false, minutes: minutes, repeats: "", again: false, accepted: true, status: "To do", open: false, notes: "", place: "", wasDay: "", wasTime: "", waiting: false, lane: 0, lanes: 1, range: "\(say(from)) to \(say(end))", quiet: false)
    }
    let rows = [row("Problem set 4", "Statics", "#4a7bd0", 0, 75, due: "Due tomorrow"), row("Statics lecture", "Statics", "#4a7bd0", 90, 60, .event), row("Gym", "Gym", "#d0803a", 180, 60), row("Read chapter 6", "History", "#8a5bc7", 255, 45, .hint, due: "Due Friday")]
    let day = Day(day: "", name: "Today", date: Date.now.formatted(.dateTime.weekday(.wide).month(.abbreviated).day()), short: Date.now.formatted(.dateTime.weekday(.abbreviated)), number: Date.now.formatted(.dateTime.day()), allDay: [], rows: rows, done: [], dues: [], meets: 0.25, plans: 0.4, over: false, room: "3:30 free", suggested: 1, events: 1, tasks: 3, free: "3h 30m")
    return Plan(at: Date.now.timeIntervalSince1970, today: "", date: "", days: [day], hours: [480, 1320], soon: [], later: [], tentative: [], due: [rows[0], rows[3]], done: [])
  }
}
