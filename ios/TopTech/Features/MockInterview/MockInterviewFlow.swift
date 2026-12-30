import Foundation
import Observation
import UIKit

/// Mock Interview end to end, like the web page (mock-interview-page-client.tsx):
/// setup → call → analysis (`/api/mock-interview/voice/analyze`, then the AI
/// job) → report. Also prepares the report of a finished call that has none yet.
@MainActor
@Observable
final class MockInterviewFlow {
    enum Phase: Equatable {
        case setup, call, end(EndPhase), report(MockInterviewID)
    }

    enum EndPhase: Equatable {
        /// Saving the call again after it could not be saved (`retrySave`).
        case saving
        case preparing, noAnswers, notSaved, analysisFailed
    }

    private(set) var phase = Phase.setup
    private(set) var result: CallResult?
    /// The last call's settings: back from a call, the form keeps them.
    private(set) var config: VoiceCallConfig?

    let call: VoiceCallController
    let coach: LiveCoach
    private let backend: Backend
    private let webAPI: WebAPIClient
    private var analysis: Task<Void, Never>?

    init(backend: Backend, webAPI: WebAPIClient, call: VoiceCallController) {
        self.backend = backend
        self.webAPI = webAPI
        self.call = call
        coach = LiveCoach(webAPI: webAPI)
        call.onEnded = { [weak self] result in self?.callEnded(result) }
        call.onCandidateTurn = { [weak self] turn, sessionId in self?.coach.request(turn, sessionId: sessionId) }
        // A call given up before it started (backgrounding or a phone call while
        // connecting) returns to the setup, never to a frozen call screen.
        call.onCancelled = { [weak self] in
            guard let self, self.phase == .call else { return }
            self.phase = .setup
        }
    }

    /// The app's flow: live WebRTC, or the scripted interviewer on the mock backend.
    static func make(_ app: AppEnvironment) -> MockInterviewFlow {
        let services = AppVoiceCallServices(backend: app.backend, webAPI: app.webAPI)
        let call = app.isMock
            ? VoiceCallController(services: services, makeTransport: { MockRealtimeTransport() }, microphone: GrantedMicrophoneAccess())
            : VoiceCallController(services: services, makeTransport: { WebRTCTransport() })
        call.keepAlive = { BackgroundTime.begin("voice-interview-release") }
        return MockInterviewFlow(backend: app.backend, webAPI: app.webAPI, call: call)
    }

    func start(_ config: VoiceCallConfig) {
        self.config = config
        result = nil
        analysis?.cancel()
        coach.reset(enabled: config.liveFeedback)
        phase = .call
        Task { await call.start(config) }
    }

    /// After a blocked microphone: the same call, answered in text.
    func continueInText() {
        guard let config else { return }
        Task { await call.start(config, textOnly: true) }
    }

    func retry() {
        guard let config else { return }
        Task { await call.start(config) }
    }

    func backToSetup() {
        call.cancel()
        analysis?.cancel()
        result = nil
        phase = .setup
    }

    /// A finished call without a report (left before its analysis started).
    func prepareMissingReport(_ sessionId: VoiceSessionID) {
        result = CallResult(sessionId: sessionId, transcript: [], reason: .user, seconds: 0, textFallbackUsed: false, saved: true)
        startAnalysis(sessionId)
    }

    /// "Reintentar guardar": stores the same transcript again, then prepares the report.
    func retrySave() {
        guard let ended = result, let sessionId = ended.sessionId else { return }
        analysis?.cancel()
        phase = .end(.saving)
        analysis = Task {
            guard await call.retrySave() else {
                phase = .end(.notSaved)
                return
            }
            result = CallResult(
                sessionId: sessionId, transcript: ended.transcript, reason: ended.reason, seconds: ended.seconds,
                textFallbackUsed: ended.textFallbackUsed, saved: true
            )
            startAnalysis(sessionId)
        }
    }

    func retryAnalysis() {
        guard let sessionId = result?.sessionId else { return }
        startAnalysis(sessionId)
    }

    func showReport(_ id: MockInterviewID) {
        phase = .report(id)
    }

    private func callEnded(_ ended: CallResult) {
        result = ended
        guard let sessionId = ended.sessionId, ended.transcript.hasCandidateSpeech else {
            phase = .end(.noAnswers)
            return
        }
        guard ended.saved else {
            phase = .end(.notSaved)
            return
        }
        startAnalysis(sessionId)
    }

    private func startAnalysis(_ sessionId: VoiceSessionID) {
        analysis?.cancel()
        phase = .end(.preparing)
        analysis = Task { await requestAnalysis(sessionId) }
    }

    /// Starts (or finds) the report and follows its AI job to the `mockInterviews` row.
    func requestAnalysis(_ sessionId: VoiceSessionID) async {
        phase = .end(.preparing)
        do {
            let started = try await webAPI.analyzeVoiceInterview(VoiceAnalyzeRequest(sessionId: sessionId))
            if let resultId = started.resultId {
                phase = .report(MockInterviewID(resultId))
                return
            }
            guard let jobId = started.jobId else { throw WebAPIError.invalidResponse }
            // Like CV Roast: retries transient errors, ignores nulls until the session is
            // authenticated, gives up at the 10-minute deadline.
            let backend = backend
            let poller = AIJobPoller(fetch: AIJobPoller.reading(jobId, from: backend), isAuthenticated: { backend.isAuthenticated })
            let status = try await poller.wait(startedAt: Date())
            guard let resultId = status.resultId else { throw WebAPIError.invalidResponse }
            phase = .report(MockInterviewID(resultId))
        } catch is CancellationError {
            return
        } catch WebAPIError.invalidRequest(let message) where message == "NO_ANSWERS" {
            phase = .end(.noAnswers)
        } catch {
            if !Task.isCancelled { phase = .end(.analysisFailed) }
        }
    }
}

/// Optional live feedback (use-live-coach.ts): after each answer, a short tip
/// streamed from `/api/mock-interview/voice/coach`. Failures are silent; once
/// the server says feedback is off (403) or the budget is spent (429), it stops.
@MainActor
@Observable
final class LiveCoach {
    struct Tip: Equatable, Identifiable {
        let turnIndex: Int
        let question: String
        var text: String
        var streaming: Bool
        var id: Int { turnIndex }
    }

    static let maxTipsShown = 6

    private(set) var tips: [Tip] = []
    /// Shown in the call; hiding it also pauses new tips, like the web.
    var visible = true
    private(set) var enabled = false
    private var stopped = false
    private var tasks: [Task<Void, Never>] = []
    private let webAPI: WebAPIClient

    init(webAPI: WebAPIClient) {
        self.webAPI = webAPI
    }

    func reset(enabled: Bool) {
        for task in tasks { task.cancel() }
        tasks = []
        tips = []
        stopped = false
        visible = true
        self.enabled = enabled
    }

    func request(_ turn: CandidateTurnContext, sessionId: VoiceSessionID) {
        guard enabled, visible, !stopped, !turn.answer.isEmpty else { return }
        tips.removeAll { $0.turnIndex == turn.turnIndex }
        tips.append(Tip(turnIndex: turn.turnIndex, question: turn.question, text: "", streaming: true))
        tips.sort { $0.turnIndex < $1.turnIndex }
        if tips.count > Self.maxTipsShown { tips.removeFirst(tips.count - Self.maxTipsShown) }
        let request = VoiceCoachRequest(sessionId: sessionId, question: turn.question, answer: turn.answer, turnIndex: turn.turnIndex)
        tasks.append(Task { [weak self] in await self?.stream(request) })
    }

    private func stream(_ request: VoiceCoachRequest) async {
        var text = ""
        do {
            for try await chunk in try await webAPI.coachTip(request) {
                text += chunk
                update(request.turnIndex, text: text, streaming: true)
            }
            let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !clean.isEmpty else { throw WebAPIError.invalidResponse }
            update(request.turnIndex, text: clean, streaming: false)
        } catch {
            if let error = error as? WebAPIError, Self.stopsTips(error) { stopped = true }
            // No tip this time: drop the placeholder quietly.
            tips.removeAll { $0.turnIndex == request.turnIndex && $0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            update(request.turnIndex, text: nil, streaming: false)
        }
    }

    /// 403 (feedback off) and 429 (tip budget spent) end the tips for this call.
    private static func stopsTips(_ error: WebAPIError) -> Bool {
        switch error {
        case .forbidden, .planLimit, .rateLimited: true
        default: false
        }
    }

    private func update(_ turnIndex: Int, text: String?, streaming: Bool) {
        guard let index = tips.firstIndex(where: { $0.turnIndex == turnIndex }) else { return }
        if let text { tips[index].text = text }
        tips[index].streaming = streaming
    }
}

/// System time to finish a request after the app leaves the screen.
@MainActor
private final class BackgroundTime {
    private var task = UIBackgroundTaskIdentifier.invalid

    /// Begins background time; the returned closure ends it (also ended on expiry).
    static func begin(_ name: String) -> () -> Void {
        let time = BackgroundTime()
        time.task = UIApplication.shared.beginBackgroundTask(withName: name) { time.end() }
        return { time.end() }
    }

    private func end() {
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }
}
