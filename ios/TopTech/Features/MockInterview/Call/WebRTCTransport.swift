import AVFoundation
import Foundation
import WebRTC

/// The live realtime call over WebRTC (stasel/WebRTC, Google's WebRTC built
/// unmodified, BSD-3-Clause). It does what the web's
/// `use-voice-interview-call.ts` does with the browser's `RTCPeerConnection`:
/// one audio track (or a receive-only transceiver when answering in text), the
/// `oai-events` data channel, an offer sent once ICE gathering finishes (at most
/// 5 s), then the SDP answer from `/api/mock-interview/voice/session`. No ICE
/// servers, like the browser's `new RTCPeerConnection()`.
///
/// Audio: `.playAndRecord` + `.voiceChat` (echo cancellation and noise
/// suppression of the voice-processing unit), speaker by default, Bluetooth
/// headsets allowed.
@MainActor
final class WebRTCTransport: RealtimeTransport {
    enum TransportError: Error {
        case setup, offer
    }

    var onEvent: ((RealtimeTransportEvent) -> Void)?

    private static let iceGatheringTimeout: TimeInterval = 5

    private static let factory: RTCPeerConnectionFactory = {
        _ = RTCInitializeSSL()
        let audio = RTCAudioSessionConfiguration.webRTC()
        audio.category = AVAudioSession.Category.playAndRecord.rawValue
        audio.mode = AVAudioSession.Mode.voiceChat.rawValue
        audio.categoryOptions = [.allowBluetoothHFP, .defaultToSpeaker]
        RTCAudioSessionConfiguration.setWebRTC(audio)
        return RTCPeerConnectionFactory(encoderFactory: RTCDefaultVideoEncoderFactory(), decoderFactory: RTCDefaultVideoDecoderFactory())
    }()

    private var peer: RTCPeerConnection?
    private var channel: RTCDataChannel?
    private var microphone: RTCAudioTrack?
    private lazy var relay = DelegateRelay { [weak self] event in self?.onEvent?(event) }

    func createOffer(microphone useMicrophone: Bool) async throws -> String {
        let configuration = RTCConfiguration()
        configuration.sdpSemantics = .unifiedPlan
        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        let created: RTCPeerConnection? = Self.factory.peerConnection(with: configuration, constraints: constraints, delegate: relay)
        guard let peer = created else { throw TransportError.setup }
        self.peer = peer

        if useMicrophone {
            let source = Self.factory.audioSource(with: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil))
            let track = Self.factory.audioTrack(with: source, trackId: "candidate")
            _ = peer.add(track, streamIds: ["candidate"])
            microphone = track
        } else {
            // No microphone: still receive the interviewer's voice.
            let receiveOnly = RTCRtpTransceiverInit()
            receiveOnly.direction = .recvOnly
            _ = peer.addTransceiver(of: .audio, init: receiveOnly)
        }

        let opened: RTCDataChannel? = peer.dataChannel(forLabel: "oai-events", configuration: RTCDataChannelConfiguration())
        guard let channel = opened else { throw TransportError.setup }
        channel.delegate = relay
        self.channel = channel

        let offer: RTCSessionDescription = try await withCheckedThrowingContinuation { continuation in
            peer.offer(for: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)) { sdp, error in
                if let sdp {
                    continuation.resume(returning: sdp)
                } else {
                    continuation.resume(throwing: error ?? TransportError.offer)
                }
            }
        }
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            peer.setLocalDescription(offer) { error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume() }
            }
        }
        // The offer carries every candidate (no trickle ICE), like the web.
        let deadline = Date().addingTimeInterval(Self.iceGatheringTimeout)
        while peer.iceGatheringState != .complete, Date() < deadline {
            try await Task.sleep(for: .milliseconds(100))
        }
        return peer.localDescription?.sdp ?? offer.sdp
    }

    func acceptAnswer(_ sdp: String) async throws {
        guard let peer else { throw TransportError.setup }
        let answer = RTCSessionDescription(type: .answer, sdp: sdp)
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            peer.setRemoteDescription(answer) { error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume() }
            }
        }
    }

    func send(_ event: JSONValue) -> Bool {
        guard let channel, channel.readyState == .open, let data = try? JSONEncoder().encode(event) else { return false }
        return channel.sendData(RTCDataBuffer(data: data, isBinary: false))
    }

    func setMicrophoneEnabled(_ enabled: Bool) {
        microphone?.isEnabled = enabled
    }

    func close() {
        onEvent = nil
        channel?.delegate = nil
        channel?.close()
        channel = nil
        microphone?.isEnabled = false
        microphone = nil
        peer?.close()
        peer = nil
    }
}

/// WebRTC calls its delegates on its own threads; this hands every event to the
/// main actor in arrival order (a serial `DispatchQueue.main` hop keeps FIFO).
private final class DelegateRelay: NSObject, RTCPeerConnectionDelegate, RTCDataChannelDelegate {
    private let deliver: @MainActor (RealtimeTransportEvent) -> Void

    init(deliver: @escaping @MainActor (RealtimeTransportEvent) -> Void) {
        self.deliver = deliver
    }

    private func emit(_ event: RealtimeTransportEvent) {
        let deliver = deliver
        DispatchQueue.main.async {
            MainActor.assumeIsolated { deliver(event) }
        }
    }

    // MARK: RTCPeerConnectionDelegate

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCPeerConnectionState) {
        switch newState {
        case .connecting: emit(.connection(.connecting))
        case .connected: emit(.connection(.connected))
        case .disconnected: emit(.connection(.disconnected))
        case .failed: emit(.connection(.failed))
        case .closed: emit(.connection(.closed))
        default: break
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}

    // MARK: RTCDataChannelDelegate

    func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
        if dataChannel.readyState == .closed { emit(.channelClosed) }
    }

    func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        // Malformed frames are ignored, like the web.
        guard let event = try? JSONDecoder().decode(JSONValue.self, from: buffer.data) else { return }
        emit(.message(event))
    }
}
