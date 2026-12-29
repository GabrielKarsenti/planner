import SwiftUI
import WidgetKit

// The planner's look, the same as on the Mac. The numbers come from web/src/style.css, so a change there belongs here too.

extension Color {
  static let page = Color(light: 0xF7F8F9, dark: 0x1A1A1B), card = Color(light: 0xFFFFFF, dark: 0x242426), lift = Color(light: 0xFFFFFF, dark: 0x2B2B2E)
  static let line = Color(light: 0xE6E8EB, dark: 0x303033), rule = Color(light: 0xEEF0F2, dark: 0x2E2E31), edge = Color(light: 0xD5D8DD, dark: 0x434347)
  static let words = Color(light: 0x2F3237, dark: 0xE6E6E7), soft = Color(light: 0x5F646D, dark: 0xA5A6AB), faint = Color(light: 0x646972, dark: 0x9A9BA1)
  static let pick = Color(light: 0xE9ECEF, dark: 0x2F2F32), picked = Color(light: 0xFFFFFF, dark: 0x48484D), ring = Color(light: 0xA3A9B3, dark: 0x7B7C83)
  static let go = Color(light: 0x157A49, dark: 0x2DC88C), goText = Color(light: 0xFFFFFF, dark: 0x06291A), sel = Color(light: 0x2F6FDE, dark: 0x7CADFF)
  static let bar = Color(light: 0x3CC07F, dark: 0x2DC88C), barSoft = Color(light: 0xA9B2BF, dark: 0x6D717A), track = Color(light: 0xE4E7EA, dark: 0x343437), overBar = Color(light: 0xE2604F, dark: 0xFF8A7E)
  static let overdue = Color(light: 0xC0362C, dark: 0xFF8A7E), nowLine = Color(light: 0xD93F33, dark: 0xFF6A5E), todayDot = Color(light: 0xCB372C, dark: 0xCB372C)
  static let toast = Color(light: 0x2F3237, dark: 0xF0F0F1), toastText = Color(light: 0xFFFFFF, dark: 0x1C1C1D), toastGo = Color(light: 0x8FE3B7, dark: 0x146B42)
  init(light: UInt32, dark: UInt32) { self.init(light: UIColor(hex: light), dark: UIColor(hex: dark)) }
  init(light: UIColor, dark: UIColor) { self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? dark : light }) }
}
extension UIColor {
  convenience init(hex: UInt32) { self.init(red: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1) }
}

extension Font {
  enum Fig: String { case regular = "Regular", medium = "Medium", semibold = "SemiBold", bold = "Bold" }
  /// Figtree, the planner's typeface. It grows with the text size set on the phone.
  static func fig(_ size: CGFloat, _ weight: Fig = .regular, _ style: TextStyle = .body) -> Font { .custom("Figtree-\(weight.rawValue)", size: size, relativeTo: style) }
}

/// One project's color in the shades the planner uses: solid for an event, a tint for a task, and an ink that reads on both.
struct Shade {
  let hue: Color, on: Color, ink: Color, tint: Color, trim: Color
  init(_ hex: String) {
    let c = UInt32(hex.dropFirst(), radix: 16) ?? 0x9AA3B2, lab = Lab(c)
    hue = Color(light: c, dark: c)
    let on = lab.with(light: lab.l < 0.58 ? 0.99 : 0.165, most: 0.05).color
    self.on = Color(light: on, dark: on)
    ink = Color(light: lab.with(light: 0.44, most: 0.13).color, dark: lab.with(light: 0.83, most: 0.11).color)
    tint = Color(light: lab.mixed(0.16, Lab(0xFFFFFF)).color, dark: lab.mixed(0.22, Lab(0x232325)).color)
    trim = Color(light: lab.mixed(0.5, Lab(0xFFFFFF)).color, dark: lab.mixed(0.48, Lab(0x232325)).color)
  }
}
/// The oklab color space, which the website's shades are mixed in.
private struct Lab {
  var l: Double, a: Double, b: Double
  init(l: Double, a: Double, b: Double) { self.l = l; self.a = a; self.b = b }
  init(_ hex: UInt32) {
    let v = [16, 8, 0].map { shift -> Double in let x = Double(hex >> shift & 255) / 255; return x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4) }
    let l = cbrt(0.4122214708 * v[0] + 0.5363325363 * v[1] + 0.0514459929 * v[2]), m = cbrt(0.2119034982 * v[0] + 0.6806995451 * v[1] + 0.1073969566 * v[2]), s = cbrt(0.0883024619 * v[0] + 0.2817188376 * v[1] + 0.6299787005 * v[2])
    self.init(l: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s)
  }
  func with(light: Double, most: Double) -> Lab { let c = hypot(a, b), k = c > most ? most / c : 1; return Lab(l: light, a: a * k, b: b * k) }
  func mixed(_ part: Double, _ o: Lab) -> Lab { Lab(l: l * part + o.l * (1 - part), a: a * part + o.a * (1 - part), b: b * part + o.b * (1 - part)) }
  var color: UIColor {
    let x = pow(l + 0.3963377774 * a + 0.2158037573 * b, 3), y = pow(l - 0.1055613458 * a - 0.0638541728 * b, 3), z = pow(l - 0.0894841775 * a - 1.2914855480 * b, 3)
    let rgb = [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.7076147010 * z]
      .map { v -> CGFloat in let v = min(1, max(0, v)); return v <= 0.0031308 ? 12.92 * v : 1.055 * pow(v, 1 / 2.4) - 0.055 }
    return UIColor(red: rgb[0], green: rgb[1], blue: rgb[2], alpha: 1)
  }
}

// MARK: Shared pieces

/// How full a day is: calendar events in gray, then tasks in green.
struct Fill: View {
  @Environment(\.widgetRenderingMode) private var mode
  var day: Day
  var body: some View {
    GeometryReader { g in
      HStack(spacing: 0) {
        (full ? Color.barSoft : .primary.opacity(0.45)).frame(width: g.size.width * day.meets)
        (!full ? Color.primary : day.over ? .overBar : .bar).frame(width: g.size.width * day.plans)
        Spacer(minLength: 0)
      }
    }
    .frame(height: 5).background(full ? Color.track : .primary.opacity(0.15)).clipShape(.rect(cornerRadius: 3)).accessibilityHidden(true)
  }
  /// False on a tinted Home Screen, where only light and dark are left to tell things apart.
  private var full: Bool { mode == .fullColor }
}

/// The date, in a red circle when it's today.
struct DateDot: View {
  @Environment(\.widgetRenderingMode) private var mode
  var number: String, today: Bool, size: CGFloat = 17
  var body: some View {
    Text(number).font(.fig(size, .semibold)).monospacedDigit().foregroundStyle(mode != .fullColor ? Color.primary : today ? .white : .words).lineLimit(1).minimumScaleFactor(0.6)
      .frame(width: size * 1.75, height: size * 1.75).background { if today { Circle().fill(mode == .fullColor ? Color.todayDot : .primary.opacity(0.2)) } }
  }
}

/// A task or event the way the calendar draws it: solid for an event, tinted for a task, dashed for a time he hasn't accepted.
struct BlockFace: View {
  @Environment(\.widgetRenderingMode) private var mode
  /// How much larger text is than usual, so what fits in a block is judged by the text in it.
  @ScaledMetric(relativeTo: .footnote) private var large = 1.0
  var row: Row, height: CGFloat
  /// Room for the check on the left, and for the Accept button on the right.
  var left: CGFloat = 0, right: CGFloat = 0
  /// In a list of blocks each one names its time, since no hours stand beside it.
  var alone = false, big = false

  var body: some View {
    let s = Shade(row.color), one = tall < 46, face = RoundedRectangle(cornerRadius: 5)
    let ink = mode != .fullColor ? Color.primary : row.kind == .event ? (row.quiet ? Color.soft : s.on) : s.ink
    Group {
      if one {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          title.lineLimit(1)
          if row.kind != .hint || alone, row.hasTime { Text(row.clock).font(.fig(small ? 11 : 12, .medium, .caption)).fixedSize().layoutPriority(1) }
        }
      } else {
        VStack(alignment: .leading, spacing: 1) {
          title.lineLimit(max(1, Int((tall - (row.hasTime ? 27 : 10)) / (big ? 19 : 16))))
          if row.hasTime { Text(!alone && tall > 74 && !row.place.isEmpty ? "\(row.range), \(row.place)" : row.range).font(.fig(12, .medium, .caption)).lineLimit(tall > 74 ? 2 : 1) }
        }
      }
    }
    .foregroundStyle(ink)
    .padding(.leading, 8 + left).padding(.trailing, 6 + right).padding(.vertical, small ? 0 : one ? 2 : 5)
    .frame(maxWidth: .infinity, alignment: .leading).frame(height: height, alignment: one ? .center : .topLeading)
    .background {
      if mode != .fullColor { face.fill(Color.primary.opacity(row.kind == .hint || row.quiet ? 0.06 : row.kind == .event ? 0.24 : 0.14)) } else { face.fill(row.kind == .hint || row.quiet ? Color.card : row.kind == .event ? s.hue : s.tint) }
    }
    .overlay {
      if row.kind == .hint { face.strokeBorder(ink, style: StrokeStyle(lineWidth: 1, dash: [3, 2.5])) } else if row.kind != .event || row.quiet { face.strokeBorder(mode != .fullColor ? Color.primary.opacity(0.3) : row.quiet ? Color.edge : s.trim, lineWidth: 1) }
    }
    .clipShape(face).opacity(row.kind == .done || row.again ? 0.6 : 1)
  }
  private var small: Bool { tall < 24 }
  private var tall: CGFloat { height / large }
  private var title: some View { Text(row.title).font(.fig(small ? 11 : big ? 15 : 13, .semibold, .footnote)).strikethrough(row.kind == .done).privacySensitive() }
}

/// The empty circle that finishes a task.
struct Ring: View {
  var color: Color = .ring, size: CGFloat = 20, done = false
  var body: some View {
    Circle().strokeBorder(done ? Color.go : color, lineWidth: 1.5).background { if done { Circle().fill(Color.go) } }
      .overlay { if done { Image(systemName: "checkmark").font(.system(size: size * 0.5, weight: .heavy)).foregroundStyle(Color.goText) } }.frame(width: size, height: size)
  }
}

/// The hours of a day with everything in its place.
struct Hours<Cell: View>: View {
  var rows: [Row], from: Double, to: Double, hour: CGFloat, now: Double?
  var side: CGFloat = 52
  @ViewBuilder var cell: (Row, CGFloat) -> Cell
  var body: some View {
    GeometryReader { g in
      let wide = g.size.width - side - 4
      ZStack(alignment: .topLeading) {
        ForEach(Array(stride(from: from, through: to, by: 60)), id: \.self) { m in
          Color.line.frame(width: g.size.width - side, height: 1).offset(x: side, y: y(m))
          Text(name(m)).font(.fig(11, .medium, .caption2)).foregroundStyle(Color.faint).lineLimit(1).fixedSize().frame(width: side - 9, height: 16, alignment: .trailing).offset(y: y(m) - 8)
          if m < to, hour >= 56 { Path { $0.move(to: .zero); $0.addLine(to: CGPoint(x: g.size.width - side, y: 0)) }.stroke(Color.line, style: StrokeStyle(lineWidth: 1, dash: [1, 2])).offset(x: side, y: y(m + 30)) }
        }
        .accessibilityHidden(true)
        ForEach(rows, id: \.key) { r in
          let top = max(y(r.minute), 0), h = max(18, min(y(r.minute + r.long), y(to)) - top - 2), w = wide / CGFloat(max(1, r.lanes))
          cell(r, h).frame(width: max(0, w - 3), height: h).offset(x: side + 3 + w * CGFloat(r.lane), y: top + 1)
        }
        if let now, now >= from, now <= to {
          Color.nowLine.frame(width: g.size.width - side, height: 2).overlay(alignment: .leading) { Circle().fill(Color.nowLine).frame(width: 8, height: 8).offset(x: -4) }
            .offset(x: side, y: y(now) - 1).allowsHitTesting(false).accessibilityHidden(true)
        }
      }
    }
    .frame(height: y(to) + 1)
  }
  private func y(_ minute: Double) -> CGFloat { (minute - from) / 60 * hour }
  private func name(_ m: Double) -> String { let h = Int(m / 60) % 24; return h == 12 ? "Noon" : h == 0 ? "Midnight" : "\(h % 12) \(h < 12 ? "AM" : "PM")" }
}

/// Puts things in a line and starts a new one when it's full.
struct Flow: Layout {
  var gap: CGFloat = 8, lines: CGFloat = 4
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize { place(subviews, proposal.width ?? .infinity).size }
  func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for (v, f) in zip(subviews, place(subviews, b.width).frames) { v.place(at: CGPoint(x: b.minX + f.minX, y: b.minY + f.midY), anchor: .leading, proposal: ProposedViewSize(f.size)) }
  }
  private func place(_ views: Subviews, _ width: CGFloat) -> (size: CGSize, frames: [CGRect]) {
    var out: [CGRect] = [], x = 0.0, y = 0.0, tall = 0.0, wide = 0.0
    for v in views {
      let s = v.sizeThatFits(ProposedViewSize(width: width, height: nil))
      if x > 0, x + s.width > width + 0.5 { x = 0; y += tall + lines; tall = 0 }
      out.append(CGRect(x: x, y: y, width: s.width, height: s.height)); x += s.width + gap; tall = max(tall, s.height); wide = max(wide, x - gap)
    }
    return (CGSize(width: wide, height: y + tall), out)
  }
}

/// The small gray line under a task: its deadline, project, and length.
struct Meta: View {
  var row: Row, when = true
  var body: some View {
    let s = Shade(row.color)
    Flow {
      if when, row.hasTime || !row.dayName.isEmpty { bit("calendar", [row.dayName, row.hasTime ? row.clock : ""].filter { !$0.isEmpty }.joined(separator: ", ")) }
      if !row.dueName.isEmpty { bit("flag", row.dueName).foregroundStyle(row.late ? Color.overdue : .soft) }
      if !row.group.isEmpty, row.group != row.title { HStack(spacing: 2) { Text("#").foregroundStyle(s.ink); Text(row.group) } }
      if !row.repeats.isEmpty { bit("repeat", row.repeats) }
      if row.waiting { bit("icloud.and.arrow.up", "Waiting for your Mac") }
      Pill(minutes: row.minutes)
    }
    .font(.fig(13, .medium, .footnote)).foregroundStyle(Color.soft)
  }
  private func bit(_ icon: String, _ text: String) -> some View { HStack(spacing: 4) { Image(systemName: icon).font(.system(size: 11, weight: .medium)); Text(text) } }
}
struct Pill: View {
  var minutes: Int
  var body: some View {
    Text(minutes < 60 ? "\(minutes)m" : minutes % 60 == 0 ? "\(minutes / 60)h" : "\(minutes / 60)h \(minutes % 60)m").font(.fig(12, .semibold, .caption)).monospacedDigit().foregroundStyle(Color.soft)
      .padding(.horizontal, 5).padding(.vertical, 1).background(Color.pick, in: .rect(cornerRadius: 4))
  }
}

extension URL {
  static func task(_ id: String) -> URL { var c = URLComponents(); c.scheme = "planner"; c.host = "task"; c.queryItems = [URLQueryItem(name: "id", value: id)]; return c.url! }
  static let add = URL(string: "planner://add")!, today = URL(string: "planner://today")!
}
