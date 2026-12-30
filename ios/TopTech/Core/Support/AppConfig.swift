import Foundation
import SwiftUI

/// Endpoints and flags for this build, read from Info.plist, which takes them
/// from Config/Debug.xcconfig or Config/Release.xcconfig.
struct AppConfig: Sendable {
    let convexURL: URL
    let webBaseURL: URL
    let urlScheme: String
    let linkedInAuthEnabled: Bool
    /// Sign in with Apple (`TOPTECH_APPLE_SIGN_IN`): on only where the Convex deployment
    /// has `APPLE_SIGN_IN_ENABLED=true`, or every Apple sign-in fails.
    let appleSignInEnabled: Bool
    let environment: String

    /// The redirect Convex Auth sends the OAuth callback to (`toptech://auth`).
    var oauthRedirect: String { "\(urlScheme)://auth" }

    static let current = AppConfig(info: Bundle.main.infoDictionary ?? [:])

    init(convexURL: URL, webBaseURL: URL, urlScheme: String = "toptech", linkedInAuthEnabled: Bool = false, appleSignInEnabled: Bool = false, environment: String = "test") {
        self.convexURL = convexURL
        self.webBaseURL = webBaseURL
        self.urlScheme = urlScheme
        self.linkedInAuthEnabled = linkedInAuthEnabled
        self.appleSignInEnabled = appleSignInEnabled
        self.environment = environment
    }

    init(info: [String: Any]) {
        func url(_ key: String, debugFallback: String) -> URL {
            if let url = Self.configuredURL(key, in: info) { return url }
            #if DEBUG
            return URL(string: debugFallback)!
            #else
            // A release build must never quietly talk to the dev deployment.
            fatalError("Info.plist \(key) is missing or not a URL: set it in Config/Release.xcconfig")
            #endif
        }
        convexURL = url("TopTechConvexURL", debugFallback: "https://cool-otter-456.convex.cloud")
        webBaseURL = url("TopTechWebBaseURL", debugFallback: "http://localhost:3141")
        urlScheme = info["TopTechURLScheme"] as? String ?? "toptech"
        linkedInAuthEnabled = (info["TopTechLinkedInAuth"] as? String)?.uppercased() == "YES"
        appleSignInEnabled = (info["TopTechAppleSignIn"] as? String)?.uppercased() == "YES"
        environment = info["TopTechEnvironment"] as? String ?? "development"
    }
}

extension AppConfig {
    /// The absolute URL Info.plist holds under `key`; nil when it is missing, empty
    /// or an unexpanded `$(VARIABLE)`.
    static func configuredURL(_ key: String, in info: [String: Any]) -> URL? {
        guard let text = info[key] as? String, !text.isEmpty, !text.contains("$("),
              let url = URL(string: text), url.scheme != nil, url.host != nil else { return nil }
        return url
    }
}

extension AppConfig {
    /// The web's `/privacy`, with the locale prefix it uses for every language but Spanish.
    var privacyURL: URL {
        let language = AppLanguage.current
        let base = language == .es ? webBaseURL : webBaseURL.appendingPathComponent(language.rawValue)
        return base.appendingPathComponent("privacy")
    }
}

/// Launch arguments the UI tests and previews use.
enum LaunchOptions {
    /// In-memory backend and auth with sample data; no network.
    static let mockBackendFlag = "-UITestMockBackend"

    static var usesMockBackend: Bool {
        ProcessInfo.processInfo.arguments.contains(mockBackendFlag)
    }

    /// With the mock backend: start signed in as the sample user (skips the sign-in walk).
    static var startsSignedIn: Bool {
        usesMockBackend && ProcessInfo.processInfo.arguments.contains("-UITestSignedIn")
    }

    /// With the mock backend, `-UITestDarkMode` renders dark (simulator appearance
    /// cannot be switched from a UI test on every runner).
    static var forcedColorScheme: ColorScheme? {
        usesMockBackend && ProcessInfo.processInfo.arguments.contains("-UITestDarkMode") ? .dark : nil
    }

    #if DEBUG
    /// With the mock backend, `-UITestFailDetails` makes the saved roast and interview
    /// report queries fail, so their error state can be shown and tested. Debug only.
    static var failsDetailQueries: Bool {
        usesMockBackend && ProcessInfo.processInfo.arguments.contains("-UITestFailDetails")
    }

    /// With the mock backend, `-UITestNoApplications` opens Mock Interview without a
    /// candidatura to fill it. Debug only.
    static var hasNoApplications: Bool {
        usesMockBackend && ProcessInfo.processInfo.arguments.contains("-UITestNoApplications")
    }
    #endif

    static var isRunningUnitTests: Bool {
        ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
    }
}

/// The four languages of the web app; the server takes them as `locale`.
enum AppLanguage: String, CaseIterable, Identifiable, Sendable {
    case es, en, fr, it

    var id: String { rawValue }

    /// The language the app UI is shown in (system per-app language setting),
    /// Spanish when the device prefers none of the four.
    static var current: AppLanguage {
        Bundle.main.preferredLocalizations.lazy.compactMap { AppLanguage(rawValue: String($0.prefix(2))) }.first ?? .es
    }

    /// Endonym, as the web language picker shows it (`nav.language.*`).
    var nativeName: String {
        switch self {
        case .es: "Español"
        case .en: "English"
        case .fr: "Français"
        case .it: "Italiano"
        }
    }
}
