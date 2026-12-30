import Foundation
import Observation

/// The server calls a voice interview needs: the session route (reserve + mint)
/// and the two Convex mutations of the live call.
@MainActor
protocol VoiceCallServices: AnyObject {
    func startVoiceInterview(_ request: VoiceSessionRequest) async throws -> VoiceSessionStart
    func voiceHeartbeat(_ id: VoiceSessionID) async throws -> Bool
    func endVoiceInterview(_ id: VoiceSessionID, reason: VoiceEndReason, transcript: [TranscriptTurn], textFallbackUsed: Bool, usage: VoiceUsage?) async throws -> Double
}

/// `VoiceCallServices` over the app's `Backend` and `WebAPIClient`.
@MainActor
final class AppVoiceCallServices: VoiceCallServices {
    private let backend: Backend
    private let webAPI: WebAPIClient

    init(backend: Backend, webAPI: WebAPIClient) {
        self.backend = backend
        self.webAPI = webAPI
    }

    func startVoiceInterview(_ request: VoiceSessionRequest) async throws -> VoiceSessionStart {
        try await webAPI.startVoiceInterview(request)
    }

    func voiceHeartbeat(_ id: VoiceSessionID) async throws -> Bool {
        try await backend.voiceHeartbeat(id)
    }

    func endVoiceInterview(_ id: VoiceSessionID, reason: VoiceEndReason, transcript: [TranscriptTurn], textFallbackUsed: Bool, usage: VoiceUsage?) async throws -> Double {
        try await backend.endVoiceInterview(id, reason: reason, transcript: transcript, textFallbackUsed: textFallbackUsed, usage: usage)
    }
}

/// How a call ended, handed to the screen that follows it.
struct CallResult: Equatable, Sendable {
    let sessionId: VoiceSessionID?
    let transcript: [TranscriptTurn]
    let reason: CallEndReason
    let seconds: Int
    let textFallbackUsed: Bool
    /// The server stored the transcript; the analysis can start.
    let saved: Bool
}

/// One real-time voice interview: microphone permission, the realtime
/// transport, live captions, the clock and its time cues, heartbeats, and the
/// hand-off of the transcript to Convex however the call ends. A port of the
/// web's `useVoiceInterviewCall` (app/src/hooks/use-voice-interview-call.ts),
/// plus what a phone adds: backgrounding, audio interruptions (a phone call)
/// and a cap on how long a lost connection may try to come back.
///
/// Billing is the server's (wall clock from mint to `end`), so every way out
/// of a live call goes through `finish`, which calls `voiceInterviews.end`.
@MainActor
@Observable
final class VoiceCallController {
    enum Status: Equatable {
        case idle, micDenied, connecting, live, reconnecting, ending, ended, failed
    }

    enum InterviewerState: Equatable {
        case listening, thinking, speaking
    }

    static let heartbeatSeconds: TimeInterval = 20
    /// After the interviewer's audio is generated, playback still needs a moment.
    static let afterAudioDoneSeconds: TimeInterval = 1.5
    static let afterPlaybackStoppedSeconds: TimeInterval = 0.3
    static let interviewerEndCapSeconds: TimeInterval = 8
    /// Room for the goodbye the client asks for after a silent `end_interview`.
    static let silentEndCapSeconds: TimeInterval = 15
    /// A quick trip to another app keeps the call; longer ends it (the microphone
    /// stops in the background and the minutes would keep counting).
    static let backgroundGraceSeconds: TimeInterval = 10
    /// A lost connection that has not come back by then ends the call.
    static let reconnectGraceSeconds: TimeInterval = 15
    /// Attempts at saving the call (`end`) before giving up.
    static let endAttempts = 3
    /// ConvexMobile queues a mutation while offline and never fails it: each save
    /// attempt gives up after this long, so the screen never waits on "ending" forever.
    static let endTimeoutSeconds: TimeInterval = 8

    // MARK: Observable state

    private(set) var status = Status.idle
    private(set) var error: CallErrorCode?
    private(set) var captions = Captions()
    private(set) var elapsedSeconds = 0
    private(set) var plannedSeconds: Double = 0
    private(set) var reservedSeconds: Double = 0
    private(set) var muted = false
    private(set) var textOnly = false
    private(set) var interviewerState = InterviewerState.listening
    private(set) var sessionId: VoiceSessionID?

    var isConnected: Bool { status == .live || status == .reconnecting }

    /// Called once per call, when it has ended for any reason.
    var onEnded: ((CallResult) -> Void)?
    /// A candidate answer is final (transcribed or typed): the live coach may react.
    var onCandidateTurn: ((CandidateTurnContext, VoiceSessionID) -> Void)?
    /// The call was given up before the interview started (cancel, backgrounding,
    /// an interruption while connecting): the screen goes back to the setup.
    var onCancelled: (() -> Void)?
    /// Begins background time for a request that must outlive the screen; returns
    /// the closure that ends it (`UIApplication.beginBackgroundTask` in the app).
    var keepAlive: (() -> (() -> Void))?

    // MARK: Dependencies

    private let services: VoiceCallServices
    private let makeTransport: () -> RealtimeTransport
    private let scheduler: CallScheduler
    private let microphone: MicrophoneAccess

    // MARK: Call state

    private var transport: RealtimeTransport?
    private var config: VoiceCallConfig?
    private var attempt = 0
    private var liveAt: Date?
    private var opened = false
    private var schedule: [RealtimeProtocol.ScheduledCue] = []
    private var sentCues: Set<RealtimeProtocol.TimeCue> = []
    private var usage = RealtimeProtocol.emptyUsage
    private var textFallbackUsed = false
    private var endRequested = false
    /// Hangs up shortly after the audio was generated, in case it never plays.
    private var audioDoneTimer: CallTimer?
    private var playbackActive = false
    private var clock: CallTimer?
    private var heartbeat: CallTimer?
    private var endTimers: [CallTimer] = []
    private var backgroundTimer: CallTimer?
    private var reconnectTimer: CallTimer?

    /// Nil `scheduler` / `microphone`: the real clock and the system permission.
    init(services: VoiceCallServices, makeTransport: @escaping () -> RealtimeTransport, scheduler: CallScheduler? = nil, microphone: MicrophoneAccess? = nil) {
        self.services = services
        self.makeTransport = makeTransport
        self.scheduler = scheduler ?? LiveCallScheduler()
        self.microphone = microphone ?? SystemMicrophoneAccess()
    }

    // MARK: Commands

    /// Starts a call (from idle, after a blocked microphone, a failure or a finished call).
    func start(_ config: VoiceCallConfig, textOnly: Bool = false) async {
        guard [.idle, .micDenied, .failed, .ended].contains(status) else { return }
        attempt += 1
        let current = attempt
        func stale() -> Bool { current != attempt }

        self.config = config
        sessionId = nil
        opened = false
        liveAt = nil
        endRequested = false
        playbackActive = false
        sentCues = []
        usage = RealtimeProtocol.emptyUsage
        captions = Captions()
        textFallbackUsed = textOnly
        elapsedSeconds = 0
        error = nil
        muted = false
        self.textOnly = textOnly
        interviewerState = .listening
        status = .connecting

        if !textOnly {
            let granted = await microphone.requestAccess()
            if stale() { return }
            guard granted else {
                status = .micDenied
                return
            }
        }

        let transport = makeTransport()
        self.transport = transport
        transport.onEvent = { [weak self, weak transport] event in
            guard let self, let transport, self.transport === transport else { return }
            self.handle(event)
        }

        var minted: VoiceSessionID?
        do {
            let offer = try await transport.createOffer(microphone: !textOnly)
            if stale() { return }
            let started = try await services.startVoiceInterview(config.request(sdp: offer))
            minted = started.sessionId
            if stale() {
                // Left while the call was being minted: the server already marked it live.
                release(.user, minted)
                return
            }
            sessionId = minted
            reservedSeconds = started.reservedSeconds
            plannedSeconds = started.plannedSeconds
            schedule = RealtimeProtocol.scheduleTimeCues(plannedSeconds: started.plannedSeconds)
            try await transport.acceptAnswer(started.sdp)
        } catch let failure as WebAPIError {
            if stale() { return }
            teardown()
            error = CallErrorCode(failure)
            status = .failed
        } catch {
            if stale() { return }
            teardown()
            release(.error, minted)
            self.error = .connectionFailed
            status = .failed
        }
    }

    /// Leaves before the interview started (still connecting or blocked microphone).
    func cancel() {
        attempt += 1
        teardown()
        release(.user, sessionId)
        sessionId = nil
        status = .idle
        onCancelled?()
    }

    /// The candidate hangs up.
    func end() {
        Task { await finish(.user) }
    }

    /// The screen goes away: end a live call, release one still connecting.
    func leave() {
        if status == .connecting || status == .micDenied {
            cancel()
        } else {
            end()
        }
    }

    func toggleMute() {
        guard !textOnly, let transport else { return }
        muted.toggle()
        transport.setMicrophoneEnabled(!muted)
    }

    /// Sends a typed answer; false when the call is not live.
    @discardableResult
    func sendTyped(_ text: String) -> Bool {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, isConnected, let transport else { return false }
        let id = RealtimeProtocol.typedItemId()
        let events = RealtimeProtocol.typedAnswerEvents(clean, itemId: id)
        guard let first = events.first, transport.send(first) else { return false }
        for event in events.dropFirst() { transport.send(event) }
        captions.addTyped(id: id, text: clean)
        interviewerState = .thinking
        emitCandidateTurn(id)
        textFallbackUsed = true
        return true
    }

    // MARK: System events

    func didEnterBackground() {
        switch status {
        case .connecting, .micDenied:
            cancel()
        case .live, .reconnecting:
            backgroundTimer?.cancel()
            backgroundTimer = scheduler.after(Self.backgroundGraceSeconds) { [weak self] in
                Task { await self?.finish(.user) }
            }
        default:
            break
        }
    }

    func willEnterForeground() {
        backgroundTimer?.cancel()
        backgroundTimer = nil
    }

    /// The audio session was taken (a phone or FaceTime call, Siri): the
    /// candidate cannot be heard, so the call ends and the minutes stop.
    func audioInterrupted() {
        if status == .connecting { cancel() } else { end() }
    }

    // MARK: Ending

    /// Settles the call with the server and hands the result over. Every end
    /// of a live call comes through here, exactly once.
    func finish(_ reason: CallEndReason) async {
        guard isConnected else { return }
        status = .ending
        let seconds = Int(elapsedNow().rounded())
        let transcript = captions.transcript
        let sessionId = self.sessionId
        let usage = self.usage
        teardown()

        var saved = false
        if let sessionId {
            let save = PendingSave(
                id: sessionId, reason: reason.serverReason, transcript: transcript, textFallbackUsed: textFallbackUsed,
                usage: RealtimeProtocol.hasUsage(usage) ? usage : nil
            )
            pendingSave = save
            saved = await store(save)
        }
        status = .ended
        onEnded?(CallResult(sessionId: sessionId, transcript: transcript, reason: reason, seconds: seconds, textFallbackUsed: textFallbackUsed, saved: saved))
    }

    /// What `end` must store; kept until it succeeds so the end screen can retry.
    private struct PendingSave {
        let id: VoiceSessionID
        let reason: VoiceEndReason
        let transcript: [TranscriptTurn]
        let textFallbackUsed: Bool
        let usage: VoiceUsage?
    }

    private var pendingSave: PendingSave?

    /// Saves the last call again (the server accepts a late transcript for 30
    /// minutes after it ended the call). True once stored.
    func retrySave() async -> Bool {
        guard let save = pendingSave else { return false }
        return await store(save)
    }

    private func store(_ save: PendingSave) async -> Bool {
        for attempt in 1...Self.endAttempts {
            if await endOnce(save) {
                pendingSave = nil
                return true
            }
            if attempt < Self.endAttempts { await scheduler.sleep(Double(attempt) * 2) }
        }
        return false
    }

    /// One `end` call, given up after `endTimeoutSeconds`.
    private func endOnce(_ save: PendingSave) async -> Bool {
        let services = services
        let outcome = SaveOutcome()
        return await withCheckedContinuation { continuation in
            outcome.continuation = continuation
            let timeout = scheduler.after(Self.endTimeoutSeconds) { outcome.resolve(false) }
            Task { @MainActor in
                let stored = (try? await services.endVoiceInterview(
                    save.id, reason: save.reason, transcript: save.transcript, textFallbackUsed: save.textFallbackUsed, usage: save.usage
                )) != nil
                timeout.cancel()
                outcome.resolve(stored)
            }
        }
    }

    // MARK: Server events

    private func handle(_ event: RealtimeTransportEvent) {
        switch event {
        case .message(let message):
            handleServerEvent(message)
        case .connection(let state):
            switch state {
            case .disconnected where status == .live:
                status = .reconnecting
                reconnectTimer?.cancel()
                reconnectTimer = scheduler.after(Self.reconnectGraceSeconds) { [weak self] in
                    guard let self, self.status == .reconnecting else { return }
                    Task { await self.finish(.error) }
                }
            case .connected where status == .reconnecting:
                reconnectTimer?.cancel()
                reconnectTimer = nil
                status = .live
            case .failed, .closed:
                serverHungUp()
            default:
                break
            }
        case .channelClosed:
            serverHungUp()
        }
    }

    private func handleServerEvent(_ event: JSONValue) {
        switch event["type"]?.stringValue {
        case "session.created":
            goLive()
        case "response.done":
            usage = RealtimeProtocol.addResponseUsage(usage, event)
            // A response without audio (a tool call) never starts playback.
            if !playbackActive { interviewerState = .listening }
            guard let request = RealtimeProtocol.endOfInterviewRequest(event), !endRequested else { return }
            if !request.spoke, !request.callId.isEmpty, let config {
                // A silent end_interview: ask for the spoken goodbye first.
                for next in RealtimeProtocol.goodbyeEvents(callId: request.callId, language: config.language) { transport?.send(next) }
                endRequested = true
                finishAfter(Self.silentEndCapSeconds, .interviewer)
                return
            }
            scheduleInterviewerEnd()
        case "input_audio_buffer.committed":
            interviewerState = .thinking
        case "response.created":
            if !playbackActive { interviewerState = .thinking }
        case "output_audio_buffer.started":
            playbackActive = true
            interviewerState = .speaking
            // It does play: wait for it to stop instead.
            audioDoneTimer?.cancel()
            audioDoneTimer = nil
        case "output_audio_buffer.stopped":
            playbackActive = false
            interviewerState = .listening
            if endRequested { finishAfter(Self.afterPlaybackStoppedSeconds, .interviewer) }
        case "response.output_audio.done":
            // Generated, not heard: while it plays, `output_audio_buffer.stopped` decides.
            if endRequested { finishAfterSilentAudio() }
        case "conversation.item.input_audio_transcription.completed":
            captions.apply(event)
            if let id = event["item_id"]?.stringValue { emitCandidateTurn(id) }
        default:
            captions.apply(event)
        }
    }

    private func goLive() {
        guard !opened, let config else { return }
        opened = true
        for event in RealtimeProtocol.openingEvents(config.language) { transport?.send(event) }
        liveAt = scheduler.now
        status = .live
        clock = scheduler.every(1) { [weak self] in self?.tick() }
        if let sessionId {
            heartbeat = scheduler.every(Self.heartbeatSeconds) { [weak self] in
                Task { await self?.sendHeartbeat(sessionId) }
            }
        }
    }

    private func tick() {
        let elapsed = elapsedNow()
        elapsedSeconds = Int(elapsed.rounded(.down))
        for cue in RealtimeProtocol.dueTimeCues(schedule, elapsedSeconds: elapsed, sent: sentCues) {
            if transport?.send(RealtimeProtocol.timeCueEvent(cue)) == true { sentCues.insert(cue) }
        }
        // The server hangs up past the reservation; do it first so the transcript is saved.
        if reservedSeconds > 0, elapsed >= reservedSeconds {
            Task { await finish(.limit) }
        }
    }

    private func sendHeartbeat(_ id: VoiceSessionID) async {
        guard isConnected, id == sessionId else { return }
        // `false`: the server already ended the call (limit, watchdog, replaced).
        if let live = try? await services.voiceHeartbeat(id), !live, id == sessionId {
            serverHungUp()
        }
    }

    private func serverHungUp() {
        switch status {
        case .connecting:
            let minted = sessionId
            teardown()
            release(.error, minted)
            error = .connectionFailed
            status = .failed
        case .live, .reconnecting:
            let reason = RealtimeProtocol.serverHangupReason(elapsedSeconds: elapsedNow(), reservedSeconds: reservedSeconds)
            Task { await finish(reason) }
        default:
            break
        }
    }

    /// The interviewer called `end_interview`: hang up once the goodbye was heard.
    private func scheduleInterviewerEnd() {
        guard !endRequested else { return }
        endRequested = true
        finishAfter(Self.interviewerEndCapSeconds, .interviewer)
        finishAfterSilentAudio()
    }

    private func finishAfterSilentAudio() {
        guard !playbackActive else { return }
        audioDoneTimer?.cancel()
        audioDoneTimer = scheduler.after(Self.afterAudioDoneSeconds) { [weak self] in
            Task { await self?.finish(.interviewer) }
        }
    }

    private func finishAfter(_ seconds: TimeInterval, _ reason: CallEndReason) {
        endTimers.append(scheduler.after(seconds) { [weak self] in
            Task { await self?.finish(reason) }
        })
    }

    private func emitCandidateTurn(_ itemId: String) {
        guard let sessionId, let context = captions.candidateTurnContext(itemId), !context.answer.isEmpty else { return }
        onCandidateTurn?(context, sessionId)
    }

    // MARK: Plumbing

    private func elapsedNow() -> Double {
        guard let liveAt else { return 0 }
        return max(0, scheduler.now.timeIntervalSince(liveAt))
    }

    /// Ends a session before the interview starts, so its reservation stops
    /// counting. Takes the id explicitly: a stale attempt must never release the current call.
    private func release(_ reason: VoiceEndReason, _ id: VoiceSessionID?) {
        guard let id else { return }
        let services = services
        // The release often happens on the way to the background: ask the system for time to send it.
        let done = keepAlive?()
        Task {
            _ = try? await services.endVoiceInterview(id, reason: reason, transcript: [], textFallbackUsed: false, usage: nil)
            done?()
        }
    }

    private func teardown() {
        for timer in endTimers { timer.cancel() }
        endTimers = []
        audioDoneTimer?.cancel()
        audioDoneTimer = nil
        clock?.cancel()
        heartbeat?.cancel()
        backgroundTimer?.cancel()
        reconnectTimer?.cancel()
        clock = nil
        heartbeat = nil
        backgroundTimer = nil
        reconnectTimer = nil
        transport?.onEvent = nil
        transport?.close()
        transport = nil
    }
}

/// Resolves one save attempt exactly once: by the server's answer or by the timeout.
private final class SaveOutcome: @unchecked Sendable {
    var continuation: CheckedContinuation<Bool, Never>?

    func resolve(_ stored: Bool) {
        continuation?.resume(returning: stored)
        continuation = nil
    }
}
