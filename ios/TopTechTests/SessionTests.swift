import ConvexMobile
import XCTest
@testable import TopTech

/// `AuthSession` state changes in order, after the connection is authenticated,
/// with the on-device cleanup on every sign out.
@MainActor
final class AuthSessionTests: XCTestCase {
    private var cleanups = 0

    private func makeSession(
        _ transport: FakeAuthTransport,
        stored: AuthTokens? = nil,
        apple: AppleAuthenticator = MockAppleAuthenticator()
    ) -> (AuthSession, MockBackend) {
        let client = ConvexAuthClient(transport: transport, store: InMemoryTokenStore(stored), oauthRedirect: "toptech://auth", language: { .es })
        let session = AuthSession(client: client, webAuthenticator: MockWebAuthenticator(), appleAuthenticator: apple, callbackScheme: "toptech")
        session.onSignedOut = { [weak self] in self?.cleanups += 1 }
        return (session, MockBackend(signedInUser: nil))
    }

    func testSignedInOnlyOnceTheConnectionIsAuthenticated() async throws {
        let (session, backend) = makeSession(FakeAuthTransport([.success(.signedIn(MockAuthTransport.tokens(user: "ana")))]))
        await session.start(backend: backend)
        XCTAssertEqual(session.state, .signedOut)
        XCTAssertFalse(backend.isAuthenticated)

        _ = try await session.signIn(email: "ana@example.com", password: "secret-123")
        await waitUntil { session.state == .signedIn }

        XCTAssertEqual(session.state, .signedIn)
        XCTAssertTrue(backend.isAuthenticated, "the tabs show only after the connection carries the user")
        XCTAssertEqual(session.userId, "ana")
    }

    func testASignOutRightAfterASignInStaysSignedOut() async throws {
        let (session, backend) = makeSession(FakeAuthTransport([.success(.signedIn(MockAuthTransport.tokens(user: "ana")))]))
        await session.start(backend: backend)
        let cleanupsAtLaunch = cleanups

        _ = try await session.signIn(email: "ana@example.com", password: "secret-123")
        await session.signOut()
        try await Task.sleep(nanoseconds: 100_000_000) // any late sync has run

        XCTAssertEqual(session.state, .signedOut)
        XCTAssertNil(session.userId)
        XCTAssertFalse(backend.isAuthenticated)
        XCTAssertGreaterThan(cleanups, cleanupsAtLaunch, "signing out clears the device")
    }

    func testAnotherAccountClearsThePreviousUsersData() async throws {
        let transport = FakeAuthTransport([.success(.signedIn(MockAuthTransport.tokens(user: "luis")))])
        let (session, backend) = makeSession(transport, stored: MockAuthTransport.tokens(user: "ana"))
        await session.start(backend: backend)
        XCTAssertEqual(session.userId, "ana")
        XCTAssertEqual(cleanups, 0)

        _ = try await session.signIn(email: "luis@example.com", password: "secret-123")
        await waitUntil { session.userId == "luis" }

        XCTAssertEqual(session.userId, "luis")
        XCTAssertEqual(cleanups, 1)
    }

    func testAppleSignInGivesAppleTheHashAndTheServerTheRawNonce() async throws {
        let apple = RecordingAppleAuthenticator(.success(AppleCredential(identityToken: "apple.identity.jwt")))
        let transport = FakeAuthTransport([.success(.signedIn(MockAuthTransport.tokens(user: "ana")))])
        let (session, backend) = makeSession(transport, apple: apple)
        await session.start(backend: backend)

        try await session.signInWithApple()
        await waitUntil { session.state == .signedIn }

        let params = try XCTUnwrap(transport.calls.first?.params)
        let rawNonce = try XCTUnwrap(params["nonce"])
        XCTAssertEqual(transport.calls.first?.provider, "apple-native")
        XCTAssertEqual(params["identityToken"], "apple.identity.jwt")
        XCTAssertEqual(apple.hashedNonces, [AppleNonce.sha256Hex(rawNonce)])
        XCTAssertEqual(session.userId, "ana")
    }

    func testCancelledAppleSheetSendsNothing() async throws {
        let transport = FakeAuthTransport()
        let (session, backend) = makeSession(transport, apple: RecordingAppleAuthenticator(.failure(AuthError.cancelled)))
        await session.start(backend: backend)
        do {
            try await session.signInWithApple()
            XCTFail("Expected an error")
        } catch {
            XCTAssertEqual(error as? AuthError, .cancelled, "the login form hides a cancel")
        }
        XCTAssertTrue(transport.calls.isEmpty)
        XCTAssertEqual(session.state, .signedOut)
    }

    func testServerFailureShowsTheAppleMessage() async throws {
        let transport = FakeAuthTransport([.failure(ConvexFunctionError(message: "Server Error", data: nil))])
        let (session, backend) = makeSession(transport, apple: RecordingAppleAuthenticator(.success(AppleCredential(identityToken: "apple.identity.jwt"))))
        await session.start(backend: backend)
        do {
            try await session.signInWithApple()
            XCTFail("Expected an error")
        } catch {
            XCTAssertEqual(error as? AuthError, .appleSignInFailed)
        }
    }

    func testSignOutClearsOnDeviceData() async throws {
        let (session, backend) = makeSession(FakeAuthTransport(), stored: MockAuthTransport.tokens(user: "ana"))
        await session.start(backend: backend)
        XCTAssertEqual(cleanups, 0)
        await session.signOut()
        XCTAssertEqual(cleanups, 1, "done before signOut returns")
        XCTAssertEqual(session.state, .signedOut)
    }
}

/// Answers Apple's sheet with a fixed result and records the nonce hashes it got.
private final class RecordingAppleAuthenticator: AppleAuthenticator, @unchecked Sendable {
    private let lock = NSLock()
    private let result: Result<AppleCredential, Error>
    private var nonces: [String] = []
    var hashedNonces: [String] { lock.withLock { nonces } }

    init(_ result: Result<AppleCredential, Error>) { self.result = result }

    func credential(hashedNonce: String) async throws -> AppleCredential {
        lock.withLock { nonces.append(hashedNonce) }
        return try result.get()
    }
}

/// `LiveQuery` subscribes again after a failure, so a query that ran before the
/// session was authenticated does not stay dead.
@MainActor
final class LiveQueryTests: XCTestCase {
    private final class Script {
        var calls = 0
        let failures: [Error]
        init(failures: [Error]) { self.failures = failures }

        /// Fails with the scripted errors first, then yields 7.
        func stream() -> AsyncThrowingStream<Int, Error> {
            calls += 1
            let failure = calls <= failures.count ? failures[calls - 1] : nil
            return AsyncThrowingStream { continuation in
                if let failure { continuation.finish(throwing: failure) } else { continuation.yield(7) }
            }
        }
    }

    func testResubscribesAfterATransientError() async {
        let script = Script(failures: [BackendError.notAuthenticated])
        let query = LiveQuery<Int>()
        query.retryDelay = { _ in 0 }
        let task = Task { await query.run(script.stream()) }
        await waitUntil { query.value == 7 }
        task.cancel()
        await task.value

        XCTAssertEqual(query.value, 7)
        XCTAssertNil(query.error)
        XCTAssertEqual(script.calls, 2)
    }

    func testAFunctionErrorWaitsForTheSessionToChange() async throws {
        let script = Script(failures: [BackendError.convex(data: .string("FORBIDDEN"), message: "FORBIDDEN")])
        let query = LiveQuery<Int>()
        query.retryDelay = { _ in 0 }
        let task = Task { await query.run(script.stream()) }
        await waitUntil { query.error != nil }
        try await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertEqual(script.calls, 1, "a deliberate ConvexError is not hammered")

        SessionEvents.post()
        await waitUntil { query.value == 7 }
        task.cancel()
        await task.value
        XCTAssertEqual(query.value, 7)
        XCTAssertEqual(script.calls, 2)
    }

    func testNotAuthenticatedConvexErrorIsTransient() {
        let error = BackendError(ClientError.ConvexError(data: #""Not authenticated""#))
        XCTAssertEqual(error, .notAuthenticated)
        XCTAssertTrue(LiveQuery<Int>.isTransient(error))
    }
}

/// Polls `condition` every 10 ms until it holds or `timeout` passes.
@MainActor
func waitUntil(timeout: TimeInterval = 3, _ condition: () -> Bool) async {
    let deadline = Date().addingTimeInterval(timeout)
    while !condition() && Date() < deadline {
        try? await Task.sleep(nanoseconds: 10_000_000)
    }
}
