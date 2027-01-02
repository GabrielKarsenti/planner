import SwiftUI

struct TasksScreen: View {
  enum Part { case todo, planned, due }
  @Environment(Store.self) private var store
  @State private var part = Part.todo
  var body: some View {
    Group {
      if let plan = store.plan {
        VStack(spacing: 0) {
          TopBar(title: "Tasks", detail: "")
          Choice(options: [(.todo, "To do"), (.planned, "This week"), (.due, "Due")], picked: $part).padding(.horizontal, 16).padding(.bottom, 10)
          Status()
          List {
            switch part {
            case .todo:
              AddLine()
              Tasks(name: "To do soon", rows: plan.soon); Tasks(name: "To do later", rows: plan.later); Tasks(name: "Tentative", rows: plan.tentative)
              if plan.soon.isEmpty, plan.later.isEmpty, plan.tentative.isEmpty { Nothing(text: "Every task has a day.") }
            case .planned:
              ForEach(plan.days) { d in Tasks(name: d.date == d.name ? d.name : "\(d.name), \(d.date.components(separatedBy: ", ").last ?? "")", rows: d.rows.filter { $0.isTask && !$0.again && !$0.isTail }, day: false) }
              Tasks(name: "Done today", rows: plan.done, day: false)
              if plan.done.isEmpty, plan.days.allSatisfy({ $0.tasks == 0 }) { Nothing(text: "Nothing planned this week.") }
            case .due:
              Tasks(name: "Due in two weeks", rows: plan.due)
              if plan.due.isEmpty { Nothing(text: "Nothing due in two weeks.") }
            }
          }
          .plannerList().refreshable { await store.refresh() }
        }
      } else if store.loaded { Connect() }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.page)
  }
}

struct SearchScreen: View {
  @Environment(Store.self) private var store
  @State private var words = ""
  @FocusState private var typing
  var body: some View {
    VStack(spacing: 0) {
      TopBar(title: "Search", detail: "")
      HStack(spacing: 10) {
        Image(systemName: "magnifyingglass").font(.system(size: 15, weight: .medium)).foregroundStyle(Color.soft).accessibilityHidden(true)
        TextField("Find a task", text: $words, prompt: Text("Find a task").foregroundStyle(Color.soft)).font(.fig(16, .medium)).foregroundStyle(Color.words)
          .focused($typing).autocorrectionDisabled().submitLabel(.search)
        if !words.isEmpty { Button { words = "" } label: { Image(systemName: "xmark.circle.fill").font(.system(size: 16)).foregroundStyle(Color.faint).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(Press()).accessibilityLabel("Clear") }
      }
      .padding(.leading, 13).padding(.trailing, words.isEmpty ? 13 : 0).frame(minHeight: 46).modifier(Card()).padding(.horizontal, 16).padding(.bottom, 10)
      .onTapGesture { typing = true }
      List {
        if !words.trimmingCharacters(in: .whitespaces).isEmpty {
          let look = words.trimmingCharacters(in: .whitespaces), found = all.filter { r in [r.title, r.group, r.under, r.notes].contains { $0.localizedStandardContains(look) } }
          if found.isEmpty { Nothing(text: "No task has “\(look)” in it.") } else { Tasks(name: "Found", rows: found) }
        } else { Nothing(text: "Search by task, project or notes.") }
      }
      .plannerList()
    }
    .background(Color.page).onAppear { typing = true }
  }
  private var all: [Row] {
    guard let p = store.plan else { return [] }
    var seen = Set<String>()
    return (p.days.flatMap(\.rows).filter { $0.isTask && !$0.again } + p.soon + p.due + p.later + p.tentative + p.done).filter { seen.insert($0.id).inserted }
  }
}

private extension View {
  func plannerList() -> some View { listStyle(.plain).scrollContentBackground(.hidden).environment(\.defaultMinListRowHeight, 10).scrollDismissesKeyboard(.immediately) }
  func bare(top: CGFloat = 0, bottom: CGFloat = 0) -> some View { listRowInsets(EdgeInsets(top: top, leading: 16, bottom: bottom, trailing: 16)).listRowSeparator(.hidden).listRowBackground(Color.clear) }
}
private struct Nothing: View { var text: String; var body: some View { Text(text).font(.fig(15)).foregroundStyle(Color.soft).frame(maxWidth: .infinity).multilineTextAlignment(.center).bare(top: 40) } }

private struct AddLine: View {
  @Environment(Store.self) private var store
  var body: some View {
    Button { store.adding = true } label: {
      HStack(spacing: 10) { Image(systemName: "plus").font(.system(size: 15, weight: .medium)); Text("Add task").font(.fig(16, .medium)); Spacer(minLength: 0) }
        .foregroundStyle(Color.soft).padding(.horizontal, 13).frame(minHeight: 46).modifier(Card())
    }
    .buttonStyle(Press()).bare(top: 2, bottom: 2)
  }
}

/// A heading with its tasks in one bordered card.
private struct Tasks: View {
  var name: String, rows: [Row], day = true
  var body: some View {
    if !rows.isEmpty {
      HStack(spacing: 6) { Text(name).foregroundStyle(Color.words); Text("\(rows.count)").foregroundStyle(Color.faint).monospacedDigit() }
        .font(.fig(15, .semibold, .subheadline)).padding(.top, 18).padding(.bottom, 8).accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader).bare()
      ForEach(rows, id: \.key) { r in
        RowView(row: r, day: day).listRowInsets(EdgeInsets()).listRowSeparator(.hidden)
          .listRowBackground(Slice(first: r.key == rows.first?.key, last: r.key == rows.last?.key).padding(.horizontal, 16))
      }
    }
  }
}
/// One row's part of the card around the list.
private struct Slice: View {
  var first: Bool, last: Bool
  var body: some View {
    let top = first ? 10.0 : 0, end = last ? 10.0 : 0, shape = UnevenRoundedRectangle(topLeadingRadius: top, bottomLeadingRadius: end, bottomTrailingRadius: end, topTrailingRadius: top)
    // The sides reach past the row, so only the ends of the card show a rounded edge.
    shape.fill(Color.card).overlay {
      UnevenRoundedRectangle(topLeadingRadius: top, bottomLeadingRadius: end, bottomTrailingRadius: end, topTrailingRadius: top).strokeBorder(Color.line).padding(.top, first ? 0 : -2).padding(.bottom, last ? 0 : -2)
    }
    .overlay(alignment: .top) { if !first { Color.rule.frame(height: 1).padding(.horizontal, 1) } }.clipped()
  }
}

struct RowView: View {
  @Environment(Store.self) private var store
  var row: Row, day = true
  var body: some View {
    HStack(alignment: .top, spacing: 0) {
      Button { store.finish(row) } label: { Ring(done: row.kind == .done).padding(.leading, 13).padding(.trailing, 11).padding(.top, 12).frame(minHeight: 46, alignment: .top).contentShape(.rect) }
        .buttonStyle(Press()).disabled(!row.canFinish).accessibilityLabel(row.kind == .done ? "Done" : "Finish \(row.title)")
        .sensoryFeedback(.success, trigger: store.said?.id) { _, new in new != nil && store.said?.bad == false }
      Button { store.task = row } label: {
        VStack(alignment: .leading, spacing: 4) {
          Text(row.title).font(.fig(16, .medium)).foregroundStyle(row.kind == .done ? Color.faint : .words).strikethrough(row.kind == .done).lineLimit(3).multilineTextAlignment(.leading)
          Meta(row: row, when: day || row.hasTime)
        }
        .padding(.vertical, 11).frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
      }
      .buttonStyle(Press())
      if row.kind == .hint, !row.isTail {
        Button { store.accept(row) } label: { Text("Accept").font(.fig(13, .semibold, .footnote)).foregroundStyle(Shade(row.color).ink).padding(.horizontal, 10).frame(height: 28).overlay { RoundedRectangle(cornerRadius: 5).strokeBorder(Shade(row.color).ink, style: StrokeStyle(lineWidth: 1, dash: [3, 2.5])) }.padding(.top, 9).padding(.leading, 8).frame(minHeight: 44, alignment: .top).contentShape(.rect) }
          .buttonStyle(Press()).fixedSize().accessibilityLabel("Accept \(row.clock) for \(row.title)")
      }
    }
    .padding(.trailing, 12).padding(.horizontal, 16)
    .contextMenu { if row.kind != .done { Actions(row: row) } }
    .swipeActions(edge: .leading) { if row.canFinish { Button("Done", systemImage: "checkmark") { store.finish(row) }.tint(.go) } }
    .swipeActions(edge: .trailing) { if row.canFinish, row.repeats.isEmpty { Button("Tomorrow", systemImage: "arrow.turn.up.right") { store.tomorrow(row) }.tint(.sel) } }
  }
}
