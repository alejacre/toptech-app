import SwiftUI
import UIKit

/// Brand tokens, mirrored from the web (src/app/globals.css `:root` and
/// `.dark`). HSL triples are copied as written there,
/// so a token change on the web is a one-line change here.
///
/// Rules: flat surfaces (no gradients, no shadows), radius 8 (`rounded-lg`),
/// accent fills carry dark text (`accentForeground`), teal text uses `accentLink`,
/// status colours only for status.
enum Theme {
    // Surfaces and text
    static let background = Color.dynamic(light: (40, 30, 98), dark: (225, 6, 13)) // #FBFAF8
    static let foreground = Color.dynamic(light: (220, 7, 18), dark: (40, 30, 96)) // #2B2D31
    static let card = Color.dynamic(light: (36, 26, 95), dark: (225, 6, 16))
    static let cardForeground = foreground
    static let primary = Color.dynamic(light: (220, 7, 18), dark: (40, 30, 96))
    static let primaryForeground = Color.dynamic(light: (40, 30, 98), dark: (225, 6, 13))
    static let secondary = Color.dynamic(light: (36, 22, 93), dark: (225, 5, 20))
    static let secondaryForeground = Color.dynamic(light: (220, 6, 26), dark: (40, 12, 88))
    static let muted = Color.dynamic(light: (36, 18, 91), dark: (225, 5, 22))
    static let mutedForeground = Color.dynamic(light: (220, 5, 38), dark: (40, 6, 68), highContrast: (light: (220, 8, 24), dark: (40, 10, 84)))
    static let input = Color.dynamic(light: (35, 15, 92), dark: (225, 5, 20))
    /// The web's `--color-border` is the foreground at 12 % opacity; 30 % with Increase Contrast.
    static let border = Color(UIColor { traits in
        let (h, s, l) = traits.userInterfaceStyle == .dark ? (40.0, 30.0, 96.0) : (220.0, 7.0, 18.0)
        return UIColor.hsl(h, s, l).withAlphaComponent(traits.accessibilityContrast == .high ? 0.3 : 0.12)
    })
    static let ring = Color.dynamic(light: (220, 7, 18), dark: (181, 42, 55))

    // Brand accent: fills only. Text on it is `accentForeground` (dark grey, never white).
    static let accent = Color(red: 0x5A / 255, green: 0xBB / 255, blue: 0xBD / 255) // #5ABBBD
    static let accentForeground = Color.dynamic(light: (220, 7, 18), dark: (220, 7, 18))
    /// Teal for text and links (plain accent text fails AA).
    static let accentLink = Color.dynamic(light: (181, 55, 30), dark: (181, 55, 62), highContrast: (light: (181, 65, 21), dark: (181, 55, 76)))

    // Status tones
    static let success = Color.dynamic(light: (152, 60, 27), dark: (152, 45, 55))
    static let warning = Color.dynamic(light: (28, 90, 32), dark: (38, 85, 58))
    static let destructive = Color.dynamic(light: (0, 65, 44), dark: (0, 75, 68))
    static let statusForeground = Color.dynamic(light: (0, 0, 100), dark: (225, 6, 13))

    // Shape (`--radius: 0.5rem`)
    static let radius: CGFloat = 8 // rounded-lg: cards, inputs, buttons
    static let radiusSmall: CGFloat = 6 // rounded-md: inner elements
    static let controlHeight: CGFloat = 44 // touch target
    /// Widest text column on a wide screen (iPhone in landscape).
    static let readableWidth: CGFloat = 680

    /// The web's `getScoreTone`: 70+ success, 50–69 warning, below 50 danger.
    static func scoreTone(_ score: Double) -> Color {
        switch score {
        case 70...: success
        case 50..<70: warning
        default: destructive
        }
    }
}

typealias HSL = (Double, Double, Double)

extension Color {
    /// A light/dark pair given as CSS HSL (`h s% l%`), with an optional pair for Increase Contrast.
    static func dynamic(light: HSL, dark: HSL, highContrast: (light: HSL, dark: HSL)? = nil) -> Color {
        Color(UIColor.dynamic(light: light, dark: dark, highContrast: highContrast))
    }
}

extension UIColor {
    static func dynamic(light: HSL, dark: HSL, highContrast: (light: HSL, dark: HSL)? = nil) -> UIColor {
        UIColor { traits in
            let isDark = traits.userInterfaceStyle == .dark
            var (h, s, l) = isDark ? dark : light
            if traits.accessibilityContrast == .high, let highContrast {
                (h, s, l) = isDark ? highContrast.dark : highContrast.light
            }
            return UIColor.hsl(h, s, l)
        }
    }

    static func hsl(_ h: Double, _ s: Double, _ l: Double) -> UIColor {
        let s = s / 100, l = l / 100
        let c = (1 - abs(2 * l - 1)) * s
        let x = c * (1 - abs((h / 60).truncatingRemainder(dividingBy: 2) - 1))
        let m = l - c / 2
        let (r, g, b): (Double, Double, Double) = switch h {
        case 0..<60: (c, x, 0)
        case 60..<120: (x, c, 0)
        case 120..<180: (0, c, x)
        case 180..<240: (0, x, c)
        case 240..<300: (x, 0, c)
        default: (c, 0, x)
        }
        return UIColor(red: r + m, green: g + m, blue: b + m, alpha: 1)
    }
}
