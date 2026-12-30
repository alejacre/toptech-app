import AuthenticationServices
import Foundation
import Security
import UIKit

/// Calls `auth:signIn` / `auth:signOut` through the Convex HTTP API
/// (`POST <deployment>/api/action`, the same request `ConvexHttpClient` sends).
/// Auth runs outside the ConvexMobile websocket on purpose: refreshing a token
/// must not wait on the connection that is waiting for that token.
struct ConvexHTTPAuthTransport: AuthTransport {
    let deploymentURL: URL
    var session: URLSession = .shared

    func signIn(_ args: SignInArgs) async throws -> SignInResponse {
        try await call(ConvexFunction.authSignIn, args: args, jwt: nil)
    }

    func signOut(jwt: String) async throws {
        let _: JSONValue = try await call(ConvexFunction.authSignOut, args: EmptyArgs(), jwt: jwt)
    }

    private struct EmptyArgs: Encodable {}

    private struct Body<Args: Encodable>: Encodable {
        let path: String
        let format = "convex_encoded_json"
        let args: [Args]
    }

    private struct Envelope<Value: Decodable>: Decodable {
        let status: String
        let value: Value?
        let errorMessage: String?
        let errorData: JSONValue?
    }

    /// Convex's status for "the function threw" (`STATUS_CODE_UDF_FAILED`).
    private static let functionFailedStatus = 560

    private func call<Args: Encodable, Value: Decodable>(_ path: String, args: Args, jwt: String?) async throws -> Value {
        var request = URLRequest(url: deploymentURL.appendingPathComponent("api/action"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("swift-toptech", forHTTPHeaderField: "Convex-Client")
        if let jwt { request.setValue("Bearer \(jwt)", forHTTPHeaderField: "Authorization") }
        request.httpBody = try JSONEncoder().encode(Body(path: path, args: [args]))

        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) || status == Self.functionFailedStatus else {
            // A gateway or overload error, not an answer from the function: retryable.
            throw AuthTransportError(status: status)
        }
        let envelope = try JSONDecoder().decode(Envelope<Value>.self, from: data)
        if envelope.status == "success" {
            if let value = envelope.value { return value }
            // `null` results (signOut) decode through Optional.
            return try JSONDecoder().decode(Value.self, from: Data("null".utf8))
        }
        throw ConvexFunctionError(message: envelope.errorMessage ?? "Server Error", data: envelope.errorData)
    }
}

/// Keeps the session in the Keychain, readable after the first unlock so a
/// background refresh still finds it.
struct KeychainTokenStore: TokenStore {
    var service = "es.toptech.app.auth"
    var account = "convex-auth"

    func load() -> AuthTokens? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(AuthTokens.self, from: data)
    }

    func save(_ tokens: AuthTokens?) {
        SecItemDelete(baseQuery as CFDictionary)
        guard let tokens, let data = try? JSONEncoder().encode(tokens) else { return }
        var attributes = baseQuery
        attributes[kSecValueData as String] = data
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(attributes as CFDictionary, nil)
    }

    private var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }
}

/// The Keychain outlives the app: after deleting and reinstalling it, the last
/// session would sign the new install in. `UserDefaults` goes with the app, so the
/// first launch of an install (no marker yet) drops whatever session is stored.
enum FreshInstall {
    static let markerKey = "session.installMarker"

    static func dropStaleSession(_ store: TokenStore, defaults: UserDefaults = .standard) {
        guard !defaults.bool(forKey: markerKey) else { return }
        store.save(nil)
        defaults.set(true, forKey: markerKey)
    }
}

/// Session storage for tests, previews and the mock backend.
final class InMemoryTokenStore: TokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private var tokens: AuthTokens?

    init(_ tokens: AuthTokens? = nil) { self.tokens = tokens }

    func load() -> AuthTokens? { lock.withLock { tokens } }
    func save(_ tokens: AuthTokens?) { lock.withLock { self.tokens = tokens } }
}

/// The system browser sheet for Google / LinkedIn sign-in.
final class SystemWebAuthenticator: NSObject, WebAuthenticator, ASWebAuthenticationPresentationContextProviding, @unchecked Sendable {
    /// Kept alive while the sheet is open.
    private var current: ASWebAuthenticationSession?

    func authenticate(url: URL, callbackScheme: String) async throws -> URL {
        try await withCheckedThrowingContinuation { continuation in
            DispatchQueue.main.async {
                let session = ASWebAuthenticationSession(url: url, callbackURLScheme: callbackScheme) { [weak self] callback, error in
                    self?.current = nil
                    if let callback {
                        continuation.resume(returning: callback)
                    } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                        continuation.resume(throwing: AuthError.cancelled)
                    } else {
                        continuation.resume(throwing: error ?? AuthError.cancelled)
                    }
                }
                session.presentationContextProvider = self
                session.prefersEphemeralWebBrowserSession = false
                self.current = session
                if !session.start() {
                    self.current = nil
                    continuation.resume(throwing: AuthError.cancelled)
                }
            }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? ASPresentationAnchor()
        }
    }
}
