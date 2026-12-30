import XCTest
@testable import TopTech

@MainActor
private final class FakeTokens: AccessTokenProvider {
    var tokens = ["jwt-1", "jwt-2"]
    var forcedRefreshes = 0

    func accessToken(forceRefresh: Bool) async throws -> String? {
        if forceRefresh {
            forcedRefreshes += 1
            tokens.removeFirst()
        }
        return tokens.first
    }
}

@MainActor
final class WebAPITests: XCTestCase {
    private var tokens: FakeTokens!
    private var api: LiveWebAPI!

    override func setUp() async throws {
        StubURLProtocol.reset()
        tokens = FakeTokens()
        api = LiveWebAPI(baseURL: URL(string: "https://www.toptech.es")!, tokens: tokens, session: StubURLProtocol.session())
    }

    override func tearDown() async throws {
        StubURLProtocol.reset()
    }

    func testRoastCVSendsBearerAndTheSchemaBody() async throws {
        StubURLProtocol.handler = { _ in .init(status: 200, body: Data(#"{"success":true,"jobId":"kd7job1"}"#.utf8)) }

        let started = try await api.roastCV(CVRoastRequest(cvContent: "CV text", targetRole: "Data Analyst", locale: "en"))

        XCTAssertEqual(started.jobId, "kd7job1")
        let request = try XCTUnwrap(StubURLProtocol.requests.first)
        XCTAssertEqual(request.url?.absoluteString, "https://www.toptech.es/api/roast-cv")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer jwt-1")
        let body = try XCTUnwrap(request.jsonBody)
        XCTAssertEqual(body["cvContent"] as? String, "CV text")
        XCTAssertEqual(body["brutalityLevel"] as? String, "brutal")
        XCTAssertEqual(body["locale"] as? String, "en")
        XCTAssertEqual(body["targetRole"] as? String, "Data Analyst")
        XCTAssertNil(body["company"], "nil fields are omitted, zod rejects null")
    }

    func testUnauthorizedRefreshesOnceAndRetries() async throws {
        StubURLProtocol.handler = { request in
            request.value(forHTTPHeaderField: "Authorization") == "Bearer jwt-1"
                ? .init(status: 401, body: Data(#"{"success":false,"error":"No autorizado"}"#.utf8))
                : .init(status: 200, body: Data(#"{"success":true,"jobId":"kd7job2"}"#.utf8))
        }
        let started = try await api.roastCV(CVRoastRequest(cvContent: "CV"))
        XCTAssertEqual(started.jobId, "kd7job2")
        XCTAssertEqual(tokens.forcedRefreshes, 1)
        XCTAssertEqual(StubURLProtocol.requests.count, 2)
    }

    func testErrorMapping() async throws {
        let cases: [(Int, String, WebAPIError)] = [
            (403, #"{"success":false,"code":"plan_limit","error":"Esta herramienta no está disponible en tu plan actual."}"#, .planLimit),
            (403, #"{"error":"BLOCKED"}"#, .forbidden(code: "BLOCKED")),
            (429, #"{"success":false,"error":"Demasiadas solicitudes."}"#, .rateLimited),
            (402, #"{"error":"NO_MINUTES"}"#, .noMinutes),
            (409, #"{"error":"INVALID_STATE"}"#, .conflict),
            (503, #"{"error":"REALTIME_UNAVAILABLE"}"#, .unavailable(code: "REALTIME_UNAVAILABLE")),
            (400, #"{"success":false,"error":"El contenido del CV es requerido"}"#, .invalidRequest(message: "El contenido del CV es requerido")),
        ]
        for (status, body, expected) in cases {
            StubURLProtocol.reset()
            StubURLProtocol.handler = { _ in .init(status: status, body: Data(body.utf8)) }
            do {
                _ = try await api.startVoiceInterview(VoiceSessionRequest(sdp: "v=0", company: .general, role: "PM", interviewType: .mixed, durationMinutes: 10))
                XCTFail("Expected \(expected)")
            } catch {
                XCTAssertEqual(error as? WebAPIError, expected, "status \(status)")
            }
        }
    }

    func testVoiceSessionBody() async throws {
        let start = try fixture("voice-session-start")
        StubURLProtocol.handler = { _ in .init(status: 201, body: start) }
        let request = VoiceSessionRequest(
            sdp: "v=0", company: .general, companyName: "Glovo", role: "PM", seniority: .peopleManager,
            interviewType: .behavioral, durationMinutes: 15, language: "es", cv: .init(kind: "roast", id: "k57roast1"), liveFeedback: true
        )
        let session = try await api.startVoiceInterview(request)
        XCTAssertEqual(session.sessionId, "kv1session")
        let body = try XCTUnwrap(StubURLProtocol.requests.first?.jsonBody)
        XCTAssertEqual(body["seniority"] as? String, "people-manager")
        XCTAssertEqual(body["durationMinutes"] as? Int, 15)
        XCTAssertEqual((body["cv"] as? [String: Any])?["kind"] as? String, "roast")
    }

    func testCVRoastPDFReturnsTheFileBytes() async throws {
        let pdf = Data("%PDF-1.7\n".utf8)
        StubURLProtocol.handler = { _ in .init(status: 200, body: pdf, headers: ["Content-Type": "application/pdf"]) }
        let roast = try XCTUnwrap(decodeFixture(CVRoast?.self, "cv-roast"))

        let data = try await api.cvRoastPDF(CVRoastPDFRequest(roast: roast, locale: "es"))

        XCTAssertEqual(data, pdf)
        let request = try XCTUnwrap(StubURLProtocol.requests.first)
        XCTAssertEqual(request.url?.path, "/api/pdf")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer jwt-1")
        XCTAssertEqual(request.jsonBody?["kind"] as? String, "cvRoast")

        StubURLProtocol.handler = { _ in .init(status: 403, body: Data(#"{"success":false,"errorCode":"upgradeRequired"}"#.utf8)) }
        do {
            _ = try await api.cvRoastPDF(CVRoastPDFRequest(roast: roast))
            XCTFail("Expected forbidden")
        } catch {
            XCTAssertEqual(error as? WebAPIError, .forbidden(code: nil))
        }
    }

    func testNoSessionIsUnauthorizedWithoutARequest() async throws {
        tokens.tokens = []
        do {
            _ = try await api.analyzeVoiceInterview(VoiceAnalyzeRequest(sessionId: "kv1session"))
            XCTFail("Expected unauthorized")
        } catch {
            XCTAssertEqual(error as? WebAPIError, .unauthorized)
        }
        XCTAssertTrue(StubURLProtocol.requests.isEmpty)
    }
}
