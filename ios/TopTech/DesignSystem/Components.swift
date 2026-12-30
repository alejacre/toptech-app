import SwiftUI

/// Flat card surface (`rounded-lg`, hairline border, no shadow).
struct CardStyle: ViewModifier {
    var padding: CGFloat = 16

    func body(content: Content) -> some View {
        content
            .padding(padding)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous).strokeBorder(Theme.border))
    }
}

extension View {
    func card(padding: CGFloat = 16) -> some View { modifier(CardStyle(padding: padding)) }

    /// The screen background every page uses.
    func screenBackground() -> some View { background(Theme.background.ignoresSafeArea()) }
}

/// Keeps a scroll view's content in a `Theme.readableWidth` column, centred, when the
/// screen is wider (iPhone in landscape), so lines and cards do not stretch edge to
/// edge. Apply to the content inside a vertical `ScrollView`, not to the scroll view:
/// it still scrolls from the screen edges.
extension View {
    func readableWidth() -> some View {
        frame(maxWidth: Theme.readableWidth).frame(maxWidth: .infinity)
    }
}

/// A progress bar that reads on the warm surfaces: 8 pt, teal fill in `accentLink`
/// (4.9:1 on `card` in light, 8.3:1 in dark; the `accent` fill was 2.0:1 in light) on a hairline-edged track.
struct MeterProgressStyle: ProgressViewStyle {
    func makeBody(configuration: Configuration) -> some View {
        let fraction = min(max(configuration.fractionCompleted ?? 0, 0), 1)
        return Capsule()
            .fill(Theme.muted)
            .overlay(Capsule().strokeBorder(Theme.border))
            .overlay(alignment: .leading) {
                GeometryReader { proxy in
                    Capsule()
                        .fill(Theme.accentLink)
                        .frame(width: fraction == 0 ? 0 : max(proxy.size.height, proxy.size.width * fraction))
                }
            }
            .frame(height: 8)
            .accessibilityElement(children: .ignore)
            .accessibilityValue(Text(fraction, format: .percent.precision(.fractionLength(0))))
    }
}

extension ProgressViewStyle where Self == MeterProgressStyle {
    static var meter: MeterProgressStyle { MeterProgressStyle() }
}

/// The one filled action of a view (web `Button` `default`): accent fill, dark text.
struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .ttFont(.bodyBold)
            .frame(maxWidth: .infinity, minHeight: Theme.controlHeight)
            .padding(.horizontal, 16)
            .foregroundStyle(Theme.accentForeground)
            .background(Theme.accent, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            .opacity(isEnabled ? (configuration.isPressed ? 0.85 : 1) : 0.5)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
}

/// Every other action (web `Button` `outline`).
struct OutlineButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .ttFont(.bodyBold)
            .frame(maxWidth: .infinity, minHeight: Theme.controlHeight)
            .padding(.horizontal, 16)
            .foregroundStyle(Theme.foreground)
            .background(configuration.isPressed ? Theme.muted : Theme.background, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous).strokeBorder(Theme.border))
            .opacity(isEnabled ? 1 : 0.5)
    }
}

/// A text action (link-like): tinted label, at least 44 pt tall and tappable across its whole frame.
struct LinkButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(.tint)
            .frame(minHeight: Theme.controlHeight)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}

extension View {
    /// Text buttons and links: 44 pt touch target (HIG), same look as a plain tinted button.
    func linkButton() -> some View { buttonStyle(LinkButtonStyle()) }

    /// A square frame for a symbol that grows with Dynamic Type like the symbol inside
    /// it (a `.title3` glyph by default), so the glyph never spills out at large sizes.
    func scaledSquare(_ side: CGFloat, relativeTo style: Font.TextStyle = .title3) -> some View {
        modifier(ScaledSquare(side: side, style: style))
    }
}

private struct ScaledSquare: ViewModifier {
    @ScaledMetric private var side: CGFloat

    init(side: CGFloat, style: Font.TextStyle) {
        _side = ScaledMetric(wrappedValue: side, relativeTo: style)
    }

    func body(content: Content) -> some View {
        content.frame(width: side, height: side)
    }
}

extension ButtonStyle where Self == PrimaryButtonStyle {
    static var primary: PrimaryButtonStyle { PrimaryButtonStyle() }
}

extension ButtonStyle where Self == OutlineButtonStyle {
    static var outline: OutlineButtonStyle { OutlineButtonStyle() }
}

/// Input field look (`bg-input`, `rounded-lg`).
struct FieldStyle: ViewModifier {
    func body(content: Content) -> some View {
        content
            .ttFont(.body)
            .padding(.horizontal, 14)
            .frame(minHeight: Theme.controlHeight)
            .background(Theme.input, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous).strokeBorder(Theme.border))
    }
}

extension View {
    func fieldStyle() -> some View { modifier(FieldStyle()) }
}

/// A menu that looks like a text field: the chosen value, and the arrows at the far edge.
/// One line, or as many as it needs at accessibility text sizes.
struct MenuField<Items: View>: View {
    let label: LocalizedStringKey
    let value: Text
    @ViewBuilder let items: Items
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Menu {
            items
        } label: {
            HStack(spacing: 8) {
                value
                    .ttFont(.body)
                    .foregroundStyle(Theme.foreground)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                    .multilineTextAlignment(.leading)
                    .padding(.vertical, typeSize.isAccessibilitySize ? 8 : 0)
                Spacer(minLength: 0)
                Image(systemName: "chevron.up.chevron.down").font(.caption.bold()).foregroundStyle(Theme.mutedForeground)
            }
            .fieldStyle()
        }
        .accessibilityLabel(Text(label))
        .accessibilityValue(value)
    }
}

/// Pill (`rounded-full`) for an exception the user must notice, never the default state. Nil tone uses the accent (teal fill, AA teal text).
struct Pill: View {
    private let text: Text
    private let tone: Color?

    init(_ key: LocalizedStringKey, tone: Color? = nil) {
        text = Text(key)
        self.tone = tone
    }

    var body: some View {
        text
            .ttFont(.captionBold)
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .foregroundStyle(tone ?? Theme.accentLink)
            .background((tone ?? Theme.accent).opacity(0.14), in: Capsule())
    }
}

/// The brand wordmark; renders the macrons through the TopTech Macrons cascade.
struct Wordmark: View {
    var size: CGFloat = 28

    var body: some View {
        Text(verbatim: "TŌPTĒCH")
            .font(Typography.font(size: size, weight: .extraBold, relativeTo: .largeTitle))
            .tracking(size * 0.04)
            .foregroundStyle(Theme.foreground)
            .accessibilityLabel(Text(verbatim: "TOPTECH"))
    }
}

/// Score ring with the web's score tones. The ring grows with Dynamic Type (capped)
/// and the figure shrinks to fit inside it; with Reduce Motion it shows the score at once.
struct ScoreCircle: View {
    let score: Double
    var size: CGFloat = 120
    @ScaledMetric(relativeTo: .largeTitle) private var scale: CGFloat = 1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown: Double = 0

    private var side: CGFloat { size * min(scale, 1.8) }

    var body: some View {
        ZStack {
            Circle().inset(by: 5).stroke(Theme.muted, lineWidth: 10)
            Circle()
                .inset(by: 5)
                .trim(from: 0, to: shown / 100)
                .stroke(Theme.scoreTone(score), style: StrokeStyle(lineWidth: 10, lineCap: .round))
                .rotationEffect(.degrees(-90))
            VStack(spacing: 0) {
                Text(verbatim: "\(Int(shown.rounded()))")
                    .font(Font(Typography.uiFont(size: side * 0.32, weight: .extraBold) as CTFont))
                    .contentTransition(.numericText(value: shown))
                Text("common.labels.outOf100").ttFont(.caption).foregroundStyle(Theme.mutedForeground)
            }
            .lineLimit(1)
            .minimumScaleFactor(0.4)
            .padding(.horizontal, 16)
        }
        .frame(width: side, height: side)
        .onAppear {
            if reduceMotion {
                shown = score
            } else {
                withAnimation(.easeOut(duration: 1.1)) { shown = score }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "\(Int(score))/100"))
    }
}

/// Inline error message (web `ErrorMessage`).
struct ErrorText: View {
    let key: String

    var body: some View {
        Label {
            Text(LocalizedStringKey(key)).ttFont(.footnote)
        } icon: {
            Image(systemName: "exclamationmark.circle.fill").symbolFont(.footnote)
        }
        .foregroundStyle(Theme.destructive)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("error.message")
    }
}

/// A neutral note for a tool the plan does not include. App Store rule: no
/// prices, no purchase or "buy on the web" links anywhere in the app.
struct NotInPlanNote: View {
    var body: some View {
        Label {
            Text("app.plan.notIncluded").ttFont(.footnote)
        } icon: {
            Image(systemName: "lock.fill").symbolFont(.footnote)
        }
        .foregroundStyle(Theme.mutedForeground)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 12)
    }
}
