import Foundation

/// The web app's Next.js routes the native app needs (the AI tools run there).
/// `LiveWebAPI` calls them; `MockWebAPI` answers in memory for the mock backend.
@MainActor
protocol WebAPIClient: AnyObject {
    func roastCV(_ request: CVRoastRequest) async throws -> AIJobStart
    /// `POST /api/mock-interview/voice/session`: reserves minutes and mints the
    /// realtime call for the SDP offer; returns the SDP answer.
    func startVoiceInterview(_ request: VoiceSessionRequest) async throws -> VoiceSessionStart
    /// `POST /api/mock-interview/voice/coach`: one live-feedback tip, streamed as plain text.
    func coachTip(_ request: VoiceCoachRequest) async throws -> AsyncThrowingStream<String, Error>
    /// `POST /api/mock-interview/voice/analyze`: starts (or finds) the report of a finished call.
    func analyzeVoiceInterview(_ request: VoiceAnalyzeRequest) async throws -> AIJobStart
    /// `POST /api/account/delete`: cancels a live subscription and erases the account.
    /// `confirmation` is the user's email or `ELIMINAR`; throws `AccountDeletionError`.
    func deleteAccount(confirmation: String) async throws
    /// `POST /api/pdf`: the CV Roast report as PDF bytes (paid plans; 403 on free).
    func cvRoastPDF(_ request: CVRoastPDFRequest) async throws -> Data
}

/// Live `WebAPIClient`. Every request sends `Authorization: Bearer <Convex Auth JWT>`;
/// a 401 refreshes the session once and retries.
@MainActor
final class LiveWebAPI: WebAPIClient {
    private let baseURL: URL
    private let session: URLSession
    private weak var tokens: AccessTokenProvider?

    init(baseURL: URL, tokens: AccessTokenProvider, session: URLSession = .shared) {
        self.baseURL = baseURL
        self.tokens = tokens
        self.session = session
    }

    // MARK: Routes

    func roastCV(_ request: CVRoastRequest) async throws -> AIJobStart {
        try await post("api/roast-cv", request)
    }

    func startVoiceInterview(_ request: VoiceSessionRequest) async throws -> VoiceSessionStart {
        try await post("api/mock-interview/voice/session", request)
    }

    func coachTip(_ request: VoiceCoachRequest) async throws -> AsyncThrowingStream<String, Error> {
        let (bytes, _) = try await send("api/mock-interview/voice/coach", request) { request in
            try await self.session.bytes(for: request)
        } status: { response in
            (response as? HTTPURLResponse)?.statusCode ?? 0
        } errorBody: { bytes in
            var data = Data()
            for try await byte in bytes { data.append(byte) }
            return data
        }
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    var buffer = Data()
                    for try await byte in bytes {
                        buffer.append(byte)
                        if let text = String(data: buffer, encoding: .utf8) {
                            continuation.yield(text)
                            buffer.removeAll()
                        }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    func analyzeVoiceInterview(_ request: VoiceAnalyzeRequest) async throws -> AIJobStart {
        try await post("api/mock-interview/voice/analyze", request)
    }

    func deleteAccount(confirmation: String) async throws {
        // Every status but 401 comes back here so the `{ code, organizations }` body is read.
        let (data, response) = try await send("api/account/delete", AccountDeletionRequest(confirmation: confirmation)) { request in
            try await self.session.data(for: request)
        } status: { response in
            (response as? HTTPURLResponse)?.statusCode == 401 ? 401 : 200
        } errorBody: { data in
            data
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if (200..<300).contains(status) { return }
        throw AccountDeletionError(status: status, body: data)
    }

    func cvRoastPDF(_ request: CVRoastPDFRequest) async throws -> Data {
        let (data, response) = try await send("api/pdf", request) { request in
            try await self.session.data(for: request)
        } status: { response in
            (response as? HTTPURLResponse)?.statusCode ?? 0
        } errorBody: { data in
            data
        }
        guard (response as? HTTPURLResponse)?.mimeType == "application/pdf" else { throw WebAPIError.invalidResponse }
        return data
    }

    // MARK: Plumbing

    private func post<Body: Encodable, Response: Decodable>(_ path: String, _ body: Body) async throws -> Response {
        let (data, _) = try await send(path, body) { request in
            try await self.session.data(for: request)
        } status: { response in
            (response as? HTTPURLResponse)?.statusCode ?? 0
        } errorBody: { data in
            data
        }
        do {
            return try JSONDecoder().decode(Response.self, from: data)
        } catch {
            throw WebAPIError.invalidResponse
        }
    }

    /// Sends a JSON POST with the Bearer token, retrying once with a refreshed
    /// token on 401, and maps error statuses to `WebAPIError`.
    private func send<Body: Encodable, Payload>(
        _ path: String,
        _ body: Body,
        perform: (URLRequest) async throws -> (Payload, URLResponse),
        status: (URLResponse) -> Int,
        errorBody: (Payload) async throws -> Data
    ) async throws -> (Payload, URLResponse) {
        var forceRefresh = false
        for attempt in 0..<2 {
            guard let jwt = try await tokens?.accessToken(forceRefresh: forceRefresh) else { throw WebAPIError.unauthorized }
            var request = URLRequest(url: baseURL.appendingPathComponent(path))
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("Bearer \(jwt)", forHTTPHeaderField: "Authorization")
            request.setValue(AppLanguage.current.rawValue, forHTTPHeaderField: "Accept-Language")
            request.httpBody = try JSONEncoder().encode(body)

            let (payload, response): (Payload, URLResponse)
            do {
                (payload, response) = try await perform(request)
            } catch let error as URLError {
                throw WebAPIError.network(error.code)
            }
            let code = status(response)
            if (200..<300).contains(code) { return (payload, response) }
            if code == 401 && attempt == 0 {
                forceRefresh = true
                continue
            }
            throw WebAPIError(status: code, body: try await errorBody(payload))
        }
        throw WebAPIError.unauthorized
    }
}

/// Failures of the web routes, from their status and `{ error, code }` body.
enum WebAPIError: Error, Equatable {
    /// 401: no session or the server refused the token after a refresh.
    case unauthorized
    /// 403 with `code: "plan_limit"`: the plan has no uses of this tool left.
    case planLimit
    /// 403 for another reason (`BLOCKED`, `OFF`, cross-origin…).
    case forbidden(code: String?)
    /// 429: rate limited (route or per-call limit).
    case rateLimited
    /// 402 from the voice session route: no interview minutes left.
    case noMinutes
    case notFound
    /// 409: the call was replaced or is in a state that refuses the request.
    case conflict
    case invalidRequest(message: String?)
    /// 502/503: the AI or realtime service is unavailable or switched off.
    case unavailable(code: String?)
    case server(status: Int, message: String?)
    case network(URLError.Code)
    case invalidResponse

    /// `PLAN_LIMIT_CODE` in src/lib/api/api-error.ts.
    static let planLimitCode = "plan_limit"

    private struct Body: Decodable {
        let error: String?
        let code: String?
    }

    init(status: Int, body: Data) {
        let parsed = try? JSONDecoder().decode(Body.self, from: body)
        let code = parsed?.code ?? parsed?.error
        switch status {
        case 401: self = .unauthorized
        case 402: self = .noMinutes
        case 403: self = parsed?.code == Self.planLimitCode ? .planLimit : .forbidden(code: code)
        case 404: self = .notFound
        case 409: self = .conflict
        case 429: self = .rateLimited
        case 400, 422: self = .invalidRequest(message: parsed?.error)
        case 502, 503: self = .unavailable(code: code)
        default: self = .server(status: status, message: parsed?.error)
        }
    }
}

/// `{ success: true, jobId }` from an AI tool route; the voice analysis route may
/// instead answer `resultId` when the report already exists.
struct AIJobStart: Decodable, Equatable, Sendable {
    let success: Bool
    let jobId: AIJobID?
    let resultId: String?
}

extension WebAPIClient {
    /// Default for test doubles that never delete; `LiveWebAPI` and `MockWebAPI` implement it.
    func deleteAccount(confirmation: String) async throws { throw AccountDeletionError.failed }
}

struct AccountDeletionRequest: Encodable, Equatable {
    let confirmation: String
}

/// Why `/api/account/delete` refused (src/app/api/account/delete/route.ts codes).
enum AccountDeletionError: Error, Equatable {
    /// `ACCOUNT_DELETE_CONFIRMATION_MISMATCH`: neither the email nor `ELIMINAR`.
    case mismatch
    /// `ACCOUNT_DELETE_ORGANIZATION_OWNER`: owns organizations that must be handed over first.
    case organizationOwner([String])
    /// `ACCOUNT_DELETE_BILLING_UNAVAILABLE`: the subscription could not be cancelled; nothing was deleted.
    case billingUnavailable
    case failed

    private struct Body: Decodable {
        let code: String?
        let organizations: [String]?
    }

    init(status: Int, body: Data) {
        let parsed = try? JSONDecoder().decode(Body.self, from: body)
        switch parsed?.code {
        case "ACCOUNT_DELETE_CONFIRMATION_MISMATCH": self = .mismatch
        case "ACCOUNT_DELETE_ORGANIZATION_OWNER": self = .organizationOwner(parsed?.organizations ?? [])
        case "ACCOUNT_DELETE_BILLING_UNAVAILABLE": self = .billingUnavailable
        default: self = .failed
        }
    }

    /// The web's `confirmationMatches` (convex/lib/accountData.ts): the account email
    /// (case and spaces ignored) or the word `ELIMINAR`.
    static func confirmationMatches(_ typed: String, email: String?) -> Bool {
        let trimmed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.uppercased() == "ELIMINAR" { return true }
        guard let email, !trimmed.isEmpty else { return false }
        return trimmed.lowercased() == email.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

/// In-memory `WebAPIClient` for the mock backend: every AI job finishes at once
/// (`MockBackend.aiJobStatus` reports it completed with the sample roast).
@MainActor
final class MockWebAPI: WebAPIClient {
    private(set) var roastRequests: [CVRoastRequest] = []

    func roastCV(_ request: CVRoastRequest) async throws -> AIJobStart {
        roastRequests.append(request)
        return AIJobStart(success: true, jobId: "mock-ai-job", resultId: nil)
    }

    func startVoiceInterview(_ request: VoiceSessionRequest) async throws -> VoiceSessionStart {
        VoiceSessionStart(sessionId: "mock-voice-session", sdp: "v=0", reservedSeconds: Double(request.durationMinutes * 60), plannedSeconds: Double(request.durationMinutes * 60))
    }

    func coachTip(_ request: VoiceCoachRequest) async throws -> AsyncThrowingStream<String, Error> {
        AsyncThrowingStream { continuation in
            continuation.yield("Cierra con el impacto: qué cambió gracias a ti.")
            continuation.finish()
        }
    }

    /// The report already exists: the sample voice interview (`MockData.voiceInterview`).
    func analyzeVoiceInterview(_ request: VoiceAnalyzeRequest) async throws -> AIJobStart {
        AIJobStart(success: true, jobId: nil, resultId: MockData.voiceInterviewId.rawValue)
    }

    private(set) var deletedAccount = false
    /// UI tests see the "deleting" state; unit tests and previews finish at once.
    var simulatedDeletionSeconds: TimeInterval = LaunchOptions.usesMockBackend ? 8 : 0

    func deleteAccount(confirmation: String) async throws {
        if simulatedDeletionSeconds > 0 { try await Task.sleep(for: .seconds(simulatedDeletionSeconds)) }
        guard AccountDeletionError.confirmationMatches(confirmation, email: MockData.user.email) else { throw AccountDeletionError.mismatch }
        deletedAccount = true
    }

    func cvRoastPDF(_ request: CVRoastPDFRequest) async throws -> Data {
        Data("%PDF-1.4\n%mock\n".utf8)
    }
}
