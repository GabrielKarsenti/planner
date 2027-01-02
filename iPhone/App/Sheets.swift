import SwiftUI
import UserNotifications

/// Every sheet: a title with a way out on the left, and what it's about below.
struct SheetPage<Content: View, Foot: View>: View {
  @Environment(\.dismiss) private var dismiss
  var title: String
  @ViewBuilder var content: Content
  @ViewBuilder var foot: Foot
  var body: some View {
    ScrollView { VStack(alignment: .leading, spacing: 14) { content }.padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 24) }
      .scrollBounceBehavior(.basedOnSize).scrollDismissesKeyboard(.interactively)
      .safeAreaInset(edge: .top, spacing: 0) {
        Text(title).font(.fig(17, .semibold, .headline)).foregroundStyle(Color.words).accessibilityAddTraits(.isHeader).frame(maxWidth: .infinity, minHeight: 44)
          .overlay(alignment: .trailing) { Button { dismiss() } label: { Square(icon: "xmark") }.buttonStyle(Press()).accessibilityLabel("Close") }
          .padding(.horizontal, 12).padding(.top, 14).padding(.bottom, 8).background(Color.page)
      }
      .safeAreaInset(edge: .bottom, spacing: 0) { VStack(spacing: 0) { foot } } // the stack keeps the page visible when there are no buttons
      .background(Color.page).presentationBackground(Color.page).presentationDragIndicator(.visible).presentationCornerRadius(24)
  }
}
/// The bar of buttons at the bottom of a sheet.
struct Foot<Content: View>: View {
  @ViewBuilder var content: Content
  var body: some View {
    HStack(spacing: 10) { content }.padding(.horizontal, 16).padding(.vertical, 10).background(Color.page).overlay(alignment: .top) { Color.line.frame(height: 1) }
  }
}
/// Lines in a bordered card with thin rules between them.
struct Panel<Content: View>: View {
  var name = ""
  @ViewBuilder var content: Content
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if !name.isEmpty { Text(name).font(.fig(15, .semibold, .subheadline)).foregroundStyle(Color.words).padding(.top, 6).accessibilityAddTraits(.isHeader) }
      VStack(spacing: 0) {
        Group(subviews: content) { all in
          ForEach(all) { v in
            if v.id != all.first?.id { Color.rule.frame(height: 1) }
            v
          }
        }
      }
      .modifier(Card())
    }
  }
}
struct Line<Content: View>: View {
  var name: String
  @ViewBuilder var content: Content
  var body: some View {
    HStack(spacing: 10) { Text(name).font(.fig(15, .medium)).foregroundStyle(Color.words).frame(maxWidth: .infinity, alignment: .leading); content }.padding(.horizontal, 13).padding(.vertical, 5).frame(minHeight: 48)
  }
}
struct Switch: View {
  var name: String
  @Binding var on: Bool
  var body: some View { Toggle(isOn: $on.animation(.snappy)) { Text(name).font(.fig(15, .medium)).foregroundStyle(Color.words) }.tint(.go).padding(.horizontal, 13).padding(.vertical, 5).frame(minHeight: 48) }
}
struct Hint: View { var text: String; var body: some View { Text(text).font(.fig(13, .regular, .footnote)).foregroundStyle(Color.soft).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 2) } }

/// Type a plan the way you'd say it. What it understood shows below as you type.
struct AddSheet: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  @State private var words = ""
  @State private var drafts: [Draft] = []
  /// A second tap while the sheet closes shouldn't add it twice.
  @State private var saved = false
  @FocusState private var typing: Bool
  var body: some View {
    SheetPage(title: "Add task") {
      TextField("Finish lab report Friday 3pm for 1 hour", text: $words, prompt: Text("Finish lab report Friday 3pm for 1 hour").foregroundStyle(Color.faint), axis: .vertical).font(.fig(17, .medium)).foregroundStyle(Color.words)
        .lineLimit(2...6).focused($typing).submitLabel(.done).padding(13).modifier(Card(strong: typing))
        .onChange(of: words) { _, new in if new.hasSuffix("\n") { words = String(new.dropLast()); save() } }
      if drafts.isEmpty { Hint(text: "Add a day, time, length, class or project, “due Friday”, or “every week”. Separate tasks with commas or new lines.") } else {
        Panel(name: drafts.count == 1 ? "Adds" : "Adds \(drafts.count) tasks") {
          ForEach(Array(drafts.enumerated()), id: \.offset) { _, d in
            HStack(alignment: .top, spacing: 11) {
              Ring().padding(.top, 1).accessibilityHidden(true)
              VStack(alignment: .leading, spacing: 3) {
                Text(d.title).font(.fig(16, .medium)).foregroundStyle(Color.words)
                if !d.about.isEmpty { Text(d.about.joined(separator: " · ")).font(.fig(13, .medium, .footnote)).foregroundStyle(Color.soft) }
              }
              Spacer(minLength: 0)
            }
            .padding(.horizontal, 13).padding(.vertical, 11)
          }
        }
      }
    } foot: {
      Foot { Button(drafts.count > 1 ? "Add \(drafts.count) tasks" : "Add task") { save() }.buttonStyle(Wide()).disabled(words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }
    }
    .task(id: words) {
      try? await Task.sleep(for: .milliseconds(120))
      if !Task.isCancelled { drafts = await read(words) }
    }
    .onAppear { typing = true }
    .presentationDetents([.medium, .large])
    .interactiveDismissDisabled(!words.isEmpty) // a stray tap outside shouldn't throw away what he typed
  }
  private func read(_ text: String) async -> [Draft] {
    text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? [] : await Task.detached { Rules.shared.drafts(text) }.value.filter { !$0.title.isEmpty }
  }
  private func save() {
    let text = words
    guard !saved, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    saved = true
    Task {
      let all = await read(text)
      // Before the first connection the class and project names aren't known, so the words are kept as they are.
      let ops = all.isEmpty ? [Op(op: .create, fields: ["title": .text(text.trimmingCharacters(in: .whitespacesAndNewlines))])] : all.map { Op(op: .create, fields: $0.fields) }
      dismiss()
      await store.act(ops, ops.count == 1 ? "Added \(all.first?.title ?? "task")" : "Added \(ops.count) tasks")
    }
  }
}

struct TaskSheet: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  @State private var hasDay: Bool
  @State private var hasTime: Bool
  @State private var hasDue: Bool
  @State private var when: Date
  @State private var due: Date
  @State private var minutes: Int
  @State private var status: String
  @State private var asking = false
  private let row: Row, old: (day: String, time: String, due: String)

  init(row: Row) {
    self.row = row
    let c = Calendar.current, parse = { (s: String) in Self.date(s) }
    let day = parse(row.wasDay), t = row.wasTime.split(separator: ":").compactMap { Int($0) }
    old = (day == nil ? "" : row.wasDay, row.wasTime, row.due)
    _hasDay = State(initialValue: day != nil); _hasTime = State(initialValue: t.count == 2); _hasDue = State(initialValue: !row.due.isEmpty)
    let base = day ?? parse(row.day) ?? c.startOfDay(for: .now), fallback = row.hasTime ? c.dateComponents([.hour, .minute], from: row.start) : DateComponents(hour: 17, minute: 0)
    _when = State(initialValue: c.date(bySettingHour: t.first ?? fallback.hour ?? 17, minute: t.last ?? fallback.minute ?? 0, second: 0, of: base) ?? base)
    _due = State(initialValue: parse(row.due) ?? c.startOfDay(for: .now)); _minutes = State(initialValue: row.minutes); _status = State(initialValue: row.status)
  }
  var body: some View {
    let open = row.kind != .done
    SheetPage(title: "Task") {
      HStack(alignment: .top, spacing: 12) {
        if open { Button { store.finish(row); dismiss() } label: { Ring(size: 24).padding(.vertical, 4).padding(.trailing, 6).contentShape(.rect) }.buttonStyle(Press()).disabled(!row.canFinish).accessibilityLabel("Finish") } else { Ring(size: 24, done: true).padding(.vertical, 4) }
        VStack(alignment: .leading, spacing: 5) {
          Text(row.title).font(.fig(21, .semibold, .title3)).foregroundStyle(Color.words).strikethrough(!open).fixedSize(horizontal: false, vertical: true)
          Meta(row: row, when: false)
        }
      }
      .padding(.bottom, 2)
      if row.kind == .hint, !row.isTail {
        let s = Shade(row.color)
        HStack(spacing: 10) {
          VStack(alignment: .leading, spacing: 1) { Text("Suggested time").font(.fig(13, .medium, .footnote)); Text("\(row.dayName), \(row.range.isEmpty ? row.clock : row.range)").font(.fig(16, .semibold)) }.foregroundStyle(s.ink)
          Spacer(minLength: 0)
          Button { store.accept(row); dismiss() } label: { Text("Accept").font(.fig(15, .semibold, .subheadline)).foregroundStyle(Color.card).padding(.horizontal, 16).frame(minHeight: 38).background(s.ink, in: .rect(cornerRadius: 7)).padding(.vertical, 3).contentShape(.rect) }.buttonStyle(Press())
        }
        .padding(.horizontal, 13).padding(.vertical, 8).background(Color.card, in: .rect(cornerRadius: 10)).overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(s.ink, style: StrokeStyle(lineWidth: 1, dash: [4, 3])) }
      }
      if open {
        Choice(options: [row.open ? "Needs me" : "To do", "In progress", "Later", "Tentative"].map { ($0, $0) }, picked: $status)
        Panel {
          Switch(name: "Day", on: $hasDay)
          if hasDay {
            Line(name: "On") { DatePicker("On", selection: $when, displayedComponents: .date).labelsHidden() }
            Switch(name: "Time", on: $hasTime)
            if hasTime { Line(name: "At") { DatePicker("At", selection: $when, displayedComponents: .hourAndMinute).labelsHidden() } }
          }
          Line(name: "Takes") { Length(minutes: $minutes) }
          Switch(name: "Deadline", on: $hasDue)
          if hasDue { Line(name: "Due") { DatePicker("Due", selection: $due, displayedComponents: .date).labelsHidden() } }
        }
        if hasDay { Hint(text: hasTime ? (row.accepted || changes["accepted"] != nil ? "This time goes on your calendar, and you get a reminder." : "Accept this time to put it on your calendar.") : "Without a time, Planner suggests one.") }
      }
      if !row.notes.isEmpty { Panel(name: "Notes") { Text(row.notes).font(.fig(15)).foregroundStyle(Color.words).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(13) } }
    } foot: {
      if open {
        Foot {
          if !row.open { Button("Delete") { asking = true }.font(.fig(16, .medium)).foregroundStyle(Color.overdue).frame(minWidth: 84, minHeight: 46).contentShape(.rect).buttonStyle(Press()) }
          Button("Save") { save() }.buttonStyle(Wide()).disabled(changes.isEmpty)
        }
      }
    }
    .confirmationDialog("Delete “\(row.title)”?", isPresented: $asking, titleVisibility: .visible) {
      Button("Delete", role: .destructive) { Task { await store.act([.delete(row)], "Deleted \(row.title)") }; dismiss() }
    }
    .presentationDetents([.large])
  }
  /// Only what he changed, so nothing else in the note is touched.
  private var changes: [String: Value] {
    var c: [String: Value] = [:]
    let clock = Calendar.current.dateComponents([.hour, .minute], from: when)
    let day = hasDay ? Reminders.localDay(when) : "", time = hasDay && hasTime ? String(format: "%02d:%02d", clock.hour ?? 0, clock.minute ?? 0) : "", d = hasDue ? Reminders.localDay(due) : ""
    if day != old.day { c["day"] = .text(day) }
    if time != old.time { c["time"] = .text(time); if !time.isEmpty { c["accepted"] = .text("yes") } }
    if d != old.due { c["due"] = .text(d) }
    if minutes != row.minutes { c["minutes"] = .number(minutes) }
    if status != row.status { c["status"] = .text(status) }
    return c
  }
  private func save() { let c = changes; dismiss(); Task { await store.act([.update(row, c)], "Saved \(row.title)") } }
  private static func date(_ s: String) -> Date? {
    let p = s.split(separator: "-").compactMap { Int($0) }
    return p.count == 3 ? Calendar(identifier: .gregorian).date(from: DateComponents(year: p[0], month: p[1], day: p[2])) : nil
  }
}

struct SettingsSheet: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL
  @State private var prefs = Prefs.load()
  @State private var allowed: UNAuthorizationStatus = .notDetermined
  @State private var count = 0
  var body: some View {
    SheetPage(title: "Settings") {
      switch allowed {
      case .notDetermined: Button("Turn on reminders") { Task { _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]); await look() } }.buttonStyle(Wide())
      case .denied: Button("Allow notifications in Settings") { if let u = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(u) } }.buttonStyle(Wide())
      default: EmptyView()
      }
      Panel(name: "Tasks") {
        Switch(name: "When a task starts", on: $prefs.starts)
        if prefs.starts {
          Line(name: "Remind me") {
            Menu { Picker("Remind me", selection: $prefs.lead) { ForEach([0, 5, 10, 15, 30], id: \.self) { Text(lead($0)).tag($0) } } } label: {
              HStack(spacing: 5) { Text(lead(prefs.lead)).font(.fig(15, .medium)); Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold)) }.foregroundStyle(Color.soft).frame(minHeight: 38).contentShape(.rect)
            }
          }
          Switch(name: "Suggested times too", on: $prefs.suggested)
        }
      }
      Hint(text: "Only tasks with a set time remind you, unless you include suggested times. Calendar events are left to your calendar app.")
      Panel(name: "Summaries") {
        Switch(name: "Morning summary", on: $prefs.brief)
        if prefs.brief { Line(name: "At") { DatePicker("Morning summary at", selection: time(\.briefAt), displayedComponents: .hourAndMinute).labelsHidden() } }
        Switch(name: "Due tomorrow", on: $prefs.due)
        if prefs.due { Line(name: "At") { DatePicker("Due tomorrow at", selection: time(\.dueAt), displayedComponents: .hourAndMinute).labelsHidden() } }
      }
      if allowed == .authorized { Hint(text: count == 1 ? "1 reminder is set for the coming week." : "\(count) reminders are set for the coming week.") }
      Panel(name: "Your Mac") {
        fact("Status", store.working ? "Checking" : store.reached ? "Connected" : "Not answering")
        if let u = store.updated { fact("Updated", u.formatted(.relative(presentation: .named))) }
        if store.waiting > 0 { fact("Changes waiting", "\(store.waiting)") }
      }
    } foot: { EmptyView() }
    .onChange(of: prefs) { _, new in new.save(); Task { await look() } }
    .task { await look() }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)) { _ in Task { await look() } }
  }
  private func lead(_ m: Int) -> String { m == 0 ? "At the start" : "\(m) min before" }
  private func fact(_ name: String, _ value: String) -> some View { Line(name: name) { Text(value).font(.fig(15)).foregroundStyle(Color.soft) }.accessibilityElement(children: .combine) }
  private func look() async {
    let center = UNUserNotificationCenter.current()
    allowed = await center.notificationSettings().authorizationStatus
    await Reminders.renew()
    count = await center.pendingNotificationRequests().count
  }
  private func time(_ key: WritableKeyPath<Prefs, String>) -> Binding<Date> {
    Binding { let p = prefs[keyPath: key].split(separator: ":").compactMap { Int($0) }; return Calendar.current.date(bySettingHour: p.first ?? 8, minute: p.last ?? 0, second: 0, of: .now) ?? .now } set: {
      let c = Calendar.current.dateComponents([.hour, .minute], from: $0); prefs[keyPath: key] = String(format: "%02d:%02d", c.hour ?? 8, c.minute ?? 0)
    }
  }
}

/// How long a task takes, in steps of 5 minutes, or 15 from an hour on.
struct Length: View {
  @Binding var minutes: Int
  var body: some View {
    HStack(spacing: 0) {
      Button { step(-1) } label: { Square(icon: "minus") }.disabled(minutes <= 5)
      Text(minutes < 60 ? "\(minutes) min" : Duration.seconds(minutes * 60).formatted(.units(allowed: [.hours, .minutes], width: .narrow))).font(.fig(15, .medium)).monospacedDigit().foregroundStyle(Color.words).frame(minWidth: 64)
      Button { step(1) } label: { Square(icon: "plus") }.disabled(minutes >= Self.most)
    }
    .buttonStyle(Press()).buttonRepeatBehavior(.enabled)
    .accessibilityElement(children: .ignore).accessibilityLabel("Takes").accessibilityValue("\(minutes) minutes").accessibilityAdjustableAction { step($0 == .increment ? 1 : -1) }
  }
  private func step(_ way: Int) { let by = minutes > 60 || (minutes == 60 && way > 0) ? 15 : 5; minutes = min(Self.most, max(5, minutes + way * by)) }
  /// A day, the most a note can hold.
  private static let most = 1440
}
