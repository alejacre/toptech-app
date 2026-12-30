import XCTest
@testable import TopTech

/// Following `aiJobs.getStatus` (`AIJobPoller`) and the CV Roast flow end to end on the mock backend.
@MainActor
final class CVRoastFlowTests: XCTestCase {
    // MARK: Poller

    func testPollerBacksOffUntilTheJobCompletes() async throws {
        var answers: [AIJobStatus?] = [Self.job(.pending), Self.job(.processing), Self.job(.processing), Self.job(.completed, resultId: "k57roast1")]
        var delays: [TimeInterval] = []
        var states: [AIJobStatus.State] = []
        let poller = AIJobPoller(fetch: { answers.removeFirst() }, sleep: { delays.append($0) })

        let status = try await poller.wait(startedAt: Date()) { states.append($0) }

        XCTAssertEqual(status.resultId, "k57roast1")
        XCTAssertEqual(states, [.pending, .processing, .processing])
        XCTAssertEqual(delays, [1.5, 2.25, 3.375])
    }

    func testBackoffIsCapped() {
        let backoff = AIJobPoller.Backoff()
        XCTAssertEqual(backoff.delay(after: 0), 1.5)
        XCTAssertEqual(backoff.delay(after: 20), 10)
    }

    func testPollerRetriesNetworkErrors() async throws {
        var calls = 0
        let poller = AIJobPoller(fetch: {
            calls += 1
            if calls < 3 { throw BackendError.network(message: "offline") }
            return Self.job(.completed, resultId: "k57roast1")
        }, sleep: { _ in })

        let status = try await poller.wait(startedAt: Date())
        XCTAssertEqual(status.status, .completed)
        XCTAssertEqual(calls, 3)
    }

    func testPollerReportsTheServerFailureCode() async {
        let poller = AIJobPoller(fetch: { Self.job(.failed, error: "CV_TOO_LONG") }, sleep: { _ in })
        await assertThrows(AIJobWaitError.failed(code: "CV_TOO_LONG")) { try await poller.wait(startedAt: Date()) }
    }

    func testPollerGivesUpOnAJobThatIsNotTheCallers() async {
        var calls = 0
        let poller = AIJobPoller(fetch: { calls += 1; return nil }, sleep: { _ in })
        await assertThrows(AIJobWaitError.notFound) { try await poller.wait(startedAt: Date()) }
        XCTAssertEqual(calls, 3)
    }

    func testNullsBeforeTheSessionIsAuthenticatedDoNotDropTheJob() async throws {
        var calls = 0
        var authenticated = false
        let poller = AIJobPoller(fetch: {
            calls += 1
            if calls == 5 { authenticated = true }
            return calls == 7 ? Self.job(.completed, resultId: "k57roast1") : nil
        }, isAuthenticated: { authenticated }, sleep: { _ in })

        let status = try await poller.wait(startedAt: Date())
        XCTAssertEqual(status.resultId, "k57roast1", "four unauthenticated nulls, then two counted ones, then the result")
    }

    func testUnauthenticatedNullsStillStopAtTheDeadline() async {
        var clock = Date(timeIntervalSince1970: 1_000)
        let poller = AIJobPoller(
            timeout: 600,
            fetch: { nil },
            isAuthenticated: { false },
            sleep: { clock.addTimeInterval($0) },
            now: { clock }
        )
        await assertThrows(AIJobWaitError.timedOut) { try await poller.wait(startedAt: clock) }
    }

    func testPollerTimesOutFromTheJobStartNotFromTheResume() async {
        var clock = Date(timeIntervalSince1970: 1_000)
        let poller = AIJobPoller(
            timeout: 600,
            fetch: { Self.job(.processing) },
            sleep: { clock.addTimeInterval($0) },
            now: { clock }
        )
        // Resumed 9 minutes after the job started: one more minute of waiting at most.
        await assertThrows(AIJobWaitError.timedOut) {
            try await poller.wait(startedAt: Date(timeIntervalSince1970: 1_000 - 540))
        }
        XCTAssertLessThan(clock.timeIntervalSince1970 - 1_000, 75)
    }

    // MARK: Flow

    func testRoastUploadsTheOriginalAfterTheResult() async throws {
        let (flow, backend, api) = makeFlow()
        flow.select(CVRoastSample.pdf())
        flow.options.targetRole = "Frontend Engineer"
        XCTAssertFalse(flow.canSubmit, "consent first, like the web")
        flow.consent = true

        await flow.submit(backend: backend, webAPI: api)
        guard case .analyzing(let pending) = flow.stage else { return XCTFail("Expected analysing, got \(flow.stage)") }
        XCTAssertEqual(pending.jobId, "kd7job1")
        XCTAssertEqual(api.requests.first?.targetRole, "Frontend Engineer")
        XCTAssertEqual(api.requests.first?.isScannedPdf, false)
        XCTAssertTrue(backend.attachedCVFiles.isEmpty, "the file is linked only after a successful analysis")

        await flow.follow(backend: backend)
        XCTAssertEqual(flow.stage, .result(MockData.roast._id))
        XCTAssertEqual(backend.uploadedCVTypes, ["application/pdf"])
        XCTAssertEqual(backend.attachedCVFiles.first?.roast, MockData.roast._id)
        XCTAssertNil(PendingRoastStore(defaults: defaults, folder: folder).load())
    }

    func testAJobSurvivesARelaunch() async throws {
        let (flow, backend, api) = makeFlow()
        flow.select(CVRoastSample.pdf())
        flow.consent = true
        await flow.submit(backend: backend, webAPI: api)

        // A new screen (or app launch) picks the saved job up and finishes it.
        let resumed = CVRoastFlow(store: PendingRoastStore(defaults: defaults, folder: folder))
        resumed.restore(for: "ana")
        resumed.makePoller = flow.makePoller
        guard case .analyzing = resumed.stage else { return XCTFail("Expected the saved job") }
        await resumed.follow(backend: backend)
        XCTAssertEqual(resumed.stage, .result(MockData.roast._id))
        XCTAssertEqual(backend.attachedCVFiles.count, 1, "the original was kept on disk for the resumed wait")
    }

    func testAnotherAccountNeverResumesTheJob() async throws {
        let (flow, backend, api) = makeFlow()
        flow.select(CVRoastSample.pdf())
        flow.consent = true
        await flow.submit(backend: backend, webAPI: api)
        XCTAssertEqual(PendingRoastStore(defaults: defaults, folder: folder).load()?.userId, "ana")

        let other = CVRoastFlow(store: PendingRoastStore(defaults: defaults, folder: folder))
        other.restore(for: "luis")
        XCTAssertEqual(other.stage, .form)
        XCTAssertNil(PendingRoastStore(defaults: defaults, folder: folder).load(), "the other account's job and CV are deleted")
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
    }

    func testTheLargestRoastRequestFitsVercelsBodyLimit() throws {
        let image = CVRoastRequest.PageImage(base64: Data(count: CVDocumentReader.maxImageBytes).base64EncodedString(), totalPages: 1)
        let prepared = PreparedCV(text: String(repeating: "a", count: CVRoastRequest.contentLimit), image: image)
        var options = CVRoastOptions()
        options.targetRole = String(repeating: "r", count: CVRoastOptions.targetRoleLimit)
        let body = try JSONEncoder().encode(CVRoastRequest(prepared: prepared, options: options))
        XCTAssertLessThan(body.count, 4_500_000, "Vercel answers 413 over 4.5 MB")
    }

    func testPlanLimitStaysOnTheFormWithANeutralNote() async {
        let (flow, backend, api) = makeFlow()
        api.failures = [.planLimit]
        flow.select(CVRoastSample.pdf())
        flow.consent = true

        await flow.submit(backend: backend, webAPI: api)
        XCTAssertEqual(flow.stage, .form)
        XCTAssertEqual(flow.notice, .planLimit)
        XCTAssertEqual(flow.notice?.messageKey, "app.cvRoast.planLimit")
        XCTAssertNotNil(flow.file, "the file stays picked")
    }

    func testGatewayErrorsAreRetriedTwice() async {
        let (flow, backend, api) = makeFlow()
        api.failures = [.unavailable(code: nil), .network(.timedOut)]
        flow.select(CVRoastSample.pdf())
        flow.consent = true

        await flow.submit(backend: backend, webAPI: api)
        XCTAssertEqual(api.requests.count, 3)
        guard case .analyzing = flow.stage else { return XCTFail("Expected analysing, got \(flow.stage)") }
    }

    func testFailuresMapToTheWebCopy() async {
        let cases: [(Error, CVRoastFailure, Bool)] = [
            (WebAPIError.rateLimited, .rateLimited, true),
            (WebAPIError.unauthorized, .sessionExpired, true),
            (WebAPIError.network(.notConnectedToInternet), .offline, true),
            (AIJobWaitError.failed(code: "CV_TOO_LONG"), .cvTooLong, true),
            (AIJobWaitError.failed(code: "AI_DISABLED"), .aiDisabled, true),
            (AIJobWaitError.failed(code: "PROVIDER_FAILURE"), .generic, false),
            (AIJobWaitError.timedOut, .timedOut, false),
            (CVDocumentError.scannedWithoutImage, .scanned, true),
            (WebAPIError(status: 413, body: Data()), .requestTooLarge, true),
        ]
        for (error, failure, onForm) in cases {
            XCTAssertEqual(CVRoastFailure(error), failure, "\(error)")
            XCTAssertEqual(CVRoastFailure(error).showsOnForm, onForm, "\(error)")
        }
    }

    func testAFailedJobShowsTheErrorScreenAndRetryKeepsTheForm() async {
        let (flow, backend, api) = makeFlow()
        flow.makePoller = { _, _ in AIJobPoller(fetch: { Self.job(.failed, error: "PROVIDER_FAILURE") }, sleep: { _ in }) }
        flow.select(CVRoastSample.pdf())
        flow.options.brutality = .gentle
        flow.consent = true
        await flow.submit(backend: backend, webAPI: api)
        await flow.follow(backend: backend)

        XCTAssertEqual(flow.stage, .failed(.generic))
        XCTAssertNil(PendingRoastStore(defaults: defaults, folder: folder).load())
        flow.backToForm()
        XCTAssertEqual(flow.stage, .form)
        XCTAssertEqual(flow.options.brutality, .gentle)
        XCTAssertTrue(flow.canSubmit)
    }

    // MARK: Helpers

    private var defaults: UserDefaults!
    private var folder: URL!

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: "CVRoastFlowTests")
        defaults.removePersistentDomain(forName: "CVRoastFlowTests")
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("CVRoastFlowTests-\(UUID().uuidString)")
    }

    override func tearDown() async throws {
        defaults.removePersistentDomain(forName: "CVRoastFlowTests")
        try? FileManager.default.removeItem(at: folder)
    }

    private func makeFlow() -> (CVRoastFlow, MockBackend, ScriptedWebAPI) {
        let flow = CVRoastFlow(store: PendingRoastStore(defaults: defaults, folder: folder))
        flow.restore(for: "ana")
        flow.retryDelay = { _ in }
        flow.makePoller = { jobId, backend in
            AIJobPoller(fetch: AIJobPoller.reading(jobId, from: backend), sleep: { _ in })
        }
        return (flow, MockBackend(), ScriptedWebAPI())
    }

    static func job(_ state: AIJobStatus.State, resultId: String? = nil, error: String? = nil) -> AIJobStatus {
        AIJobStatus(status: state, result: nil, modelUsed: nil, error: error, type: "cvRoast", salaryContext: nil, resultId: resultId, createdAt: 0, completedAt: nil)
    }

    private func assertThrows<E: Error & Equatable, T>(_ expected: E, _ body: () async throws -> T, file: StaticString = #filePath, line: UInt = #line) async {
        do {
            _ = try await body()
            XCTFail("Expected \(expected)", file: file, line: line)
        } catch {
            XCTAssertEqual(error as? E, expected, file: file, line: line)
        }
    }
}

/// `/api/roast-cv` answering from a script: the queued failures first, then a job id.
@MainActor
final class ScriptedWebAPI: WebAPIClient {
    var failures: [WebAPIError] = []
    private(set) var requests: [CVRoastRequest] = []

    func roastCV(_ request: CVRoastRequest) async throws -> AIJobStart {
        requests.append(request)
        if !failures.isEmpty { throw failures.removeFirst() }
        return AIJobStart(success: true, jobId: "kd7job1", resultId: nil)
    }

    func startVoiceInterview(_ request: VoiceSessionRequest) async throws -> VoiceSessionStart { throw WebAPIError.notFound }
    func coachTip(_ request: VoiceCoachRequest) async throws -> AsyncThrowingStream<String, Error> { throw WebAPIError.notFound }
    func analyzeVoiceInterview(_ request: VoiceAnalyzeRequest) async throws -> AIJobStart { throw WebAPIError.notFound }
    func cvRoastPDF(_ request: CVRoastPDFRequest) async throws -> Data { Data() }
}
