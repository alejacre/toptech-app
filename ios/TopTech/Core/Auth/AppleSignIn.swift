import AuthenticationServices
import CryptoKit
import Foundation
import Security
import UIKit

/// The nonce of native Sign in with Apple (app/convex/lib/appleNative.ts): Apple
/// gets the SHA-256 hex of a random raw nonce and puts it in the identity token's
/// `nonce` claim; `auth:signIn` gets the raw one and checks the hash.
enum AppleNonce {
    private static let charset = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_")

    /// A random string from the system's secure generator (32 characters by default).
    static func random(length: Int = 32) -> String {
        var bytes = [UInt8](repeating: 0, count: length)
        if SecRandomCopyBytes(kSecRandomDefault, length, &bytes) != errSecSuccess {
            // Never seen in practice; still random, just not from the Security framework.
            bytes = (0..<length).map { _ in UInt8.random(in: 0...255) }
        }
        // 256 is a multiple of the 64-character set, so every character is equally likely.
        return String(bytes.map { charset[Int($0) % charset.count] })
    }

    /// Lower-case hex SHA-256 of the UTF-8 bytes, like the server's `sha256Hex`.
    static func sha256Hex(_ value: String) -> String {
        SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

/// What Apple's sheet returns: the identity token (a JWT), the one-time
/// authorization code, and the name, which Apple shares on the first authorization only.
struct AppleCredential: Equatable, Sendable {
    var identityToken: String
    var authorizationCode: String?
    var givenName: String?
    var familyName: String?
}

/// Shows Apple's sign-in sheet for a request carrying `hashedNonce`.
/// Throws `AuthError.cancelled` when the person closes it.
protocol AppleAuthenticator: Sendable {
    func credential(hashedNonce: String) async throws -> AppleCredential
}

/// The system Sign in with Apple sheet (`ASAuthorizationController`).
final class SystemAppleAuthenticator: NSObject, AppleAuthenticator, ASAuthorizationControllerDelegate,
    ASAuthorizationControllerPresentationContextProviding, @unchecked Sendable {
    /// Kept alive while the sheet is open; touched on the main queue only.
    private var controller: ASAuthorizationController?
    private var continuation: CheckedContinuation<AppleCredential, Error>?

    func credential(hashedNonce: String) async throws -> AppleCredential {
        try await withCheckedThrowingContinuation { continuation in
            DispatchQueue.main.async {
                // A second tap while the sheet is up: the first request gives way.
                self.finish(.failure(AuthError.cancelled))
                let request = ASAuthorizationAppleIDProvider().createRequest()
                request.requestedScopes = [.fullName, .email]
                request.nonce = hashedNonce
                let controller = ASAuthorizationController(authorizationRequests: [request])
                controller.delegate = self
                controller.presentationContextProvider = self
                self.controller = controller
                self.continuation = continuation
                controller.performRequests()
            }
        }
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        // A late answer from a request a second tap replaced: the newer one owns the continuation.
        guard controller === self.controller else { return }
        let credential = authorization.credential as? ASAuthorizationAppleIDCredential
        if let credential, let data = credential.identityToken, let token = String(data: data, encoding: .utf8), !token.isEmpty {
            finish(.success(AppleCredential(
                identityToken: token,
                authorizationCode: credential.authorizationCode.flatMap { String(data: $0, encoding: .utf8) },
                givenName: credential.fullName?.givenName,
                familyName: credential.fullName?.familyName
            )))
        } else {
            finish(.failure(AuthError.appleSignInFailed))
        }
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        guard controller === self.controller else { return }
        let code = (error as? ASAuthorizationError)?.code
        finish(.failure(code == .canceled ? AuthError.cancelled : AuthError.appleSignInFailed))
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? ASPresentationAnchor()
        }
    }

    private func finish(_ result: Result<AppleCredential, Error>) {
        controller = nil
        guard let continuation else { return }
        self.continuation = nil
        continuation.resume(with: result)
    }
}
