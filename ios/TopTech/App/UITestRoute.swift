#if DEBUG
import SwiftUI
import UIKit

/// Mock-only launch seams for screenshot walks driven by launch arguments alone:
/// `-UITestRoute <name>` opens one screen directly, `-UITestScrollToEnd` starts the
/// long screens at their bottom, `-UITestBoldText` / `-UITestIncreaseContrast`
/// override the window traits the way the system settings do.
enum UITestRoute: String {
    case resetPassword, codeEntry
    case tools, applications, applicationForm, profile
    case cvRoastResult, cvRoastError
    case mockInterview, mockInterviewReport, voiceCall

    static var current: UITestRoute? {
        guard LaunchOptions.usesMockBackend else { return nil }
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: "-UITestRoute"), index + 1 < arguments.count else { return nil }
        return UITestRoute(rawValue: arguments[index + 1])
    }

    static func flag(_ name: String) -> Bool {
        LaunchOptions.usesMockBackend && ProcessInfo.processInfo.arguments.contains(name)
    }

    static var scrollsToEnd: Bool { flag("-UITestScrollToEnd") }

    var tab: MainTabView.Tab {
        switch self {
        case .resetPassword, .codeEntry: .home
        case .applications, .applicationForm: .applications
        case .profile: .profile
        default: .tools
        }
    }

    /// What the Tools stack opens with.
    var toolsPath: NavigationPath {
        var path = NavigationPath()
        switch self {
        case .cvRoastResult, .cvRoastError: path.append(Tool.cvRoast)
        case .mockInterview, .voiceCall: path.append(Tool.mockInterview)
        case .mockInterviewReport:
            path.append(Tool.mockInterview)
            path.append(MockData.voiceInterviewId)
        default: break
        }
        return path
    }

    var authPath: [AuthFlowView.Route] {
        switch self {
        case .resetPassword: [.reset(email: "ana@example.com")]
        case .codeEntry: [.verify(.init(name: "Ana", email: "ana@example.com", password: "sample-password"))]
        default: []
        }
    }

    static let sampleCall = VoiceCallConfig(
        company: .general, companyName: "Cabify", role: "Senior Frontend Engineer", seniority: .senior,
        interviewType: .mixed, durationMinutes: 10, language: .es, jobApplicationId: nil, cv: nil, liveFeedback: true
    )

    @MainActor
    static func applyTraitOverrides() {
        let bold = flag("-UITestBoldText")
        let contrast = flag("-UITestIncreaseContrast")
        guard bold || contrast else { return }
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            for window in scene.windows {
                if bold { window.traitOverrides.legibilityWeight = .bold }
                if contrast { window.traitOverrides.accessibilityContrast = .high }
            }
        }
    }
}

extension View {
    /// `-UITestScrollToEnd`: the scroll view starts at its bottom.
    @ViewBuilder
    func uiTestScrollAnchor() -> some View {
        if UITestRoute.scrollsToEnd { defaultScrollAnchor(.bottom) } else { self }
    }
}
#endif
