import SwiftUI

/// The day as a calendar, with the week on top. Swipe sideways for the next day.
struct TodayScreen: View {
  @Environment(Store.self) private var store
  var body: some View {
    @Bindable var store = store
    Group {
      if let plan = store.plan, let day = plan.days.first(where: { $0.day == store.day }) ?? plan.first {
        VStack(spacing: 0) {
          TopBar(title: day.name, detail: [day.date == day.name ? "" : day.date.replacingOccurrences(of: "\(day.name), ", with: ""), day.room].filter { !$0.isEmpty }.joined(separator: " · "), over: day.over)
          Strip(days: plan.days, today: plan.today, picked: day.day)
          Status()
          Color.line.frame(height: 1)
          ScrollView(.horizontal) {
            LazyHStack(spacing: 0) {
              ForEach(plan.days) { d in DayPage(day: d, plan: plan).dynamicTypeSize(...DynamicTypeSize.accessibility1).containerRelativeFrame(.horizontal) }
            }
            .scrollTargetLayout()
          }
          .scrollTargetBehavior(.paging).scrollIndicators(.hidden)
          .scrollPosition(id: Binding(get: { store.day as String? }, set: { if let d = $0, d != store.day { store.day = d } }))
          .ignoresSafeArea(edges: .bottom)
        }
        .sensoryFeedback(.selection, trigger: store.day)
      } else if store.loaded { Connect() }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.page)
  }
}

/// The coming week: each date with how full its day is.
struct Strip: View {
  @Environment(Store.self) private var store
  var days: [Day], today: String, picked: String
  var body: some View {
    HStack(spacing: 2) {
      ForEach(days) { d in
        let on = d.day == picked
        Button { withAnimation(.snappy) { store.day = d.day } } label: {
          VStack(spacing: 3) {
            Text(d.short).font(.fig(12, .medium, .caption)).foregroundStyle(on ? Color.words : .soft)
            DateDot(number: d.number, today: d.day == today)
            Fill(day: d).padding(.horizontal, 5).padding(.top, 2)
          }
          .lineLimit(1).minimumScaleFactor(0.7).padding(.top, 7).padding(.bottom, 8).frame(maxWidth: .infinity)
          .background { if on { RoundedRectangle(cornerRadius: 8).fill(Color.card).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.edge) } } }
          .contentShape(.rect)
        }
        .buttonStyle(Press()).accessibilityElement().accessibilityLabel("\(d.date.hasPrefix(d.name) ? "" : "\(d.name), ")\(d.date), \(d.tasks) task\(d.tasks == 1 ? "" : "s"), \(d.room)").accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
      }
    }
    .dynamicTypeSize(...DynamicTypeSize.accessibility1).padding(.horizontal, 10).padding(.bottom, 10)
  }
}

struct DayPage: View {
  @Environment(Store.self) private var store
  @ScaledMetric(relativeTo: .footnote) private var hour = 68.0
  @ScaledMetric(relativeTo: .caption2) private var side = 52.0
  @State private var place = ScrollPosition()
  @State private var placed = false
  var day: Day, plan: Plan
  var body: some View {
    let isToday = day.day == plan.today, from = plan.hours.first ?? 480, to = plan.hours.last ?? 1320
    VStack(spacing: 0) {
      if hasTop { top }
      ScrollView {
        TimelineView(.everyMinute) { t in
          Hours(rows: day.done + day.rows.filter(\.hasTime), from: from, to: to, hour: hour, now: isToday ? minute(t.date) : nil, side: side) { r, h in BlockButton(row: r, height: h) }
        }
        .padding(.top, 14).padding(.trailing, 10).padding(.bottom, 110)
      }
      .scrollPosition($place).refreshable { await store.refresh() }
      .onAppear {
        guard !placed else { return }
        placed = true
        // Today opens at this hour, and another day at the first thing in it.
        let first = isToday ? minute(.now) : (day.rows.filter(\.hasTime).map(\.minute).min() ?? from)
        place.scrollTo(y: max(0, (min(first, to) - from) / 60 * hour - (isToday ? 90 : 20)))
      }
    }
    .background(isToday ? Color(light: 0xFAFCFB, dark: 0x1B1E1D) : .card)
  }
  private func minute(_ d: Date) -> Double { let c = Calendar.current.dateComponents([.hour, .minute], from: d); return Double((c.hour ?? 0) * 60 + (c.minute ?? 0)) }

  /// Whatever has no hour: all-day events, deadlines, and tasks that found no free time.
  private var loose: [Row] { day.rows.filter { !$0.hasTime } }
  private var maybe: [Row] { day.rows.filter { $0.kind == .hint && !$0.isTail } }
  private var hasTop: Bool { !day.allDay.isEmpty || !day.dues.isEmpty || !loose.isEmpty || maybe.count > 1 }
  private var top: some View {
    VStack(spacing: 0) {
      HStack(spacing: 8) {
        ScrollView(.horizontal) {
          HStack(spacing: 6) {
            ForEach(day.allDay, id: \.self) { e in let s = Shade(e.color); Text(e.title).chip().foregroundStyle(s.on).background(s.hue, in: .rect(cornerRadius: 5)) }
            ForEach(day.dues, id: \.key) { r in
              Button { store.task = r } label: { HStack(spacing: 4) { Image(systemName: "flag").font(.system(size: 11, weight: .medium)).foregroundStyle(Shade(r.color).ink); Text(r.title) }.chip().foregroundStyle(r.late || day.day <= plan.today ? Color.overdue : .soft).contentShape(.rect) }
                .accessibilityLabel("\(r.title) is due")
            }
            ForEach(loose, id: \.key) { r in let s = Shade(r.color)
              Button { store.task = r } label: { Text(r.title).chip().foregroundStyle(s.ink).background(s.tint, in: .rect(cornerRadius: 5)).overlay { RoundedRectangle(cornerRadius: 5).strokeBorder(s.trim) }.opacity(r.again ? 0.6 : 1) }.contextMenu { Actions(row: r) }
            }
          }
          .padding(.leading, 16).padding(.trailing, 8).frame(minHeight: 44)
        }
        .scrollIndicators(.hidden)
        if maybe.count > 1 {
          Button("Accept all \(maybe.count)") { store.accept(all: maybe) }.font(.fig(14, .semibold, .subheadline)).foregroundStyle(Color.go).fixedSize().padding(.trailing, 16).frame(minHeight: 44).padding(.leading, 4).contentShape(.rect)
            .accessibilityHint("Puts these tasks on your calendar at the times below")
        }
      }
      .buttonStyle(Press())
      Color.line.frame(height: 1)
    }
    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
  }
}
private extension View { func chip() -> some View { font(.fig(13, .medium, .footnote)).lineLimit(1).frame(maxWidth: 240).fixedSize(horizontal: true, vertical: false).padding(.horizontal, 8).padding(.vertical, 5) } }

/// A block that opens its task, with the check on the left and Accept on the right.
struct BlockButton: View {
  @Environment(Store.self) private var store
  @ScaledMetric(relativeTo: .caption) private var accept = 66.0
  @ScaledMetric(relativeTo: .footnote) private var ring = 16.0
  var row: Row, height: CGFloat
  var body: some View {
    let ink = Shade(row.color).ink, one = height / ring * 16 < 46, check = row.canFinish && !row.isTail, hint = row.kind == .hint && !row.isTail // one that ran past midnight has its buttons where it starts
    ZStack(alignment: .topLeading) {
      let face = BlockFace(row: row, height: height, left: check || row.kind == .done ? ring + 6 : 0, right: hint ? accept : 0)
      if row.isTask { Button { store.task = row } label: { face.contentShape(.rect) }.buttonStyle(Press()).accessibilityLabel(says) } else { face.accessibilityElement(children: .ignore).accessibilityLabel(says) }
      if check || row.kind == .done {
        Button { store.finish(row) } label: {
          Ring(color: ink, size: ring, done: row.kind == .done).padding(.leading, 8).padding(.top, one ? 0 : 6).frame(width: ring + 18, height: min(height, 44), alignment: one ? .leading : .topLeading).contentShape(.rect)
        }
        .buttonStyle(Press()).disabled(row.kind == .done).opacity(row.kind == .done ? 0.6 : 1).accessibilityHidden(row.kind == .done).accessibilityLabel("Finish \(row.title)")
      }
      if hint {
        Button { store.accept(row) } label: {
          Text("Accept").font(.fig(12, .semibold, .caption)).foregroundStyle(Color.card).fixedSize().padding(.horizontal, 9).frame(height: min(accept * 0.37, height - 4)).background(ink, in: .rect(cornerRadius: 4))
            .padding(.trailing, 4).padding(.top, one ? 0 : 4).frame(width: accept + 6, height: min(height, 44), alignment: one ? .trailing : .topTrailing).contentShape(.rect)
        }
        .buttonStyle(Press()).frame(maxWidth: .infinity, alignment: .trailing).accessibilityLabel("Accept \(row.clock) for \(row.title)")
      }
    }
    .contextMenu { if row.isTask, row.kind != .done { Actions(row: row) } }
  }
  private var says: String { "\(row.title), \(row.range)\(row.kind == .hint ? ", suggested" : row.kind == .event ? ", event" : row.kind == .done ? ", done" : "")\(row.place.isEmpty ? "" : ", \(row.place)")" }
}

/// What a long press offers.
struct Actions: View {
  @Environment(Store.self) private var store
  var row: Row
  var body: some View {
    if row.canFinish { Button("Finish", systemImage: "checkmark.circle") { store.finish(row) } }
    if row.kind == .hint, !row.isTail { Button("Accept \(row.clock)", systemImage: "calendar.badge.checkmark") { store.accept(row) } }
    if row.canFinish, row.repeats.isEmpty { Button("Move to tomorrow", systemImage: "arrow.turn.up.right") { store.tomorrow(row) } }
    Button("Open", systemImage: "square.and.pencil") { store.task = row }
  }
}
