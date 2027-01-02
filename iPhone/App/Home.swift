import SwiftUI

struct Home: View {
  @Environment(Store.self) private var store
  init() {
    // The tab bar belongs to iOS. It still gets the planner's typeface.
    let small = UIFont(name: "Figtree-SemiBold", size: 10) ?? .systemFont(ofSize: 10, weight: .semibold)
    UITabBarItem.appearance().setTitleTextAttributes([.font: small], for: .normal)
  }
  var body: some View {
    @Bindable var store = store
    TabView(selection: $store.page) {
      Tab("Today", systemImage: "calendar.day.timeline.left", value: Store.Page.today) { TodayScreen() }
      Tab("Tasks", systemImage: "checklist", value: Store.Page.tasks) { TasksScreen() }
      Tab("Search", systemImage: "magnifyingglass", value: Store.Page.search, role: .search) { SearchScreen() }
    }
    .overlay(alignment: .bottom) { if let said = store.said { Toast(said: said).padding(.bottom, 64).padding(.horizontal, 16) } }
    .animation(.snappy, value: store.said)
    .sheet(isPresented: $store.adding) { AddSheet() }
    .sheet(item: $store.task) { TaskSheet(row: $0) }
    .sheet(isPresented: $store.settings) { SettingsSheet() }
    .task { await store.load() }
    .task(id: store.plan != nil) { if store.plan != nil { await Reminders.ask() } }
  }
}

/// The name of the page, with the two buttons every page has.
struct TopBar: View {
  @Environment(Store.self) private var store
  var title: String, detail: String
  var over = false
  var body: some View {
    HStack(alignment: .center, spacing: 4) {
      VStack(alignment: .leading, spacing: 0) {
        Text(title).font(.fig(26, .bold, .title)).tracking(-0.5).foregroundStyle(Color.words).lineLimit(1).minimumScaleFactor(0.7).accessibilityAddTraits(.isHeader)
        if !detail.isEmpty { Text(detail).font(.fig(14, .medium, .subheadline)).monospacedDigit().foregroundStyle(over ? Color.overdue : .soft).lineLimit(1).minimumScaleFactor(0.8) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      Button { store.settings = true } label: { Square(icon: "gearshape") }.accessibilityLabel("Settings")
      Button { store.adding = true } label: { Square(icon: "plus", strong: true) }.accessibilityLabel("Add task")
    }
    .buttonStyle(Press()).padding(.leading, 16).padding(.trailing, 12).padding(.top, 6).padding(.bottom, 8)
  }
}

/// The planner's small square button. The tap area is larger than it looks.
struct Square: View {
  var icon: String, strong = false
  var body: some View {
    Image(systemName: icon).font(.system(size: 16, weight: strong ? .semibold : .regular)).foregroundStyle(strong ? Color.goText : .soft)
      .frame(width: 36, height: 36).background(strong ? Color.go : .card, in: .rect(cornerRadius: 8))
      .overlay { if !strong { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) } }
      .shadow(color: .black.opacity(0.06), radius: 1, y: 1).frame(width: 44, height: 44).contentShape(.rect)
  }
}
struct Press: ButtonStyle { func makeBody(configuration c: Configuration) -> some View { c.label.opacity(c.isPressed ? 0.6 : 1).animation(.easeOut(duration: 0.12), value: c.isPressed) } }

/// A wide button: green for the main thing to do, white for the rest.
struct Wide: ButtonStyle {
  @Environment(\.isEnabled) private var on
  var main = true
  func makeBody(configuration c: Configuration) -> some View {
    c.label.font(.fig(16, .semibold)).lineLimit(1).minimumScaleFactor(0.8).foregroundStyle(!on ? Color.faint : main ? .goText : .words)
      .padding(.horizontal, 14).frame(maxWidth: .infinity, minHeight: 46).background(!on ? Color.pick : main ? .go : .card, in: .rect(cornerRadius: 8))
      .overlay { if !main { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) } }
      .opacity(c.isPressed ? 0.7 : 1).contentShape(.rect)
  }
}

/// A white box with a thin border, like the lists on the Mac.
struct Card: ViewModifier {
  var strong = false
  func body(content: Content) -> some View {
    content.background(Color.card, in: .rect(cornerRadius: 10)).overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(strong ? Color.sel : .line, lineWidth: strong ? 2 : 1) }.shadow(color: .black.opacity(0.04), radius: 1, y: 1)
  }
}

/// Picks one of a few, as the planner does on the Mac.
struct Choice<Value: Hashable>: View {
  @Namespace private var space
  @Environment(\.accessibilityReduceMotion) private var still
  var options: [(Value, String)]
  @Binding var picked: Value
  var body: some View {
    HStack(spacing: 2) {
      ForEach(options, id: \.0) { value, name in
        let on = value == picked
        Button { withAnimation(still ? nil : .snappy(duration: 0.22)) { picked = value } } label: {
          Text(name).font(.fig(14, on ? .semibold : .medium, .subheadline)).lineLimit(1).minimumScaleFactor(0.7).foregroundStyle(on ? Color.words : .soft)
            .padding(.horizontal, 4).frame(maxWidth: .infinity, minHeight: 34)
            .background { if on { RoundedRectangle(cornerRadius: 6).fill(Color.picked).shadow(color: .black.opacity(0.1), radius: 1, y: 1).matchedGeometryEffect(id: "on", in: space) } }
            .padding(.vertical, 3).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
      }
    }
    .padding(.horizontal, 3).background(Color.pick, in: .rect(cornerRadius: 9)).sensoryFeedback(.selection, trigger: picked)
  }
}

struct Toast: View {
  @Environment(Store.self) private var store
  var said: Store.Said
  var body: some View {
    HStack(spacing: 14) {
      if said.bad { Image(systemName: "exclamationmark.triangle.fill").accessibilityHidden(true) }
      Text(said.text).font(.fig(15, .medium, .subheadline)).lineLimit(4)
      if let undo = said.undo { Button("Undo") { Task { await store.undo(undo) } }.font(.fig(15, .semibold, .subheadline)).foregroundStyle(Color.toastGo).padding(.vertical, 6).contentShape(.rect) }
    }
    .foregroundStyle(Color.toastText).padding(.horizontal, 16).padding(.vertical, 8).frame(minHeight: 46)
    .background(Color.toast, in: .rect(cornerRadius: 10)).shadow(color: .black.opacity(0.2), radius: 14, y: 6)
    .onTapGesture { store.said = nil }
    .transition(.move(edge: .bottom).combined(with: .opacity))
    .task(id: said.id) {
      AccessibilityNotification.Announcement(said.text).post()
      try? await Task.sleep(for: .seconds(said.bad ? 9 : said.undo != nil ? 8 : 5))
      if !Task.isCancelled, store.said?.id == said.id { store.said = nil }
    }
  }
}

/// Why the plan may be old. Says nothing while all is well.
struct Status: View {
  @Environment(Store.self) private var store
  var body: some View {
    if !store.reached || store.waiting > 0 {
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        Image(systemName: store.reached ? "icloud.and.arrow.up" : "icloud.slash").font(.system(size: 14)).foregroundStyle(Color.soft)
        VStack(alignment: .leading, spacing: 1) {
          Text(!store.reached ? "Your Mac isn't answering" : store.stuck > 0 ? "Your Mac couldn't save \(store.stuck == 1 ? "a change" : "\(store.stuck) changes") yet" : "Sending to your Mac").font(.fig(14, .semibold, .subheadline)).foregroundStyle(Color.words)
          Text(detail).font(.fig(13, .regular, .footnote)).foregroundStyle(Color.soft)
        }
        Spacer(minLength: 0)
      }
      .padding(.horizontal, 12).padding(.vertical, 9).modifier(Card()).padding(.horizontal, 16).padding(.bottom, 8)
      .accessibilityElement(children: .combine)
    }
  }
  private var detail: String {
    let kept = store.waiting > 0 ? "\(store.waiting) change\(store.waiting == 1 ? "" : "s") waiting on this phone. " : ""
    let when = store.updated.map { "Last updated \($0.formatted(.relative(presentation: .named)))." } ?? ""
    return kept + when + (store.reached ? "" : " It needs to be awake, with Tailscale on for both.")
  }
}

struct Connect: View {
  @Environment(Store.self) private var store
  var body: some View {
    VStack(spacing: 10) {
      if store.working { ProgressView(); Text("Connecting to your Mac").font(.fig(15, .medium)).foregroundStyle(Color.soft) } else {
        Image(systemName: "macbook.and.iphone").font(.system(size: 40, weight: .light)).foregroundStyle(Color.go).padding(.bottom, 6).accessibilityHidden(true)
        Text("Connect to your Mac").font(.fig(20, .bold, .title3)).foregroundStyle(Color.words)
        Text("Turn on Tailscale on this iPhone, and keep your Mac awake with Planner running.").font(.fig(15)).foregroundStyle(Color.soft).multilineTextAlignment(.center)
        Button("Try again") { Task { await store.refresh() } }.buttonStyle(Wide()).frame(width: 180).padding(.top, 10)
      }
    }
    .padding(.horizontal, 36).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.page)
  }
}
