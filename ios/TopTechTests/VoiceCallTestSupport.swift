import Foundation
@testable import TopTech

/// A clock moved by hand: `advance(by:)` fires due timers in time order.
@MainActor
final class ManualScheduler: CallScheduler {
    private final class ManualTimer: CallTimer {
        var fireAt: Date
        let interval: TimeInterval?
        let action: @MainActor () -> Void
        var cancelled = false

        init(fireAt: Date, interval: TimeInterval?, action: @escaping @MainActor () -> Void) {
            self.fireAt = fireAt
            self.interval = interval
            self.action = action
        }

        func cancel() { cancelled = true }
    }

    private(set) var now = Date(timeIntervalSince1970: 1_000_000)
    private var timers: [ManualTimer] = []
    private(set) var sleeps: [TimeInterval] = []

    func every(_ seconds: TimeInterval, _ action: @escaping @MainActor () -> Void) -> CallTimer {
        add(ManualTimer(fireAt: now.addingTimeInterval(seconds), interval: seconds, action: action))
    }

    func after(_ seconds: TimeInterval, _ action: @escaping @MainActor () -> Void) -> CallTimer {
        add(ManualTimer(fireAt: now.addingTimeInterval(seconds), interval: nil, action: action))
    }

    func sleep(_ seconds: TimeInterval) async {
        sleeps.append(seconds)
    }

    func advance(by seconds: TimeInterval) {
        let end = now.addingTimeInterval(seconds)
        while let next = timers.filter({ !$0.cancelled && $0.fireAt <= end }).min(by: { $0.fireAt < $1.fireAt }) {
            now = next.fireAt
            if let interval = next.interval {
                next.fireAt = next.fireAt.addingTimeInterval(interval)
            } else {
                next.cancelled = true
            }
            next.action()
        }
        now = end
    }

    private func add(_ timer: ManualTimer) -> CallTimer {
        timers.append(timer)
        return timer
    }
}

/// Records what the call sends and lets a test play server events.
@MainActor
final class FakeTransport: RealtimeTransport {
    var onEvent: ((RealtimeTransportEvent) -> Void)?
    private(set) var offeredMicrophone: Bool?
    private(set) var answer: String?
    private(set) var sent: [JSONValue] = []
    private(set) var microphoneEnabled = true
    private(set) var closed = false

    func createOffer(microphone: Bool) async throws -> String {
        offeredMicrophone = microphone
        return "offer-sdp"
    }

    func acceptAnswer(_ sdp: String) async throws {
        answer = sdp
    }

    func send(_ event: JSONValue) -> Bool {
        guard !closed else { return false }
        sent.append(event)
        return true
    }

    func setMicrophoneEnabled(_ enabled: Bool) {
        microphoneEnabled = enabled
    }

    func close() {
        closed = true
    }

    func emit(_ type: String, _ fields: [String: JSONValue] = [:]) {
        var object = fields
        object["type"] = .string(type)
        onEvent?(.message(.object(object)))
    }

    func emit(_ event: RealtimeTransportEvent) {
        onEvent?(event)
    }

    var sentTypes: [String] { sent.compactMap { $0["type"]?.stringValue } }

    /// Texts of the system and user items sent.
    var sentTexts: [String] {
        sent.compactMap { jsonArray($0["item"]?["content"])?.first?["text"]?.stringValue }
    }
}

@MainActor
final class FakeVoiceServices: VoiceCallServices {
    struct End: Equatable {
        let id: VoiceSessionID
        let reason: VoiceEndReason
        let transcript: [TranscriptTurn]
        let textFallbackUsed: Bool
        let usage: VoiceUsage?
    }

    var start: Result<VoiceSessionStart, Error> = .success(VoiceSessionStart(sessionId: "kv1session", sdp: "answer-sdp", reservedSeconds: 1020, plannedSeconds: 900))
    var heartbeatLive = true
    /// The next `end` calls that fail before one succeeds.
    var endFailures = 0
    /// `end` never answers (offline, queued by ConvexMobile).
    var endHangs = false
    private(set) var requests: [VoiceSessionRequest] = []
    private(set) var heartbeats: [VoiceSessionID] = []
    private(set) var ends: [End] = []
    private(set) var endAttempts = 0

    func startVoiceInterview(_ request: VoiceSessionRequest) async throws -> VoiceSessionStart {
        requests.append(request)
        return try start.get()
    }

    func voiceHeartbeat(_ id: VoiceSessionID) async throws -> Bool {
        heartbeats.append(id)
        return heartbeatLive
    }

    func endVoiceInterview(_ id: VoiceSessionID, reason: VoiceEndReason, transcript: [TranscriptTurn], textFallbackUsed: Bool, usage: VoiceUsage?) async throws -> Double {
        endAttempts += 1
        // Offline, ConvexMobile queues the mutation and never answers.
        if endHangs {
            try await Task.sleep(for: .seconds(3600))
        }
        if endFailures > 0 {
            endFailures -= 1
            throw BackendError.network(message: "offline")
        }
        ends.append(End(id: id, reason: reason, transcript: transcript, textFallbackUsed: textFallbackUsed, usage: usage))
        return 60
    }
}

struct DeniedMicrophone: MicrophoneAccess {
    func requestAccess() async -> Bool { false }
}

/// Lets the tasks the controller spawned (finish, release, heartbeat) run.
@MainActor
func settle() async {
    for _ in 0..<50 { await Task.yield() }
}

extension VoiceCallConfig {
    static let sample = VoiceCallConfig(
        company: .general, companyName: "Glovo", role: "Product Engineer", seniority: .senior, interviewType: .behavioral,
        durationMinutes: 15, language: .es, jobApplicationId: "kd7job", cv: .roast("k57roast"), liveFeedback: false
    )
}
