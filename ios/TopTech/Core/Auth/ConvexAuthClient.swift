import ConvexMobile
import Foundation

/// The Convex Auth (@convex-dev/auth 0.0.95) client protocol, ported from its
/// React client (src/react/client.tsx) to Swift:
///
/// - every step is the `auth:signIn` action; a response with `tokens` signs in,
///   `started` means a code was emailed, `redirect` + `verifier` starts OAuth;
/// - refresh = `auth:signIn({ refreshToken })`, which rotates both tokens;
/// - sign out = `auth:signOut` with the JWT, then drop the tokens locally.
///
/// Password flows use provider `password` (app/convex/auth.ts) and carry
/// `redirectTo: "?locale=xx"` so the emails match the app language.
actor ConvexAuthClient {
    private let transport: AuthTransport
    private let store: TokenStore
    private let oauthRedirect: String
    private let language: @Sendable () -> AppLanguage

    private(set) var tokens: AuthTokens?
    private var refreshTask: Task<AuthTokens?, Error>?
    /// Bumped on every sign in / sign out, so a refresh that finishes after one is dropped.
    private var generation = 0
    private var tokensSetAt = Date.distantPast
    private var listeners: [UUID: @Sendable (AuthTokens?) -> Void] = [:]
    private var bridgeListener: UUID?

    /// Refresh when the JWT has less than this left.
    static let refreshMargin: TimeInterval = 60
    static let passwordProvider = "password"
    /// Native Sign in with Apple (app/convex/lib/appleNative.ts).
    static let appleNativeProvider = "apple-native"

    init(
        transport: AuthTransport,
        store: TokenStore,
        oauthRedirect: String,
        language: @escaping @Sendable () -> AppLanguage = { AppLanguage.current }
    ) {
        self.transport = transport
        self.store = store
        self.oauthRedirect = oauthRedirect
        self.language = language
        tokens = store.load()
    }

    // MARK: Observing

    /// Calls `listener` with the new tokens after every sign in, refresh and sign out.
    @discardableResult
    func addListener(_ listener: @escaping @Sendable (AuthTokens?) -> Void) -> UUID {
        let id = UUID()
        listeners[id] = listener
        return id
    }

    func removeListener(_ id: UUID) {
        listeners[id] = nil
    }

    /// The single listener that feeds token changes to ConvexMobile.
    func replaceBridgeListener(_ listener: @escaping @Sendable (AuthTokens?) -> Void) {
        if let bridgeListener { listeners[bridgeListener] = nil }
        bridgeListener = addListener(listener)
    }

    // MARK: Password

    enum PasswordOutcome: Equatable, Sendable {
        case signedIn
        /// A 6-digit code went to the inbox; finish with `verifyEmail`.
        case needsVerification
    }

    /// Signs in with email and password. An account whose email is not verified
    /// yet gets a new code instead (`needsVerification`).
    func signIn(email: String, password: String) async throws -> PasswordOutcome {
        let response = try await passwordStep(flow: "signIn", ["email": normalized(email), "password": password], localized: true)
        return try outcome(of: response)
    }

    /// Creates the account and emails the verification code.
    func signUp(name: String, email: String, password: String) async throws -> PasswordOutcome {
        var params = ["email": normalized(email), "password": password]
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedName.isEmpty { params["name"] = trimmedName }
        let response = try await passwordStep(flow: "signUp", params, localized: true)
        return try outcome(of: response)
    }

    /// Completes sign up (or an unverified sign in) with the emailed code.
    func verifyEmail(email: String, code: String) async throws {
        let response = try await passwordStep(
            flow: "email-verification",
            ["email": normalized(email), "code": code.trimmingCharacters(in: .whitespacesAndNewlines)],
            localized: false
        )
        guard let tokens = response.tokens else { throw AuthError.invalidCode }
        setSession(tokens)
    }

    /// Emails a password reset code.
    func requestPasswordReset(email: String) async throws {
        _ = try await passwordStep(flow: "reset", ["email": normalized(email)], localized: true)
    }

    /// Sets the new password with the emailed code; Convex Auth signs the user in.
    func resetPassword(email: String, code: String, newPassword: String) async throws {
        let response = try await passwordStep(
            flow: "reset-verification",
            ["email": normalized(email), "code": code.trimmingCharacters(in: .whitespacesAndNewlines), "newPassword": newPassword],
            localized: false
        )
        guard let tokens = response.tokens else { throw AuthError.invalidCode }
        setSession(tokens)
    }

    // MARK: OAuth

    /// Step 1: the provider URL to open and the verifier that must come back in step 2.
    func beginOAuth(_ provider: OAuthProvider) async throws -> (url: URL, verifier: String) {
        let response = try await call(SignInArgs(provider: provider.rawValue, params: ["redirectTo": oauthRedirect]))
        guard let redirect = response.redirect, let url = URL(string: redirect), let verifier = response.verifier else {
            throw AuthError.noSession
        }
        return (url, verifier)
    }

    /// Step 2: the callback (`toptech://auth?code=...`) carries the code Convex
    /// Auth exchanges, with the verifier from step 1, for a session.
    func completeOAuth(_ provider: OAuthProvider, callback: URL, verifier: String) async throws {
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        guard let code = items.first(where: { $0.name == "code" })?.value, !code.isEmpty else {
            throw AuthError.server(items.first(where: { $0.name == "error" })?.value ?? "Missing code")
        }
        let response = try await call(SignInArgs(provider: provider.rawValue, params: ["code": code], verifier: verifier))
        guard let tokens = response.tokens else { throw AuthError.noSession }
        setSession(tokens)
    }

    // MARK: Sign in with Apple

    /// Exchanges Apple's identity token, with the raw nonce whose SHA-256 hex the
    /// Apple request carried, for a session. The server answers `{ tokens: null }`
    /// when it refuses the token (Apple sign-in off, bad token, no verified email).
    func signInWithApple(_ credential: AppleCredential, rawNonce: String) async throws {
        let response = try await call(Self.appleSignInArgs(credential, rawNonce: rawNonce))
        guard let tokens = response.tokens else { throw AuthError.appleSignInFailed }
        setSession(tokens)
    }

    /// `{ identityToken, nonce }`, plus `givenName`, `familyName` and `authorizationCode`
    /// when Apple sent them (the name only on the first authorization); empty ones are left out.
    static func appleSignInArgs(_ credential: AppleCredential, rawNonce: String) -> SignInArgs {
        var params = ["identityToken": credential.identityToken, "nonce": rawNonce]
        let optional = [
            "givenName": credential.givenName?.trimmingCharacters(in: .whitespacesAndNewlines),
            "familyName": credential.familyName?.trimmingCharacters(in: .whitespacesAndNewlines),
            "authorizationCode": credential.authorizationCode,
        ]
        for (key, value) in optional {
            if let value, !value.isEmpty { params[key] = value }
        }
        return SignInArgs(provider: appleNativeProvider, params: params)
    }

    // MARK: Session

    /// A JWT valid for at least `refreshMargin`, refreshing it first when needed.
    /// Nil when signed out. Use it as `Authorization: Bearer <jwt>` for the web API.
    func validToken(forceRefresh: Bool = false) async throws -> String? {
        try await validTokens(forceRefresh: forceRefresh)?.token
    }

    func validTokens(forceRefresh: Bool = false) async throws -> AuthTokens? {
        guard let current = tokens else { return nil }
        if !forceRefresh && !current.expires(within: Self.refreshMargin) { return current }
        return try await refresh()
    }

    /// Rotates the session. Concurrent callers share one request: a refresh
    /// token is single use, so two parallel refreshes would end the session.
    /// For ConvexMobile's forced refresh: a new pair unless the current one was
    /// issued in the last 30 s (then the server rejected it for another reason).
    func tokensForReconnect() async throws -> AuthTokens? {
        guard tokens != nil else { return nil }
        if Date().timeIntervalSince(tokensSetAt) < 30 { return tokens }
        return try await refresh()
    }

    func refresh() async throws -> AuthTokens? {
        if let refreshTask { return try await refreshTask.value }
        guard let refreshToken = tokens?.refreshToken else { return nil }
        let startedIn = generation
        // Only `{ tokens: null }` ends the session: that is how Convex Auth refuses an
        // expired, revoked or reused refresh token. Any error (network, gateway, a
        // function failure) is rethrown and the stored session stays for the next try.
        let task = Task<AuthTokens?, Error> { [transport] in
            try await transport.signIn(SignInArgs(refreshToken: refreshToken)).tokens
        }
        refreshTask = task
        defer { refreshTask = nil }
        let refreshed = try await task.value
        // Signed out (or in again) while the refresh ran: keep that newer state.
        guard generation == startedIn else { return tokens }
        setTokens(refreshed)
        return refreshed
    }

    func signOut() async {
        if let jwt = tokens?.token {
            // Errors here usually mean the session was already gone, which is fine.
            try? await transport.signOut(jwt: jwt)
        }
        setSession(nil)
    }

    // MARK: Plumbing

    private func passwordStep(flow: String, _ params: [String: String], localized: Bool) async throws -> SignInResponse {
        var params = params
        params["flow"] = flow
        if localized { params["redirectTo"] = "?locale=\(language().rawValue)" }
        return try await call(SignInArgs(provider: Self.passwordProvider, params: params))
    }

    /// A password step that emailed a code answers `{ tokens: null }` (the
    /// provider's `signInViaProvider` yields no session); bad credentials throw.
    private func outcome(of response: SignInResponse) throws -> PasswordOutcome {
        if let tokens = response.tokens {
            setSession(tokens)
            return .signedIn
        }
        guard response.redirect == nil else { throw AuthError.noSession }
        return .needsVerification
    }

    /// One `auth:signIn` call, retried twice on network errors like the React client.
    private func call(_ args: SignInArgs) async throws -> SignInResponse {
        let backoff: [UInt64] = [500, 2000]
        var attempt = 0
        while true {
            do {
                return try await transport.signIn(args)
            } catch is URLError where attempt < backoff.count {
                try await Task.sleep(nanoseconds: backoff[attempt] * 1_000_000)
                attempt += 1
            } catch {
                throw AuthError.from(error)
            }
        }
    }

    /// A new session (sign in) or none (sign out): invalidates refreshes in flight.
    private func setSession(_ new: AuthTokens?) {
        generation += 1
        setTokens(new)
    }

    private func setTokens(_ new: AuthTokens?) {
        tokens = new
        tokensSetAt = Date()
        store.save(new)
        for listener in listeners.values { listener(new) }
    }

    private func normalized(_ email: String) -> String {
        email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }
}

/// Plugs `ConvexAuthClient` into ConvexMobile's `AuthProvider`, so the
/// websocket client sends the JWT and asks for a fresh one when it expires.
final class ConvexAuthBridge: AuthProvider {
    private let auth: ConvexAuthClient

    init(auth: ConvexAuthClient) {
        self.auth = auth
    }

    func login(onIdToken: @Sendable @escaping (String?) -> Void) async throws -> AuthTokens {
        try await session(onIdToken: onIdToken, refreshIfNeeded: false)
    }

    func loginFromCache(onIdToken: @Sendable @escaping (String?) -> Void) async throws -> AuthTokens {
        try await session(onIdToken: onIdToken, refreshIfNeeded: true)
    }

    func logout() async throws {}

    func extractIdToken(from authResult: AuthTokens) -> String {
        authResult.token
    }

    private func session(onIdToken: @Sendable @escaping (String?) -> Void, refreshIfNeeded: Bool) async throws -> AuthTokens {
        let current: AuthTokens?
        if refreshIfNeeded {
            current = try await auth.tokensForReconnect()
        } else {
            current = await auth.tokens
        }
        guard let tokens = current else { throw BackendError.notAuthenticated }
        // Later refreshes (e.g. by the web API client) reach the websocket too.
        await auth.replaceBridgeListener { onIdToken($0?.token) }
        return tokens
    }
}
