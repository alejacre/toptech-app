import XCTest
@testable import TopTech

final class AuthClientTests: XCTestCase {
    private func makeClient(_ transport: FakeAuthTransport, store: TokenStore = InMemoryTokenStore(), language: AppLanguage = .fr) -> ConvexAuthClient {
        ConvexAuthClient(transport: transport, store: store, oauthRedirect: "toptech://auth", language: { language })
    }

    func testPasswordSignInSendsTheWebParamsAndStoresTokens() async throws {
        let tokens = MockAuthTransport.tokens()
        let transport = FakeAuthTransport([.success(.signedIn(tokens))])
        let store = InMemoryTokenStore()
        let client = makeClient(transport, store: store)

        let outcome = try await client.signIn(email: "  Ana@Example.COM ", password: "secret-123")

        XCTAssertEqual(outcome, .signedIn)
        XCTAssertEqual(transport.calls, [SignInArgs(
            provider: "password",
            params: ["email": "ana@example.com", "password": "secret-123", "flow": "signIn", "redirectTo": "?locale=fr"]
        )])
        XCTAssertEqual(store.load(), tokens)
        let current = await client.tokens
        XCTAssertEqual(current, tokens)
    }

    func testSignUpThenEmailCode() async throws {
        let transport = FakeAuthTransport([.success(.codeSent), .success(.signedIn())])
        let client = makeClient(transport)

        let outcome = try await client.signUp(name: " Ana ", email: "ana@example.com", password: "secret-123")
        XCTAssertEqual(outcome, .needsVerification)
        try await client.verifyEmail(email: "ana@example.com", code: " 123456 ")

        XCTAssertEqual(transport.calls[0].params?["flow"], "signUp")
        XCTAssertEqual(transport.calls[0].params?["name"], "Ana")
        XCTAssertEqual(transport.calls[1].params, ["email": "ana@example.com", "code": "123456", "flow": "email-verification"])
        let tokens = await client.tokens
        XCTAssertNotNil(tokens)
    }

    func testUnverifiedSignInAsksForTheCode() async throws {
        let client = makeClient(FakeAuthTransport([.success(.codeSent)]))
        let outcome = try await client.signIn(email: "ana@example.com", password: "secret-123")
        XCTAssertEqual(outcome, .needsVerification)
    }

    func testPasswordReset() async throws {
        let transport = FakeAuthTransport([.success(.codeSent), .success(.signedIn())])
        let client = makeClient(transport, language: .it)
        try await client.requestPasswordReset(email: "ana@example.com")
        try await client.resetPassword(email: "ana@example.com", code: "654321", newPassword: "new-secret-1")

        XCTAssertEqual(transport.calls[0].params, ["email": "ana@example.com", "flow": "reset", "redirectTo": "?locale=it"])
        XCTAssertEqual(transport.calls[1].params, ["email": "ana@example.com", "code": "654321", "newPassword": "new-secret-1", "flow": "reset-verification"])
    }

    func testInvalidCredentialsFromTheRealErrorShape() async throws {
        let envelope = try JSONDecoder().decode(JSONValue.self, from: fixture("auth-error-invalid-credentials"))
        let error = ConvexFunctionError(message: envelope["errorMessage"]?.stringValue ?? "", data: envelope["errorData"])
        let client = makeClient(FakeAuthTransport([.failure(error)]))
        do {
            _ = try await client.signIn(email: "ana@example.com", password: "nope-nope")
            XCTFail("Expected an error")
        } catch {
            XCTAssertEqual(error as? AuthError, .invalidCredentials)
        }
    }

    func testErrorMapping() {
        func map(_ message: String, _ data: JSONValue? = nil) -> AuthError {
            AuthError.from(ConvexFunctionError(message: message, data: data))
        }
        XCTAssertEqual(map("Uncaught ConvexError: AUTH_EMAIL_RATE_LIMITED", .string("AUTH_EMAIL_RATE_LIMITED")), .rateLimited)
        XCTAssertEqual(map("Uncaught Error: Could not verify code"), .invalidCode)
        XCTAssertEqual(map("Uncaught Error: Account ana@example.com already exists"), .accountExists)
        XCTAssertEqual(map("x", .object(["code": .string("EMAIL_REJECTED"), "reason": .string("DISPOSABLE_PROVIDER")])), .emailRejected(reason: "DISPOSABLE_PROVIDER"))
        XCTAssertEqual(map("Uncaught ConvexError: OAUTH_EMAIL_NOT_VERIFIED"), .oauthEmailNotVerified)
        XCTAssertEqual(AuthError.from(URLError(.notConnectedToInternet)), .network)
        XCTAssertEqual(AuthError.emailRejected(reason: "DISPOSABLE_PROVIDER").messageKey, "auth.signup.error.emailDisposable")
    }

    func testRefreshesAnExpiredJWTOnce() async throws {
        let expired = MockAuthTransport.tokens(expiresIn: -10)
        let fresh = MockAuthTransport.tokens()
        let transport = FakeAuthTransport([.success(.signedIn(fresh))])
        transport.delayNanoseconds = 50_000_000
        let client = makeClient(transport, store: InMemoryTokenStore(expired))

        async let first = client.validToken()
        async let second = client.validToken()
        let (a, b) = try await (first, second)

        XCTAssertEqual(a, fresh.token)
        XCTAssertEqual(b, fresh.token)
        XCTAssertEqual(transport.calls, [SignInArgs(refreshToken: expired.refreshToken)], "a refresh token is single use: one request")
    }

    func testValidTokenDoesNotRefreshAFreshJWT() async throws {
        let tokens = MockAuthTransport.tokens()
        let transport = FakeAuthTransport()
        let client = makeClient(transport, store: InMemoryTokenStore(tokens))
        let token = try await client.validToken()
        XCTAssertEqual(token, tokens.token)
        XCTAssertTrue(transport.calls.isEmpty)
    }

    func testRefusedRefreshEndsTheSession() async throws {
        // Convex Auth answers `{ tokens: null }` to an expired, revoked or reused refresh token.
        let store = InMemoryTokenStore(MockAuthTransport.tokens(expiresIn: -10))
        let client = makeClient(FakeAuthTransport([.success(try decodeEnvelope("auth-signin-null-tokens"))]), store: store)
        let changes = Recorder()
        let changed = expectation(description: "listener")
        await client.addListener { tokens in
            changes.append(tokens)
            changed.fulfill()
        }

        let token = try await client.validToken()

        XCTAssertNil(token)
        XCTAssertNil(store.load())
        await fulfillment(of: [changed], timeout: 1)
        XCTAssertEqual(changes.values.count, 1)
        XCTAssertNil(changes.values[0])
    }

    func testFunctionErrorDuringRefreshKeepsTheSessionAndRethrows() async throws {
        let envelope = try JSONDecoder().decode(JSONValue.self, from: fixture("auth-error-bad-refresh"))
        let stored = MockAuthTransport.tokens(expiresIn: -10)
        let store = InMemoryTokenStore(stored)
        let failure = ConvexFunctionError(message: envelope["errorMessage"]?.stringValue ?? "", data: nil)
        let client = makeClient(FakeAuthTransport([.failure(failure)]), store: store)
        do {
            _ = try await client.validToken()
            XCTFail("Expected the server error")
        } catch {
            XCTAssertEqual(error as? ConvexFunctionError, failure)
        }
        XCTAssertEqual(store.load(), stored, "only tokens: null signs out")
        let current = await client.tokens
        XCTAssertEqual(current, stored)
    }

    func testGatewayErrorDuringRefreshKeepsTheSession() async throws {
        let stored = MockAuthTransport.tokens(expiresIn: -10)
        let store = InMemoryTokenStore(stored)
        let client = makeClient(FakeAuthTransport([.failure(AuthTransportError(status: 503))]), store: store)
        _ = try? await client.validToken()
        XCTAssertEqual(store.load(), stored)
    }

    func testSignOutDuringRefreshStaysSignedOut() async throws {
        let transport = FakeAuthTransport([.success(.signedIn())])
        transport.delayNanoseconds = 100_000_000
        let store = InMemoryTokenStore(MockAuthTransport.tokens(expiresIn: -10))
        let client = makeClient(transport, store: store)
        async let refreshed = client.validToken()
        try await Task.sleep(nanoseconds: 20_000_000)
        await client.signOut()
        let token = try await refreshed
        XCTAssertNil(token)
        XCTAssertNil(store.load())
    }

    func testOfflineRefreshKeepsTheSession() async throws {
        let stored = MockAuthTransport.tokens(expiresIn: -10)
        let store = InMemoryTokenStore(stored)
        let client = makeClient(FakeAuthTransport([.failure(URLError(.notConnectedToInternet))]), store: store)
        do {
            _ = try await client.validToken()
            XCTFail("Expected a network error")
        } catch {
            XCTAssertTrue(error is URLError)
        }
        XCTAssertEqual(store.load(), stored)
    }

    func testOAuthRoundTrip() async throws {
        let redirect = try decodeEnvelope("auth-signin-redirect")
        let transport = FakeAuthTransport([.success(redirect), .success(.signedIn())])
        let client = makeClient(transport)

        let (url, verifier) = try await client.beginOAuth(.google)
        XCTAssertEqual(url.host, "cool-otter-456.convex.site")
        XCTAssertEqual(verifier, "verifier-abc")
        try await client.completeOAuth(.google, callback: URL(string: "toptech://auth?code=oauth-code-1")!, verifier: verifier)

        XCTAssertEqual(transport.calls[0], SignInArgs(provider: "google", params: ["redirectTo": "toptech://auth"]))
        XCTAssertEqual(transport.calls[1], SignInArgs(provider: "google", params: ["code": "oauth-code-1"], verifier: "verifier-abc"))
        let tokens = await client.tokens
        XCTAssertNotNil(tokens)
    }

    func testOAuthCallbackWithoutCodeFails() async throws {
        let client = makeClient(FakeAuthTransport())
        do {
            try await client.completeOAuth(.linkedin, callback: URL(string: "toptech://auth?error=access_denied")!, verifier: "v")
            XCTFail("Expected an error")
        } catch {
            XCTAssertEqual(error as? AuthError, .server("access_denied"))
        }
    }

    // MARK: Sign in with Apple

    func testAppleSignInSendsTheIdentityTokenAndTheRawNonce() async throws {
        let tokens = MockAuthTransport.tokens()
        let transport = FakeAuthTransport([.success(.signedIn(tokens))])
        let store = InMemoryTokenStore()
        let client = makeClient(transport, store: store)

        try await client.signInWithApple(AppleCredential(identityToken: "apple.identity.jwt"), rawNonce: "raw-nonce")

        XCTAssertEqual(transport.calls, [SignInArgs(
            provider: "apple-native",
            params: ["identityToken": "apple.identity.jwt", "nonce": "raw-nonce"]
        )])
        XCTAssertEqual(store.load(), tokens, "same session handling as the other providers")
    }

    func testAppleSignInArgsEncodeWithoutNulls() throws {
        // Later authorizations: Apple sends no name; an empty one is left out too.
        let args = ConvexAuthClient.appleSignInArgs(
            AppleCredential(identityToken: "apple.identity.jwt", authorizationCode: nil, givenName: " ", familyName: nil),
            rawNonce: "raw-nonce"
        )
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(args)) as? [String: Any])
        XCTAssertEqual(Set(json.keys), ["provider", "params"], "no verifier or refreshToken: v.optional rejects null")
        XCTAssertEqual(json["provider"] as? String, "apple-native")
        XCTAssertEqual(json["params"] as? [String: String], ["identityToken": "apple.identity.jwt", "nonce": "raw-nonce"])
    }

    func testFirstAppleAuthorizationSendsTheNameAndCode() {
        let args = ConvexAuthClient.appleSignInArgs(
            AppleCredential(identityToken: "apple.identity.jwt", authorizationCode: "apple-code", givenName: "Ana", familyName: "García"),
            rawNonce: "raw-nonce"
        )
        XCTAssertEqual(args.params, [
            "identityToken": "apple.identity.jwt", "nonce": "raw-nonce",
            "givenName": "Ana", "familyName": "García", "authorizationCode": "apple-code",
        ])
    }

    func testRefusedAppleTokenKeepsTheUserSignedOut() async throws {
        // The provider's `authorize` returning null reaches the app as `{ tokens: null }`.
        let client = makeClient(FakeAuthTransport([.success(.codeSent)]))
        do {
            try await client.signInWithApple(AppleCredential(identityToken: "apple.identity.jwt"), rawNonce: "raw-nonce")
            XCTFail("Expected an error")
        } catch {
            XCTAssertEqual(error as? AuthError, .appleSignInFailed)
        }
        let tokens = await client.tokens
        XCTAssertNil(tokens)
    }

    func testAppleNonceHashIsLowercaseSHA256Hex() {
        // SHA-256("abc"), FIPS 180-2 test vector; the server compares this hex form.
        XCTAssertEqual(AppleNonce.sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        XCTAssertEqual(AppleNonce.sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
    }

    func testAppleRawNonceIsRandomAndURLSafe() {
        let first = AppleNonce.random()
        let second = AppleNonce.random()
        XCTAssertEqual(first.count, 32)
        XCTAssertNotEqual(first, second)
        let allowed = CharacterSet(charactersIn: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_")
        XCTAssertTrue(first.unicodeScalars.allSatisfy { allowed.contains($0) })
    }

    func testSignOutCallsTheServerAndClearsTokens() async throws {
        let tokens = MockAuthTransport.tokens()
        let store = InMemoryTokenStore(tokens)
        let transport = FakeAuthTransport()
        let client = makeClient(transport, store: store)
        await client.signOut()
        XCTAssertEqual(transport.signOutJWTs, [tokens.token])
        XCTAssertNil(store.load())
    }

    func testSessionUserIdComesFromTheSubject() {
        XCTAssertEqual(MockAuthTransport.tokens(user: "k57user").userId, "k57user", "sub is userId|sessionId")
        XCTAssertNil(AuthTokens(token: "not-a-jwt", refreshToken: "r").userId)
    }

    func testAFreshInstallDropsTheSessionTheKeychainKept() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "FreshInstallTests"))
        defaults.removePersistentDomain(forName: "FreshInstallTests")
        defer { defaults.removePersistentDomain(forName: "FreshInstallTests") }
        let store = InMemoryTokenStore(MockAuthTransport.tokens())

        FreshInstall.dropStaleSession(store, defaults: defaults)
        XCTAssertNil(store.load(), "first launch after (re)installing")

        let signedIn = MockAuthTransport.tokens()
        store.save(signedIn)
        FreshInstall.dropStaleSession(store, defaults: defaults)
        XCTAssertEqual(store.load(), signedIn, "later launches keep the session")
    }

    func testJWTExpiry() {
        let tokens = MockAuthTransport.tokens(expiresIn: 3600)
        XCTAssertFalse(tokens.expires(within: 60))
        XCTAssertTrue(MockAuthTransport.tokens(expiresIn: 30).expires(within: 60))
        XCTAssertNil(JWT.expiry(of: "not-a-jwt"))
    }

    private func decodeEnvelope(_ name: String) throws -> SignInResponse {
        struct Envelope: Decodable { let value: SignInResponse }
        return try JSONDecoder().decode(Envelope.self, from: fixture(name)).value
    }
}

/// The HTTP transport speaks the Convex HTTP API like `ConvexHttpClient`.
final class ConvexHTTPAuthTransportTests: XCTestCase {
    override func tearDown() {
        StubURLProtocol.reset()
        super.tearDown()
    }

    func testRequestShapeAndSuccess() async throws {
        let body = #"{"status":"success","value":{"tokens":{"token":"jwt","refreshToken":"rt"}},"logLines":[]}"#
        StubURLProtocol.handler = { _ in .init(status: 200, body: Data(body.utf8)) }
        let transport = ConvexHTTPAuthTransport(deploymentURL: URL(string: "https://cool-otter-456.convex.cloud")!, session: StubURLProtocol.session())

        let response = try await transport.signIn(SignInArgs(provider: "password", params: ["flow": "signIn"]))

        XCTAssertEqual(response.tokens, AuthTokens(token: "jwt", refreshToken: "rt"))
        let request = try XCTUnwrap(StubURLProtocol.requests.first)
        XCTAssertEqual(request.url?.absoluteString, "https://cool-otter-456.convex.cloud/api/action")
        XCTAssertEqual(request.httpMethod, "POST")
        let json = try XCTUnwrap(request.jsonBody)
        XCTAssertEqual(json["path"] as? String, "auth:signIn")
        XCTAssertEqual(json["format"] as? String, "convex_encoded_json")
        let args = try XCTUnwrap((json["args"] as? [[String: Any]])?.first)
        XCTAssertEqual(args["provider"] as? String, "password")
        XCTAssertNil(args["verifier"], "nil args are omitted, not null")
    }

    func testFunctionErrorWithStatus560() async throws {
        let data = try fixture("auth-error-invalid-credentials")
        StubURLProtocol.handler = { _ in .init(status: 560, body: data) }
        let transport = ConvexHTTPAuthTransport(deploymentURL: URL(string: "https://x.convex.cloud")!, session: StubURLProtocol.session())
        do {
            _ = try await transport.signIn(SignInArgs(provider: "password"))
            XCTFail("Expected an error")
        } catch let error as ConvexFunctionError {
            XCTAssertEqual(error.data, .string("INVALID_CREDENTIALS"))
            XCTAssertEqual(AuthError.from(error), .invalidCredentials)
        }
    }

    func testSignOutSendsBearer() async throws {
        StubURLProtocol.handler = { _ in .init(status: 200, body: Data(#"{"status":"success","value":null}"#.utf8)) }
        let transport = ConvexHTTPAuthTransport(deploymentURL: URL(string: "https://x.convex.cloud")!, session: StubURLProtocol.session())
        try await transport.signOut(jwt: "the-jwt")
        XCTAssertEqual(StubURLProtocol.requests.first?.value(forHTTPHeaderField: "Authorization"), "Bearer the-jwt")
        XCTAssertEqual(StubURLProtocol.requests.first?.jsonBody?["path"] as? String, "auth:signOut")
    }

    func testNullTokensDecode() throws {
        struct Envelope: Decodable { let value: SignInResponse }
        let response = try JSONDecoder().decode(Envelope.self, from: fixture("auth-signin-null-tokens")).value
        XCTAssertNil(response.tokens)
        XCTAssertNil(response.started)
    }
}

private final class Recorder: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [AuthTokens?] = []

    var values: [AuthTokens?] { lock.withLock { stored } }

    func append(_ tokens: AuthTokens?) {
        lock.withLock { stored.append(tokens) }
    }
}
