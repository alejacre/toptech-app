import SwiftUI
import UIKit

/// Aspekta (SIL OFL 1.1, Resources/Fonts/OFL-Aspekta.txt) in the three weights of
/// the identity: regular text, bold subtitles/labels, extra bold titles.
/// Aspekta has no macron vowels, so every font cascades to `TopTech Macrons`
/// (built from Aspekta's letters by app/scripts/fonts/build-macron-fallback.py)
/// and "TŌPTĒCH" never falls back to the system font. Sizes follow Dynamic Type.
enum Typography {
    enum Weight: Sendable {
        case regular, bold, extraBold

        var postScriptName: String {
            switch self {
            case .regular: "Aspekta-400"
            case .bold: "Aspekta-700"
            case .extraBold: "Aspekta-800"
            }
        }

        var macronPostScriptName: String {
            switch self {
            case .regular: "TopTechMacrons-Regular"
            case .bold: "TopTechMacrons-Bold"
            case .extraBold: "TopTechMacrons-ExtraBold"
            }
        }

        /// The next weight, for Bold Text.
        var heavier: Weight {
            switch self {
            case .regular: .bold
            case .bold, .extraBold: .extraBold
            }
        }

        var systemWeight: UIFont.Weight {
            switch self {
            case .regular: .regular
            case .bold: .bold
            case .extraBold: .heavy
            }
        }
    }

    /// Point size of each text style at the default content size.
    static func baseSize(_ style: UIFont.TextStyle) -> CGFloat {
        UIFont.preferredFont(forTextStyle: style, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large)).pointSize
    }

    /// Aspekta + macron cascade at `size`, unscaled.
    static func uiFont(size: CGFloat, weight: Weight) -> UIFont {
        guard UIFont(name: weight.postScriptName, size: size) != nil else {
            return .systemFont(ofSize: size, weight: weight.systemWeight)
        }
        let macrons = UIFontDescriptor(fontAttributes: [.name: weight.macronPostScriptName])
        let descriptor = UIFontDescriptor(fontAttributes: [.name: weight.postScriptName, .cascadeList: [macrons]])
        return UIFont(descriptor: descriptor, size: size)
    }

    /// Aspekta for a text style, scaled with Dynamic Type.
    static func uiFont(_ style: UIFont.TextStyle, _ weight: Weight = .regular) -> UIFont {
        UIFontMetrics(forTextStyle: style).scaledFont(for: uiFont(size: baseSize(style), weight: weight))
    }

    static func font(_ style: UIFont.TextStyle, _ weight: Weight = .regular) -> Font {
        Font(uiFont(style, weight) as CTFont)
    }

    /// Aspekta for a text style at an explicit Dynamic Type size, one weight up with Bold Text.
    static func font(_ style: UIFont.TextStyle, _ weight: Weight, size: DynamicTypeSize, boldText: Bool) -> Font {
        let traits = UITraitCollection(preferredContentSizeCategory: Typography.category(size))
        let base = uiFont(size: baseSize(style), weight: boldText ? weight.heavier : weight)
        return Font(UIFontMetrics(forTextStyle: style).scaledFont(for: base, compatibleWith: traits) as CTFont)
    }

    /// A fixed size (score figures), still scaled with Dynamic Type.
    static func font(size: CGFloat, weight: Weight, relativeTo style: UIFont.TextStyle = .body) -> Font {
        Font(UIFontMetrics(forTextStyle: style).scaledFont(for: uiFont(size: size, weight: weight)) as CTFont)
    }

    /// Navigation bar titles in Aspekta. Call once at launch. Only the title
    /// attributes change: the system bars (Liquid Glass on iOS 26) keep their look.
    @MainActor
    static func applyAppearance() {
        let foreground = UIColor(Theme.foreground)
        UINavigationBar.appearance().largeTitleTextAttributes = [.font: uiFont(.largeTitle, .extraBold), .foregroundColor: foreground]
        UINavigationBar.appearance().titleTextAttributes = [.font: uiFont(.headline, .bold), .foregroundColor: foreground]
        UISegmentedControl.appearance().setTitleTextAttributes([.font: uiFont(.footnote, .bold)], for: .normal)
    }
}

/// The type scale as view styles: `.ttFont(.body)` follows Dynamic Type and Bold Text
/// live, because it reads both from the environment on every change.
enum TTFontStyle {
    case largeTitle, title, title2, title3, headline, body, bodyBold, callout
    case subheadline, subheadlineBold, footnote, footnoteBold, caption, captionBold, caption2

    var spec: (UIFont.TextStyle, Typography.Weight) {
        switch self {
        case .largeTitle: (.largeTitle, .extraBold)
        case .title: (.title1, .extraBold)
        case .title2: (.title2, .extraBold)
        case .title3: (.title3, .extraBold)
        case .headline: (.headline, .bold)
        case .body: (.body, .regular)
        case .bodyBold: (.body, .bold)
        case .callout: (.callout, .regular)
        case .subheadline: (.subheadline, .regular)
        case .subheadlineBold: (.subheadline, .bold)
        case .footnote: (.footnote, .regular)
        case .footnoteBold: (.footnote, .bold)
        case .caption: (.caption1, .regular)
        case .captionBold: (.caption1, .bold)
        case .caption2: (.caption2, .bold)
        }
    }
}

struct TTFont: ViewModifier {
    let style: TTFontStyle
    var monospacedDigit = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.legibilityWeight) private var legibilityWeight

    func body(content: Content) -> some View {
        let (textStyle, weight) = style.spec
        let font = Typography.font(textStyle, weight, size: typeSize, boldText: legibilityWeight == .bold)
        content.font(monospacedDigit ? font.monospacedDigit() : font)
    }
}

extension View {
    /// `monospacedDigit`: tabular figures, for numbers that count or line up.
    func ttFont(_ style: TTFontStyle, monospacedDigit: Bool = false) -> some View {
        modifier(TTFont(style: style, monospacedDigit: monospacedDigit))
    }
}

extension Typography {
    static func category(_ size: DynamicTypeSize) -> UIContentSizeCategory {
        switch size {
        case .xSmall: .extraSmall
        case .small: .small
        case .medium: .medium
        case .large: .large
        case .xLarge: .extraLarge
        case .xxLarge: .extraExtraLarge
        case .xxxLarge: .extraExtraExtraLarge
        case .accessibility1: .accessibilityMedium
        case .accessibility2: .accessibilityLarge
        case .accessibility3: .accessibilityExtraLarge
        case .accessibility4: .accessibilityExtraExtraLarge
        case .accessibility5: .accessibilityExtraExtraExtraLarge
        @unknown default: .large
        }
    }
}
