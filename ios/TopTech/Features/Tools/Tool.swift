import SwiftUI

/// The career tools, in the web sidebar's order (src/components/shell/app-sidebar.tsx
/// `SIDEBAR_TOOLS`, grouped by the journey phases). Text comes from the web's
/// messages (`nav.links.*`, `features.*`, `tools.*`); `app.*` keys exist only in the app.
enum Tool: String, CaseIterable, Identifiable, Hashable {
    case cvRoast, resumeBuilder, selfMap, brandBoost, salary, coverLetter, mockInterview, resources

    var id: String { rawValue }

    /// The journey phase the web lists the tool under.
    var phase: Phase {
        switch self {
        case .cvRoast, .resumeBuilder, .selfMap, .brandBoost: .prepare
        case .salary, .coverLetter: .execute
        case .mockInterview, .resources: .practice
        }
    }

    var nameKey: LocalizedStringKey {
        switch self {
        case .cvRoast: "nav.links.cvRoast"
        case .resumeBuilder: "nav.links.resumeBuilder"
        case .selfMap: "nav.links.selfMap"
        case .brandBoost: "nav.links.brandBoost"
        case .salary: "nav.links.salary"
        case .coverLetter: "nav.links.coverLetter"
        case .mockInterview: "nav.links.mockInterview"
        case .resources: "nav.links.resources"
        }
    }

    /// What the tool gives you, in one line. Tools with a screen use the app's own short text.
    var subtitleKey: LocalizedStringKey {
        switch self {
        case .cvRoast: "app.tools.cvRoast.desc"
        case .resumeBuilder: "tools.resumeBuilder.subtitle"
        case .selfMap: "tools.selfMapping.subtitle"
        case .brandBoost: "features.personalBrand.subtitle"
        case .salary: "features.salary.subtitle"
        case .coverLetter: "tools.coverLetter.subtitle"
        case .mockInterview: "app.tools.mockInterview.desc"
        case .resources: "tools.resources.subtitle"
        }
    }

    var symbol: String {
        switch self {
        case .cvRoast: "flame.fill"
        case .resumeBuilder: "doc.text.fill"
        case .selfMap: "signpost.right.fill"
        case .brandBoost: "person.crop.square.badge.camera"
        case .salary: "eurosign.circle.fill"
        case .coverLetter: "envelope.fill"
        case .mockInterview: "mic.fill"
        case .resources: "folder.fill"
        }
    }

    /// The plan feature that meters this tool (feature-mapping.ts `UI_TO_BILLING_KEY`);
    /// nil for Recursos, which is not metered.
    var feature: FeatureKey? {
        switch self {
        case .cvRoast: .cvRoast
        case .resumeBuilder: .resumeBuilder
        case .selfMap: .selfMapping
        case .brandBoost: .linkedin
        case .salary: .salary
        case .coverLetter: .coverLetter
        case .mockInterview: .mockInterview
        case .resources: nil
        }
    }

    /// Tools with a native screen. The others stay off every screen until they get one
    /// (App Store: no placeholder features); the plan and journey still know them.
    var hasNativeScreen: Bool { self == .cvRoast || self == .mockInterview }

    /// What Herramientas lists.
    static var available: [Tool] { allCases.filter(\.hasNativeScreen) }
}

/// What the plan leaves of a tool, as the web's `NavRemaining` shows it.
/// App Store rule: no prices, purchase buttons or "buy on the web" anywhere.
enum ToolAccess: Equatable {
    /// Recursos and other tools that are not metered.
    case unmetered
    case unlimited
    case remaining(Int)
    /// Included in the plan, but every use is spent.
    case exhausted
    /// The plan gives this tool no uses at all (limit 0), or the account is blocked.
    case notIncluded
}

extension Entitlements {
    func access(_ feature: FeatureKey?) -> ToolAccess {
        guard let feature else { return .unmetered }
        if blocked == true { return .notIncluded }
        switch remaining(feature) {
        case .unlimited: return .unlimited
        case .count(let count) where count > 0: return .remaining(count)
        case .count:
            let limit = perFeatureLimits?[feature.rawValue] ?? featureLimit
            return limit.value <= 0 ? .notIncluded : .exhausted
        }
    }
}

/// Opens a tool's screen. Push it with `NavigationLink(value: tool)` inside a
/// stack that has `.navigationDestination(for: Tool.self) { ToolDetailView(tool: $0) }`.
struct ToolDetailView: View {
    let tool: Tool

    var body: some View {
        switch tool {
        case .cvRoast: CVRoastView()
        case .mockInterview: MockInterviewView()
        // Never linked: `JourneyDestination.isOpenable` and `Tool.available` leave them out.
        default: EmptyView()
        }
    }
}
