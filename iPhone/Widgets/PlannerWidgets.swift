import AppIntents
import SwiftUI
import WidgetKit

@main
struct PlannerWidgets: WidgetBundle {
  init() { Reminders.prepare() }
  var body: some Widget { TodayWidget(); DueWidget(); AddControl() }
}

// MARK: What a widget knows

struct Glance: TimelineEntry {
  var date: Date
  var day: Day?, done = 0, due: [Row] = [], tomorrow: Day?
  var tasksOnly = false
  /// The last time the Mac answered.
  var updated: Date?

  var rows: [Row] { (day?.left(at: date) ?? []).filter { $0.isTask || !tasksOnly } }
  var next: Row? { rows.first { $0.hasTime && $0.end > date } ?? rows.first }
  var left: Int { rows.count { $0.isTask && !$0.isTail } }
  /// Old enough that something may have changed on the Mac since.
  var isOld: Bool { updated.map { date.timeIntervalSince($0) > 6 * 3600 } ?? true }

  init(date: Date, plan: Plan?, tasksOnly: Bool = false) {
    self.date = date; self.tasksOnly = tasksOnly; updated = Shelf.updated
    guard var plan else { return }
    // Checked off here and still on its way to the Mac.
    let ends = Shelf.waiting().flatMap(\.ops).filter { $0.op == .finish }, before = plan.first?.rows.count ?? 0
    if !ends.isEmpty, !plan.days.isEmpty { let gone = { (r: Row) in ends.contains { $0.finishes(r) } }; plan.days[0].rows.removeAll(where: gone); plan.due.removeAll(where: gone) }
    let checked = before - (plan.first?.rows.count ?? 0)
    day = plan.first; tomorrow = plan.days.dropFirst().first; done = plan.done.count + checked; due = plan.due
  }
}

struct TodayChoices: WidgetConfigurationIntent {
  static let title: LocalizedStringResource = "Today"
  static let description = IntentDescription("Your next tasks and events.")
  @Parameter(title: "Only Tasks", description: "Leave out calendar events.", default: false) var tasksOnly: Bool
}
struct DueChoices: WidgetConfigurationIntent {
  static let title: LocalizedStringResource = "Due Soon"
  static let description = IntentDescription("The nearest deadlines.")
}

struct Provider<Choices: WidgetConfigurationIntent>: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> Glance { Glance(date: .now, plan: .example) }
  func snapshot(for choices: Choices, in context: Context) async -> Glance {
    Glance(date: .now, plan: Shelf.readPicture()?.plan(at: .now) ?? (context.isPreview ? .example : nil), tasksOnly: only(choices))
  }
  func timeline(for choices: Choices, in context: Context) async -> Timeline<Glance> {
    let picture = await Sync.shared.look(), now = Date.now, only = only(choices)
    guard let picture, let plan = picture.plan(at: now) else { return Timeline(entries: [Glance(date: now, plan: nil)], policy: .after(now + 900)) }
    // One picture for each moment something starts or ends today, and one for midnight.
    let entries = [Glance(date: now, plan: plan, tasksOnly: only)] + picture.plans.filter { $0.at > now.timeIntervalSince1970 + 1 && $0.at < now.timeIntervalSince1970 + 86400 }.map { Glance(date: Date(timeIntervalSince1970: $0.at), plan: $0, tasksOnly: only) }
    // iOS allows a few dozen looks a day. Nights need fewer.
    let hour = Calendar.current.component(.hour, from: now)
    return Timeline(entries: entries, policy: .after(now + (hour < 6 ? 3 * 3600 : 40 * 60)))
  }
  private func only(_ choices: Choices) -> Bool { (choices as? TodayChoices)?.tasksOnly ?? false }
}

// MARK: Today

struct TodayWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "today", intent: TodayChoices.self, provider: Provider<TodayChoices>()) { TodayView(glance: $0).containerBackground(Color.card, for: .widget) }
      .configurationDisplayName("Today").description("Your next tasks and events. Check tasks off right here.")
      .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryCircular, .accessoryInline])
  }
}

struct TodayView: View {
  @Environment(\.widgetFamily) private var family
  var glance: Glance
  var body: some View {
    Group {
      switch family {
      case .accessoryInline: inline
      case .accessoryCircular: circle
      case .accessoryRectangular: NextUp(glance: glance)
      case .systemSmall: Small(glance: glance)
      case .systemMedium: Medium(glance: glance)
      default: Large(glance: glance)
      }
    }
    .widgetURL(link)
  }
  private var link: URL { if [.systemSmall, .accessoryInline, .accessoryRectangular].contains(family), let n = glance.next, n.isTask { .task(n.id) } else { .today } }
  @ViewBuilder private var inline: some View {
    if let n = glance.next { Label(n.hasTime ? "\(n.clock) \(n.title)" : n.title, systemImage: n.isTask ? "circle" : "calendar") } else { Label(glance.day == nil ? "Open Planner" : "All done today", systemImage: "checkmark") }
  }
  private var circle: some View {
    Gauge(value: Double(glance.done), in: 0...Double(max(1, glance.done + glance.left))) { Image(systemName: "checkmark") } currentValueLabel: {
      if glance.left == 0 { Image(systemName: "checkmark") } else { Text(glance.left, format: .number) }
    }
    .gaugeStyle(.accessoryCircularCapacity).widgetAccentable()
    .accessibilityLabel("\(glance.left) tasks left today, \(glance.done) done")
  }
}

/// The Lock Screen's wide widget.
struct NextUp: View {
  var glance: Glance
  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      if let n = glance.next {
        Text(n.hasTime ? "\(n.clock) · \(n.span)" : "Today").font(.fig(12, .semibold, .caption2)).foregroundStyle(.secondary)
        Text(n.title).font(.fig(16, .semibold, .headline)).lineLimit(rest == nil ? 2 : 1).widgetAccentable().privacySensitive()
        if let rest { Text(rest.hasTime ? "Then \(rest.clock) \(rest.title)" : "Then \(rest.title)").font(.fig(13, .medium, .caption)).lineLimit(1).foregroundStyle(.secondary).privacySensitive() }
      } else {
        Text(glance.day == nil ? "Planner" : "All done today").font(.fig(16, .semibold, .headline)).widgetAccentable()
        Text(glance.day == nil ? "Open the app once to connect." : tomorrow).font(.fig(13, .medium, .caption)).foregroundStyle(.secondary)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
  private var rest: Row? { glance.next.flatMap { n in glance.rows.first { $0.key != n.key && $0.from >= n.from } } }
  private var tomorrow: String { glance.tomorrow?.rows.first { $0.hasTime }.map { "Tomorrow \($0.clock) \($0.title)" } ?? "Nothing set for tomorrow" }
}

/// The head of a day, as on the Mac: the weekday, the date in its red circle, and how much time is free.
struct Header: View {
  var glance: Glance, long = false
  var body: some View {
    VStack(spacing: long ? 7 : 5) {
      HStack(spacing: 4) {
        Text(glance.date, format: .dateTime.weekday(long ? .wide : .abbreviated)).font(.fig(long ? 17 : 15, .semibold)).foregroundStyle(Color.words)
        DateDot(number: glance.date.formatted(.dateTime.day()), today: true, size: long ? 15 : 14)
        Spacer(minLength: 0)
        if glance.isOld { Old() }
        if let d = glance.day { Text(long ? d.room : d.room.replacingOccurrences(of: " free", with: "")).font(.fig(12, .medium, .caption)).monospacedDigit().foregroundStyle(d.over ? Color.overdue : .soft).lineLimit(1).accessibilityLabel(d.room) }
      }
      if let d = glance.day { Fill(day: d) }
    }
  }
}
struct Old: View { var body: some View { Image(systemName: "icloud.slash").font(.system(size: 11)).foregroundStyle(Color.soft).accessibilityLabel("Not updated lately") } }

/// A block that opens its task, with its check.
struct Piece: View {
  @Environment(\.widgetFamily) private var family
  var row: Row, height: CGFloat, alone = true, big = false
  var body: some View {
    let one = height < 46, face = BlockFace(row: row, height: height, left: row.canFinish ? 21 : 0, alone: alone, big: big)
    ZStack(alignment: .topLeading) {
      // A small widget is one tap area, so its link is set on the whole widget.
      if family == .systemSmall { face } else { Link(destination: row.isTask ? .task(row.id) : .today) { face } }
      if row.canFinish {
        Button(intent: FinishTask(row)) { Ring(color: Shade(row.color).ink, size: 15).padding(.leading, 8).padding(.top, one ? 0 : big ? 7 : 6).frame(width: 34, height: min(height, 40), alignment: one ? .leading : .topLeading).contentShape(.rect) }
          .buttonStyle(.plain).accessibilityLabel("Finish \(row.title)")
      }
    }
    .frame(height: height)
  }
}

struct Small: View {
  var glance: Glance
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Header(glance: glance)
      if let n = glance.next {
        GeometryReader { g in Piece(row: n, height: g.size.height, big: true) }.padding(.top, 9)
        Text(rest).font(.fig(12, .medium, .caption)).foregroundStyle(Color.soft).lineLimit(1).privacySensitive().padding(.top, 7)
      } else { Spacer(minLength: 6); Empty(glance: glance); Spacer(minLength: 0) }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
  private var rest: String {
    guard let n = glance.next, let r = glance.rows.first(where: { $0.key != n.key && $0.from >= n.from }) else { return "Nothing after that" }
    return r.hasTime ? "\(r.clock) \(r.title)" : r.title
  }
}

struct Medium: View {
  var glance: Glance
  var body: some View {
    HStack(alignment: .top, spacing: 14) {
      VStack(alignment: .leading, spacing: 0) {
        Text(glance.date, format: .dateTime.weekday(.abbreviated)).font(.fig(15, .semibold)).foregroundStyle(Color.words)
        DateDot(number: glance.date.formatted(.dateTime.day()), today: true, size: 21).padding(.top, 4)
        Spacer(minLength: 0)
        HStack(spacing: 4) { if glance.left > 0 { Text("\(glance.left) left") }; if glance.isOld { Old() } }.font(.fig(12, .medium, .caption)).foregroundStyle(Color.soft)
        if let d = glance.day {
          Text(d.room).font(.fig(12, .medium, .caption)).monospacedDigit().foregroundStyle(d.over ? Color.overdue : .soft).lineLimit(1).minimumScaleFactor(0.8).padding(.bottom, 6)
          Fill(day: d)
        }
      }
      .frame(width: 62, alignment: .leading)
      if glance.rows.isEmpty { Empty(glance: glance).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading) } else {
        GeometryReader { g in
          let all = glance.rows.count, more = all > 4, shown = min(all, more ? 3 : 4), room = g.size.height - (more ? 18 : 0)
          VStack(alignment: .leading, spacing: 4) {
            ForEach(glance.rows.prefix(shown), id: \.key) { Piece(row: $0, height: min(56, (room - CGFloat(shown - 1) * 4) / CGFloat(shown))) }
            if more { Text("\(all - shown) more").font(.fig(12, .medium, .caption)).foregroundStyle(Color.soft).frame(height: 14) }
          }
        }
      }
    }
  }
}

/// The next hours, drawn like the calendar on the Mac.
struct Large: View {
  var glance: Glance
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Header(glance: glance, long: true)
      if !loose.isEmpty {
        HStack(spacing: 5) {
          ForEach(loose.prefix(2), id: \.key) { r in let s = Shade(r.color)
            Link(destination: .task(r.id)) { Text(r.title).font(.fig(12, .medium, .caption)).lineLimit(1).foregroundStyle(s.ink).padding(.horizontal, 7).padding(.vertical, 3).background(s.tint, in: .rect(cornerRadius: 4)).overlay { RoundedRectangle(cornerRadius: 4).strokeBorder(s.trim) } }
          }
          if loose.count > 2 { Text("+\(loose.count - 2)").font(.fig(12, .medium, .caption)).foregroundStyle(Color.soft) }
        }
        .privacySensitive().padding(.top, 9)
      }
      if timed.isEmpty, loose.isEmpty { Spacer(); Empty(glance: glance).frame(maxWidth: .infinity); Spacer() } else {
        GeometryReader { g in
          // Room for half an hour's label above the first line and below the last, and a line of words under it all.
          let room = Double(g.size.height) - 40, hours = max(3, room / 42).rounded(.down), start = first(hours), end = start + hours * 60
          let here = widened(timed.filter { $0.minute + 20 <= end && $0.minute + $0.long > start }), later = timed.count { $0.minute + 20 > end }
          VStack(alignment: .leading, spacing: 0) {
            Hours(rows: here, from: start, to: end, hour: room / hours, now: minute, side: 44) { r, h in Piece(row: r, height: h, alone: false) }.frame(height: room, alignment: .top).padding(.vertical, 8)
            Text(later > 0 ? "\(later) more later today" : below).font(.fig(12, .medium, .caption)).foregroundStyle(Color.soft).lineLimit(1).frame(height: 24, alignment: .bottom)
          }
        }
        .padding(.top, 8).clipped()
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
  }
  private var timed: [Row] { glance.rows.filter(\.hasTime) }
  private var loose: [Row] { glance.rows.filter { !$0.hasTime } }
  private var minute: Double { let c = Calendar.current.dateComponents([.hour, .minute], from: glance.date); return Double((c.hour ?? 0) * 60 + (c.minute ?? 0)) }
  /// From this hour, or from the next thing when the coming hours are empty. The day ends at midnight.
  private func first(_ hours: Double) -> Double {
    let now = (minute / 60).rounded(.down) * 60, next = timed.map(\.minute).min() ?? now
    return max(0, min(next >= now + hours * 60 ? (next / 60).rounded(.down) * 60 : now, 1440 - hours * 60))
  }
  /// Finished tasks aren't shown here, so what sat beside one gets the full width.
  private func widened(_ rows: [Row]) -> [Row] {
    rows.map { r in
      guard r.lanes > 1, !rows.contains(where: { $0.key != r.key && $0.minute < r.minute + r.long && $0.minute + $0.long > r.minute }) else { return r }
      var wide = r; wide.lane = 0; wide.lanes = 1; return wide
    }
  }
  private var below: String {
    guard let t = glance.tomorrow, !t.rows.isEmpty else { return "" }
    return "Tomorrow: " + [t.tasks > 0 ? "\(t.tasks) task\(t.tasks == 1 ? "" : "s")" : nil, t.events > 0 ? "\(t.events) event\(t.events == 1 ? "" : "s")" : nil].compactMap(\.self).joined(separator: ", ")
  }
}

struct Empty: View {
  var glance: Glance
  var body: some View {
    VStack(alignment: .leading, spacing: 5) {
      Image(systemName: glance.day == nil ? "macbook.and.iphone" : "checkmark.circle").font(.system(size: 20)).foregroundStyle(Color.go).widgetAccentable()
      Text(glance.day == nil ? "Open Planner once to connect" : glance.done > 0 ? "All done today" : "Nothing planned today").font(.fig(14, .medium, .subheadline)).foregroundStyle(Color.words).lineLimit(2)
    }
  }
}

// MARK: Due soon

struct DueWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "due", intent: DueChoices.self, provider: Provider<DueChoices>()) { DueView(glance: $0).containerBackground(Color.card, for: .widget) }
      .configurationDisplayName("Due Soon").description("The nearest deadlines in the next two weeks.")
      .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
  }
}
struct DueView: View {
  @Environment(\.widgetFamily) private var family
  var glance: Glance
  var body: some View {
    let lock = family == .accessoryRectangular
    VStack(alignment: .leading, spacing: lock ? 2 : 0) {
      if !lock { HStack(spacing: 5) { Text("Due soon").foregroundStyle(Color.words); if !glance.due.isEmpty { Text("\(glance.due.count)").foregroundStyle(Color.faint) }; Spacer(minLength: 0); if glance.isOld { Old() } }.font(.fig(15, .semibold)).padding(.bottom, 4) }
      if glance.due.isEmpty { Text(glance.day == nil ? "Open Planner once to connect" : "Nothing due in two weeks").font(.fig(14, .medium, .subheadline)).foregroundStyle(lock ? Color.primary : .soft) }
      ForEach(glance.due.prefix(family == .systemMedium ? 3 : 2), id: \.key) { r in
        if !lock, r.key != glance.due.first?.key { Color.rule.frame(height: 1) }
        HStack(spacing: 8) {
          if family == .systemMedium, r.canFinish { Button(intent: FinishTask(r)) { Ring(size: 17).frame(width: 26, height: 34, alignment: .leading).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Finish \(r.title)") }
          Link(destination: .task(r.id)) {
            Group {
              if family == .systemMedium { HStack(spacing: 8) { name(r); Spacer(minLength: 0); due(r) } } else { VStack(alignment: .leading, spacing: 0) { name(r); due(r) } }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
          }
        }
        .frame(maxHeight: lock ? 31 : family == .systemMedium ? 38 : 58)
      }
      if !lock { Spacer(minLength: 0) }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .widgetURL(glance.due.first.map { .task($0.id) } ?? .today)
  }
  private func name(_ r: Row) -> some View { Text(r.title).font(.fig(14, .medium, .footnote)).foregroundStyle(family == .accessoryRectangular ? Color.primary : .words).lineLimit(family == .systemSmall ? 2 : 1).multilineTextAlignment(.leading).privacySensitive() }
  private func due(_ r: Row) -> some View {
    HStack(spacing: 3) { Image(systemName: "flag").font(.system(size: 10, weight: .medium)); Text(r.dueName) }
      .font(.fig(12, .medium, .caption)).foregroundStyle(family == .accessoryRectangular ? Color.secondary : r.late ? .overdue : .soft).lineLimit(1).fixedSize()
  }
}

// MARK: Control Center, the Lock Screen's corners and the Action button

struct AddControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "add") { ControlWidgetButton(action: AddTask()) { Label("Add Task", systemImage: "plus") } }
      .displayName("Add Task").description("Opens Planner ready to type.")
  }
}
