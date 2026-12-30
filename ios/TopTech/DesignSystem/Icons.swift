import SwiftUI

// Interface icons: SF Symbols only, one treatment per role (HIG icons.md › Best practices,
// "Maintain visual consistency across all interface icons"), all sized from a text style
// so they follow Dynamic Type and Bold Text with the text around them.

extension TTFontStyle {
    /// The SwiftUI text style and SF weight that match this Aspekta style.
    var symbolFont: Font {
        let (style, weight) = spec
        let swiftUIStyle: Font.TextStyle = switch style {
        case .largeTitle: .largeTitle
        case .title1: .title
        case .title2: .title2
        case .title3: .title3
        case .headline: .headline
        case .callout: .callout
        case .subheadline: .subheadline
        case .footnote: .footnote
        case .caption1: .caption
        case .caption2: .caption2
        default: .body
        }
        let swiftUIWeight: Font.Weight = switch weight {
        case .regular: .regular
        case .bold: .semibold
        case .extraBold: .bold
        }
        return .system(swiftUIStyle, weight: swiftUIWeight)
    }
}

extension View {
    /// An inline symbol next to `.ttFont(style)` text: same size, matching weight
    /// (HIG icons.md: "match the weights of interface icons and adjacent text").
    func symbolFont(_ style: TTFontStyle) -> some View { font(style.symbolFont) }

    /// A large standalone symbol (empty, error and wait states): `size` points at the
    /// default text size, scaled with Dynamic Type like the large title.
    func heroSymbol(_ size: CGFloat) -> some View { modifier(HeroSymbol(size: size)) }

    /// A fixed-width icon column (a list of notes) that widens with Dynamic Type.
    func scaledWidth(_ width: CGFloat, relativeTo style: Font.TextStyle) -> some View {
        modifier(ScaledWidth(width: width, style: style))
    }
}

private struct HeroSymbol: ViewModifier {
    @ScaledMetric private var size: CGFloat

    init(size: CGFloat) { _size = ScaledMetric(wrappedValue: size, relativeTo: .largeTitle) }

    func body(content: Content) -> some View { content.font(.system(size: size)) }
}

private struct ScaledWidth: ViewModifier {
    @ScaledMetric private var width: CGFloat

    init(width: CGFloat, style: Font.TextStyle) { _width = ScaledMetric(wrappedValue: width, relativeTo: style) }

    func body(content: Content) -> some View { content.frame(width: width) }
}

/// The disclosure chevron of a row that opens a screen: one size, weight and colour app-wide.
struct RowChevron: View {
    var body: some View {
        Image(systemName: "chevron.right")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Theme.mutedForeground)
            .accessibilityHidden(true)
    }
}
