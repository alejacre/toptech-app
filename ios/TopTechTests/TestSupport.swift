import Foundation
import XCTest
@testable import TopTech

/// Loads `TopTechTests/Fixtures/<name>.json`.
func fixture(_ name: String) throws -> Data {
    let bundle = Bundle(for: FixtureToken.self)
    let url = try XCTUnwrap(bundle.url(forResource: name, withExtension: "json"), "Missing fixture \(name).json")
    return try Data(contentsOf: url)
}

/// Loads a non-JSON fixture (`cv-sample.docx`).
func fixture(_ name: String, ext: String) throws -> Data {
    let bundle = Bundle(for: FixtureToken.self)
    let url = try XCTUnwrap(bundle.url(forResource: name, withExtension: ext), "Missing fixture \(name).\(ext)")
    return try Data(contentsOf: url)
}

func decodeFixture<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
    try JSONDecoder().decode(T.self, from: fixture(name))
}

private final class FixtureToken {}

/// Records `auth:signIn` calls and answers from a queue.
final class FakeAuthTransport: AuthTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var responses: [Result<SignInResponse, Error>]
    private(set) var calls: [SignInArgs] = []
    private(set) var signOutJWTs: [String] = []
    var delayNanoseconds: UInt64 = 0

    init(_ responses: [Result<SignInResponse, Error>] = []) {
        self.responses = responses
    }

    func enqueue(_ response: Result<SignInResponse, Error>) {
        lock.withLock { responses.append(response) }
    }

    func signIn(_ args: SignInArgs) async throws -> SignInResponse {
        let next: Result<SignInResponse, Error> = lock.withLock {
            calls.append(args)
            return responses.isEmpty ? .failure(ConvexFunctionError(message: "No response queued", data: nil)) : responses.removeFirst()
        }
        if delayNanoseconds > 0 { try await Task.sleep(nanoseconds: delayNanoseconds) }
        return try next.get()
    }

    func signOut(jwt: String) async throws {
        lock.withLock { signOutJWTs.append(jwt) }
    }
}

extension SignInResponse {
    static func signedIn(_ tokens: AuthTokens = MockAuthTransport.tokens()) -> SignInResponse {
        SignInResponse(tokens: tokens, started: nil, redirect: nil, verifier: nil)
    }

    /// What the password provider answers when it emails a code: `{ tokens: null }`.
    static let codeSent = SignInResponse(tokens: nil, started: nil, redirect: nil, verifier: nil)
}

/// Intercepts URLSession requests in tests.
final class StubURLProtocol: URLProtocol {
    struct Reply {
        var status: Int
        var body: Data
        var headers: [String: String] = ["Content-Type": "application/json"]
    }

    static var handler: ((URLRequest) throws -> Reply)?
    static var requests: [URLRequest] = []

    static func session() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubURLProtocol.self]
        return URLSession(configuration: configuration)
    }

    static func reset() {
        handler = nil
        requests = []
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        var request = request
        // URLSession moves the body into a stream; read it back for assertions.
        if request.httpBody == nil, let stream = request.httpBodyStream {
            stream.open()
            var data = Data()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let read = stream.read(&buffer, maxLength: buffer.count)
                if read <= 0 { break }
                data.append(buffer, count: read)
            }
            stream.close()
            request.httpBody = data
        }
        Self.requests.append(request)
        do {
            guard let handler = Self.handler else { throw URLError(.badServerResponse) }
            let reply = try handler(request)
            let response = HTTPURLResponse(url: request.url!, statusCode: reply.status, httpVersion: "HTTP/1.1", headerFields: reply.headers)!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: reply.body)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

extension URLRequest {
    var jsonBody: [String: Any]? {
        httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
    }
}
