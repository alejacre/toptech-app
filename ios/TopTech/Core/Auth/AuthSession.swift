import Foundation
import Observation

/// The signed-in state the UI follows (auth gate in `RootView`), on top of
/// `ConvexAuthClient`. Tells the `Backend` when to authenticate its connection.
@MainActor
@Observable
final class AuthSession: AccessTokenProvider {
    enum State: Equatable {
        case loading
        case signedOut
        case signedIn
    }

    private(set) var state: State = .loading
    /// The Convex user id of the session (`sub` of the JWT); scopes on-device data.
    private(set) var userId: String?

    /// Clears what the signed-out user left on this device (pending CV Roast, cached
    /// files, interview reminders). Runs on every sign out, before the sign-in screen.
    @ObservationIgnored var onSignedOut: @MainActor () async -> Void = {}

    let client: ConvexAuthClient
    private let webAuthenticator: WebAuthenticator
    private let appleAuthenticator: AppleAuthenticator
    private let callbackScheme: String
    private weak var backend: Backend?
    /// The user the backend connection was last given (nil: none; "" when the JWT has no `sub`).
    @ObservationIgnored private var connectedUser: String?
    /// The chain of state syncs: each waits for the previous one, so a late sign in
    /// can never land after a sign out.
    @ObservationIgnored private var lastSync: Task<Void, Never>?
    /// Counts `onSignedOut` runs, so `signOut()` can tell whether its sync cleaned up.
    @ObservationIgnored private var cleanupRuns = 0

    init(client: ConvexAuthClient, webAuthenticator: WebAuthenticator, appleAuthenticator: AppleAuthenticator, callbackScheme: String) {
        self.client = client
        self.webAuthenticator = webAuthenticator
        self.appleAuthenticator = appleAuthenticator
        self.callbackScheme = callbackScheme
    }

    /// Restores the stored session (refreshing it when expired) and starts
    /// following token changes. Call once at launch.
    func start(backend: Backend) async {
        self.backend = backend
        await client.addListener { [weak self] _ in
            Task { @MainActor in _ = self?.syncState() }
        }
        if await client.tokens != nil {
            // Offline at launch: the error keeps the stored session, ConvexMobile retries.
            _ = try? await client.validTokens()
        }
        await syncState().value
    }

    /// Queues a sync of `state` with the tokens the client holds when it runs.
    @discardableResult
    private func syncState() -> Task<Void, Never> {
        let previous = lastSync
        let next = Task { @MainActor [weak self] in
            await previous?.value
            await self?.applyCurrentTokens()
        }
        lastSync = next
        return next
    }

    /// Reads the tokens now (never a stale listener value), authenticates the
    /// connection, and only then shows the signed-in app.
    private func applyCurrentTokens() async {
        if let user = await currentUser() {
            if let connected = connectedUser, connected != user {
                // Another account without a sign out in between: drop the previous one's data.
                await cleanUp()
            }
            if connectedUser != user {
                await backend?.authenticationChanged(signedIn: true)
                connectedUser = user
            }
            // Signed out (or in as someone else) while connecting: the queued sync follows.
            guard await currentUser() == user else { return }
            let id = user.isEmpty ? nil : user
            guard state != .signedIn || userId != id else { return }
            userId = id
            state = .signedIn
            SessionEvents.post()
        } else {
            guard connectedUser != nil || state != .signedOut else { return }
            if connectedUser != nil {
                await backend?.authenticationChanged(signedIn: false)
                connectedUser = nil
            }
            userId = nil
            await cleanUp()
            state = .signedOut
            SessionEvents.post()
        }
    }

    private func cleanUp() async {
        cleanupRuns += 1
        await onSignedOut()
    }

    private func currentUser() async -> String? {
        let tokens = await client.tokens
        return tokens.map { $0.userId ?? "" }
    }

    // MARK: Flows (errors are `AuthError`)

    func signIn(email: String, password: String) async throws -> ConvexAuthClient.PasswordOutcome {
        try await client.signIn(email: email, password: password)
    }

    func signUp(name: String, email: String, password: String) async throws -> ConvexAuthClient.PasswordOutcome {
        guard password.count >= Self.minimumPasswordLength else { throw AuthError.weakPassword }
        return try await client.signUp(name: name, email: email, password: password)
    }

    func verifyEmail(email: String, code: String) async throws {
        try await client.verifyEmail(email: email, code: code)
    }

    func resendCode(name: String, email: String, password: String) async throws {
        _ = try await client.signUp(name: name, email: email, password: password)
    }

    func requestPasswordReset(email: String) async throws {
        try await client.requestPasswordReset(email: email)
    }

    func resetPassword(email: String, code: String, newPassword: String) async throws {
        guard newPassword.count >= Self.minimumPasswordLength else { throw AuthError.weakPassword }
        try await client.resetPassword(email: email, code: code, newPassword: newPassword)
    }

    func signIn(with provider: OAuthProvider) async throws {
        do {
            let (url, verifier) = try await client.beginOAuth(provider)
            let callback = try await webAuthenticator.authenticate(url: url, callbackScheme: callbackScheme)
            try await client.completeOAuth(provider, callback: callback, verifier: verifier)
        } catch {
            throw AuthError.from(error)
        }
    }

    /// Sign in with Apple: a fresh raw nonce per attempt, its hash to Apple, the
    /// raw one with the identity token to `auth:signIn` (provider `apple-native`).
    func signInWithApple() async throws {
        let rawNonce = AppleNonce.random()
        do {
            let credential = try await appleAuthenticator.credential(hashedNonce: AppleNonce.sha256Hex(rawNonce))
            try await client.signInWithApple(credential, rawNonce: rawNonce)
        } catch {
            switch AuthError.from(error) {
            // A refused token or a server failure gets the Apple message, not the password one.
            case .server, .noSession: throw AuthError.appleSignInFailed
            case let authError: throw authError
            }
        }
    }

    /// Ends the session on the server and on this device; returns once the
    /// on-device data is gone and the sign-in screen shows.
    func signOut() async {
        let runsBefore = cleanupRuns
        await client.signOut()
        await syncState().value
        // A sign in that never reached the screen (signed out right after) leaves no
        // state change to clean up after, yet it may have stored data: clean anyway.
        if cleanupRuns == runsBefore { await cleanUp() }
    }

    // MARK: AccessTokenProvider

    func accessToken(forceRefresh: Bool) async throws -> String? {
        try await client.validToken(forceRefresh: forceRefresh)
    }

    /// Same rule as the web sign-up form (`MIN_PASSWORD_LENGTH`).
    static let minimumPasswordLength = 8
}

/// Supplies the Convex Auth JWT for `Authorization: Bearer` calls.
@MainActor
protocol AccessTokenProvider: AnyObject {
    func accessToken(forceRefresh: Bool) async throws -> String?
}
