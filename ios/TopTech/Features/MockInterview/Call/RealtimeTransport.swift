import AVFoundation
import Foundation

/// State of the media connection, as `RTCPeerConnection.connectionState` reports it.
enum RealtimeConnectionState: Equatable, Sendable {
    case connecting, connected, disconnected, failed, closed
}

enum RealtimeTransportEvent: Equatable, Sendable {
    /// A JSON event on the `oai-events` data channel.
    case message(JSONValue)
    case connection(RealtimeConnectionState)
    /// The data channel closed (the server hung up).
    case channelClosed
}

/// The realtime call's media and event channel. `WebRTCTransport` is the live
/// one; `MockRealtimeTransport` plays a scripted interviewer for the mock
/// backend and UI tests, and unit tests use their own fake. Events arrive on
/// the main actor, in order.
@MainActor
protocol RealtimeTransport: AnyObject {
    var onEvent: ((RealtimeTransportEvent) -> Void)? { get set }
    /// Builds the peer connection (microphone track, or receive-only audio), the
    /// `oai-events` data channel and the SDP offer once ICE gathering is done.
    func createOffer(microphone: Bool) async throws -> String
    /// Applies the SDP answer the session route returned.
    func acceptAnswer(_ sdp: String) async throws
    /// Sends one event on the data channel; false when it is not open.
    @discardableResult
    func send(_ event: JSONValue) -> Bool
    func setMicrophoneEnabled(_ enabled: Bool)
    /// Stops the microphone and closes every connection. Safe to call twice.
    func close()
}

/// Microphone permission (`NSMicrophoneUsageDescription`).
@MainActor
protocol MicrophoneAccess {
    func requestAccess() async -> Bool
}

struct SystemMicrophoneAccess: MicrophoneAccess {
    func requestAccess() async -> Bool {
        await AVAudioApplication.requestRecordPermission()
    }
}

struct GrantedMicrophoneAccess: MicrophoneAccess {
    func requestAccess() async -> Bool { true }
}

// MARK: - Clock and timers

/// A cancellable timer from `CallScheduler`.
@MainActor
protocol CallTimer: AnyObject {
    func cancel()
}

/// Time for the call: the clock, repeating timers (clock tick, heartbeat) and
/// one-shot delays (hang-up after the goodbye). Tests drive it by hand.
@MainActor
protocol CallScheduler: AnyObject {
    var now: Date { get }
    func every(_ seconds: TimeInterval, _ action: @escaping @MainActor () -> Void) -> CallTimer
    func after(_ seconds: TimeInterval, _ action: @escaping @MainActor () -> Void) -> CallTimer
    func sleep(_ seconds: TimeInterval) async
}

@MainActor
final class LiveCallScheduler: CallScheduler {
    private final class TaskTimer: CallTimer {
        let task: Task<Void, Never>
        init(_ task: Task<Void, Never>) { self.task = task }
        func cancel() { task.cancel() }
    }

    var now: Date { Date() }

    func every(_ seconds: TimeInterval, _ action: @escaping @MainActor () -> Void) -> CallTimer {
        TaskTimer(Task { @MainActor in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(seconds))
                if Task.isCancelled { break }
                action()
            }
        })
    }

    func after(_ seconds: TimeInterval, _ action: @escaping @MainActor () -> Void) -> CallTimer {
        TaskTimer(Task { @MainActor in
            try? await Task.sleep(for: .seconds(seconds))
            if !Task.isCancelled { action() }
        })
    }

    func sleep(_ seconds: TimeInterval) async {
        try? await Task.sleep(for: .seconds(seconds))
    }
}

// MARK: - Mock transport

/// A scripted interviewer over the same event protocol as OpenAI Realtime, for
/// the mock backend (`-UITestMockBackend`, previews): no WebRTC, no network.
/// Each `response.create` gets the next question, spoken as transcript deltas.
@MainActor
final class MockRealtimeTransport: RealtimeTransport {
    var onEvent: ((RealtimeTransportEvent) -> Void)?
    private var open = false
    private var responses = 0
    private var lastItemId: String?
    private var script: Task<Void, Never>?

    private let questions = [
        "Hola, soy Marina. Gracias por venir. Para empezar, cuéntame quién eres y qué te trae a este puesto.",
        "Háblame de un proyecto del que estés orgulloso. ¿Qué parte fue tuya y qué cambió gracias a ti?",
        "Última pregunta: ¿cómo decides entre entregar rápido y hacerlo bien?",
    ]

    func createOffer(microphone: Bool) async throws -> String { "v=0\r\no=- mock\r\n" }

    func acceptAnswer(_ sdp: String) async throws {
        open = true
        emit(.connection(.connected))
        emit(.message(.object(["type": .string("session.created")])))
    }

    func send(_ event: JSONValue) -> Bool {
        guard open else { return false }
        switch event["type"]?.stringValue {
        case "conversation.item.create":
            if let item = event["item"], item["role"]?.stringValue == "user", let id = item["id"]?.stringValue {
                emit(.message(.object(["type": .string("conversation.item.added"), "previous_item_id": lastItemId.map(JSONValue.string) ?? .null, "item": item])))
                lastItemId = id
            }
        case "response.create":
            speakNext()
        default:
            break
        }
        return true
    }

    func setMicrophoneEnabled(_ enabled: Bool) {}

    func close() {
        open = false
        script?.cancel()
        script = nil
    }

    private func speakNext() {
        guard responses < questions.count else { return }
        let text = questions[responses]
        responses += 1
        let id = "mock_item_\(responses)"
        let previous = lastItemId
        lastItemId = id
        script?.cancel()
        script = Task { @MainActor [weak self] in
            guard let self else { return }
            emit(.message(.object(["type": .string("response.created")])))
            emit(.message(.object([
                "type": .string("conversation.item.added"),
                "previous_item_id": previous.map(JSONValue.string) ?? .null,
                "item": .object(["id": .string(id), "type": .string("message"), "role": .string("assistant"), "content": .array([])]),
            ])))
            emit(.message(.object(["type": .string("output_audio_buffer.started")])))
            for word in text.split(separator: " ") {
                try? await Task.sleep(for: .milliseconds(40))
                guard !Task.isCancelled, open else { return }
                emit(.message(.object(["type": .string("response.output_audio_transcript.delta"), "item_id": .string(id), "delta": .string("\(word) ")])))
            }
            emit(.message(.object(["type": .string("response.output_audio_transcript.done"), "item_id": .string(id), "transcript": .string(text)])))
            emit(.message(.object(["type": .string("output_audio_buffer.stopped")])))
            emit(.message(.object(["type": .string("response.done"), "response": .object(["output": .array([])])])))
        }
    }

    private func emit(_ event: RealtimeTransportEvent) {
        onEvent?(event)
    }
}
