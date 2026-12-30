import Foundation
import Observation

/// The app's dependencies, built once at launch and read by views with
/// `@Environment(AppEnvironment.self)`.
@MainActor
@Observable
final class AppEnvironment {
    let config: AppConfig
    let backend: Backend
    let session: AuthSession
    let webAPI: WebAPIClient
    let isMock: Bool

    init(config: AppConfig, backend: Backend, session: AuthSession, webAPI: WebAPIClient? = nil, isMock: Bool) {
        self.config = config
        self.backend = backend
        self.session = session
        self.isMock = isMock
        self.webAPI = webAPI ?? LiveWebAPI(baseURL: config.webBaseURL, tokens: session)
    }

    /// Live Convex, or the in-memory mock under `-UITestMockBackend` and unit tests.
    static func makeForLaunch() -> AppEnvironment {
        if LaunchOptions.isRunningUnitTests {
            // Tests run beside this host app: it must not touch their files or notifications.
            return mock(signedIn: false)
        }
        if LaunchOptions.usesMockBackend {
            let environment = mock(signedIn: LaunchOptions.startsSignedIn)
            environment.session.onSignedOut = { await SignOutCleanup.run() }
            return environment
        }
        let config = AppConfig.current
        let store = KeychainTokenStore()
        FreshInstall.dropStaleSession(store)
        let client = ConvexAuthClient(
            transport: ConvexHTTPAuthTransport(deploymentURL: config.convexURL),
            store: store,
            oauthRedirect: config.oauthRedirect
        )
        let session = AuthSession(client: client, webAuthenticator: SystemWebAuthenticator(), appleAuthenticator: SystemAppleAuthenticator(), callbackScheme: config.urlScheme)
        session.onSignedOut = { await SignOutCleanup.run() }
        return AppEnvironment(config: config, backend: ConvexBackend(config: config, auth: client), session: session, isMock: false)
    }

    /// Sample data and fake auth (code `123456`); no network.
    static func mock(signedIn: Bool) -> AppEnvironment {
        let config = AppConfig(convexURL: URL(string: "https://mock.convex.cloud")!, webBaseURL: URL(string: "https://mock.toptech.es")!, appleSignInEnabled: true)
        let client = ConvexAuthClient(
            transport: MockAuthTransport(),
            store: InMemoryTokenStore(signedIn ? MockAuthTransport.tokens() : nil),
            oauthRedirect: config.oauthRedirect,
            language: { .es }
        )
        let session = AuthSession(client: client, webAuthenticator: MockWebAuthenticator(), appleAuthenticator: MockAppleAuthenticator(), callbackScheme: config.urlScheme)
        return AppEnvironment(config: config, backend: MockBackend(), session: session, webAPI: MockWebAPI(), isMock: true)
    }

    /// Restores the session; RootView calls it once.
    func start() async {
        await session.start(backend: backend)
    }
}
