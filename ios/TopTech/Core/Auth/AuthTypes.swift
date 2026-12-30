import Foundation

/// The session Convex Auth issues: a short-lived JWT (`token`, about 1 h) and a
/// refresh token that `auth:signIn({ refreshToken })` exchanges for a new pair.
struct AuthTokens: Codable, Equatable, Sendable {
    let token: String
    let refreshToken: String

    /// `exp` of the JWT, nil when it cannot be read.
    var expiresAt: Date? { JWT.expiry(of: token) }

    /// The Convex user the session belongs to: Convex Auth's `sub` is `userId|sessionId`.
    var userId: String? {
        JWT.subject(of: token).flatMap { $0.split(separator: "|").first.map(String.init) }
    }

    func expires(within interval: TimeInterval, now: Date = Date()) -> Bool {
        guard let expiresAt else { return true }
        return expiresAt.timeIntervalSince(now) < interval
    }
}

/// Args of the `auth:signIn` action (@convex-dev/auth 0.0.95,
/// src/server/implementation/index.ts). Nil fields are omitted.
struct SignInArgs: Encodable, Equatable, Sendable {
    var provider: String?
    var params: [String: String]?
    var verifier: String?
    var refreshToken: String?
}

/// What `auth:signIn` returns: tokens (signed in; `null` when the step yields no
/// session), `started` (a code was emailed), or `redirect` + `verifier` (OAuth).
struct SignInResponse: Decodable, Equatable, Sendable {
    let tokens: AuthTokens?
    let started: Bool?
    let redirect: String?
    let verifier: String?
}

/// Talks to the `auth:signIn` / `auth:signOut` actions.
protocol AuthTransport: Sendable {
    func signIn(_ args: SignInArgs) async throws -> SignInResponse
    func signOut(jwt: String) async throws
}

/// Where the session survives app restarts.
protocol TokenStore: Sendable {
    func load() -> AuthTokens?
    func save(_ tokens: AuthTokens?)
}

/// Presents the provider's sign-in page and returns the callback URL
/// (`toptech://auth?code=...`). Live: `ASWebAuthenticationSession`.
protocol WebAuthenticator: Sendable {
    func authenticate(url: URL, callbackScheme: String) async throws -> URL
}

/// OAuth providers configured in app/convex/auth.ts.
enum OAuthProvider: String, CaseIterable, Sendable {
    case google
    case linkedin
}

/// Auth failures the UI shows, mapped like the web (src/lib/auth/error-utils.ts).
enum AuthError: Error, Equatable, LocalizedError {
    case invalidCredentials
    case invalidCode
    case accountExists
    /// The address already has an account with another sign-in method.
    case emailAlreadyInUse
    case emailRejected(reason: String)
    case rateLimited
    case weakPassword
    case oauthEmailNotVerified
    case providerDisabled
    /// Apple's sheet failed, or the server refused the Apple identity token.
    case appleSignInFailed
    case cancelled
    case network
    case noSession
    case server(String)

    /// Key in Localizable.xcstrings for the message.
    var messageKey: String {
        switch self {
        case .invalidCredentials: "auth.login.error.invalidCredentials"
        case .invalidCode: "auth.verifyEmail.error.invalidCode"
        case .accountExists: "auth.signup.error.emailInUse"
        case .emailAlreadyInUse: "auth.login.error.emailAlreadyInUse"
        case .emailRejected(let reason):
            switch reason {
            case "DISPOSABLE_PROVIDER": "auth.signup.error.emailDisposable"
            case "TEST_ALIAS", "GIBBERISH_LOCAL": "auth.signup.error.emailTestAlias"
            default: "auth.signup.error.emailInvalidFormat"
            }
        case .rateLimited: "errors.api.rateLimit"
        case .weakPassword: "auth.signup.error.weakPassword"
        case .oauthEmailNotVerified: "app.auth.error.oauthEmailNotVerified"
        case .providerDisabled: "app.auth.error.providerDisabled"
        case .appleSignInFailed: "app.auth.error.appleFailed"
        case .cancelled: "app.auth.error.cancelled"
        case .network: "app.auth.error.network"
        case .noSession, .server: "auth.login.error.generic"
        }
    }

    var errorDescription: String? {
        String(localized: String.LocalizationValue(messageKey))
    }

    /// Classifies a failed `auth:signIn` the way the web's error-utils does:
    /// on the lower-cased message and the `ConvexError` data.
    static func from(_ error: Error) -> AuthError {
        if let error = error as? AuthError { return error }
        if error is URLError || error is AuthTransportError { return .network }
        guard let failure = error as? ConvexFunctionError else { return .server(String(describing: error)) }
        let text = ([failure.message] + [failure.data?.stringValue, failure.data?["code"]?.stringValue, failure.data?["reason"]?.stringValue].compactMap { $0 })
            .joined(separator: " ")
            .lowercased()
        if text.contains("auth_email_rate_limited") { return .rateLimited }
        if text.contains("email_rejected") {
            let reason = failure.data?["reason"]?.stringValue ?? "INVALID_FORMAT"
            return .emailRejected(reason: reason)
        }
        if text.contains("email_already_in_use") { return .emailAlreadyInUse }
        if text.contains("already exists") || text.contains("already registered") { return .accountExists }
        if ["invalid_credentials", "invalid password", "invalid credentials", "invalidsecret", "invalidaccountid", "toomanyfailedattempts"]
            .contains(where: { text.contains($0) }) {
            return .invalidCredentials
        }
        if text.contains("could not verify") || text.contains("invalid code") || text.contains("expired") { return .invalidCode }
        if text.contains("oauth_email_not_verified") { return .oauthEmailNotVerified }
        if text.contains("linkedin_auth_disabled") { return .providerDisabled }
        return .server(failure.message)
    }
}

/// The Convex HTTP API answered with a status that is not a function result (502, 503, 429…).
struct AuthTransportError: Error, Equatable {
    let status: Int
}

/// An error a Convex function returned over the HTTP API (`status: "error"`).
struct ConvexFunctionError: Error, Equatable {
    let message: String
    let data: JSONValue?
}

enum JWT {
    /// The `exp` claim of a JWT (seconds since 1970), without verifying it.
    static func expiry(of token: String) -> Date? {
        guard let exp = payload(of: token)?["exp"] as? Double else { return nil }
        return Date(timeIntervalSince1970: exp)
    }

    /// The `sub` claim, without verifying the token.
    static func subject(of token: String) -> String? {
        payload(of: token)?["sub"] as? String
    }

    private static func payload(of token: String) -> [String: Any]? {
        let parts = token.split(separator: ".")
        guard parts.count >= 2 else { return nil }
        var base64 = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        base64 += String(repeating: "=", count: (4 - base64.count % 4) % 4)
        guard let data = Data(base64Encoded: base64) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }
}
