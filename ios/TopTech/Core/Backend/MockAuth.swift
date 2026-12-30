import Foundation

/// In-memory `auth:signIn` for previews, unit tests and `-UITestMockBackend`.
///
/// - Any email signs in with any password of 8+ characters, except `wrong-password`.
/// - Sign up and reset email a code (`{ tokens: null }`); the code is always `123456`.
/// - OAuth redirects to a fake page whose callback carries `code=mock-oauth`.
/// - Sign in with Apple (`apple-native`) signs in with any identity token and nonce.
final class MockAuthTransport: AuthTransport, @unchecked Sendable {
    static let code = "123456"
    static let wrongPassword = "wrong-password"

    private let lock = NSLock()
    private var calls: [SignInArgs] = []

    /// Every `auth:signIn` call so far, for tests.
    var recordedCalls: [SignInArgs] { lock.withLock { calls } }

    func signIn(_ args: SignInArgs) async throws -> SignInResponse {
        lock.withLock { calls.append(args) }
        let params = args.params ?? [:]
        if args.refreshToken != nil {
            return SignInResponse(tokens: Self.tokens(), started: nil, redirect: nil, verifier: nil)
        }
        if args.provider == ConvexAuthClient.appleNativeProvider {
            guard params["identityToken"]?.isEmpty == false, params["nonce"]?.isEmpty == false else {
                return SignInResponse(tokens: nil, started: nil, redirect: nil, verifier: nil)
            }
            return SignInResponse(tokens: Self.tokens(), started: nil, redirect: nil, verifier: nil)
        }
        if let provider = args.provider, OAuthProvider(rawValue: provider) != nil {
            if params["code"] != nil {
                return SignInResponse(tokens: Self.tokens(), started: nil, redirect: nil, verifier: nil)
            }
            return SignInResponse(tokens: nil, started: nil, redirect: "https://example.com/oauth/\(provider)", verifier: "mock-verifier")
        }
        switch params["flow"] {
        case "signIn":
            if params["password"] == Self.wrongPassword {
                throw ConvexFunctionError(message: "Uncaught ConvexError: INVALID_CREDENTIALS", data: .string("INVALID_CREDENTIALS"))
            }
            return SignInResponse(tokens: Self.tokens(), started: nil, redirect: nil, verifier: nil)
        case "signUp", "reset":
            // Like the server: the code is emailed and the answer carries no session.
            return SignInResponse(tokens: nil, started: nil, redirect: nil, verifier: nil)
        case "email-verification", "reset-verification":
            guard params["code"] == Self.code else {
                throw ConvexFunctionError(message: "Uncaught Error: Could not verify code", data: nil)
            }
            return SignInResponse(tokens: Self.tokens(), started: nil, redirect: nil, verifier: nil)
        default:
            throw ConvexFunctionError(message: "Missing `flow` param", data: nil)
        }
    }

    func signOut(jwt: String) async throws {}

    /// A JWT-shaped token that expires in one hour; `sub` is `userId|sessionId` like Convex Auth.
    static func tokens(expiresIn: TimeInterval = 3600, user: String = "mock-user") -> AuthTokens {
        let header = Data(#"{"alg":"none"}"#.utf8).base64URLEncoded
        let exp = Int(Date().addingTimeInterval(expiresIn).timeIntervalSince1970)
        let payload = Data(#"{"sub":"\#(user)|mock-session","exp":\#(exp)}"#.utf8).base64URLEncoded
        return AuthTokens(token: "\(header).\(payload).mock", refreshToken: "mock-refresh-\(UUID().uuidString)")
    }
}

/// Returns the OAuth callback without showing a browser.
struct MockWebAuthenticator: WebAuthenticator {
    func authenticate(url: URL, callbackScheme: String) async throws -> URL {
        URL(string: "\(callbackScheme)://auth?code=mock-oauth")!
    }
}

/// Answers Apple's sheet at once with a JWT-shaped token, without showing it.
struct MockAppleAuthenticator: AppleAuthenticator {
    func credential(hashedNonce: String) async throws -> AppleCredential {
        AppleCredential(identityToken: "mock-apple.\(hashedNonce).token", authorizationCode: "mock-apple-code", givenName: "Ana", familyName: "García")
    }
}

extension Data {
    var base64URLEncoded: String {
        base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
