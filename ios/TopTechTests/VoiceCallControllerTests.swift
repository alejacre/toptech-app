import XCTest
@testable import TopTech

/// The call's state machine: connect, heartbeats, the minute limit, the ways a
/// call ends (user, interviewer, server, interruption, background, lost
/// network) and that every end of a live call reaches `voiceInterviews.end`.
@MainActor
final class VoiceCallControllerTests: XCTestCase {
    private var services: FakeVoiceServices!
    private var transport: FakeTransport!
    private var scheduler: ManualScheduler!
    private var results: [CallResult] = []

    override func setUp() async throws {
        services = FakeVoiceServices()
        transport = FakeTransport()
        scheduler = ManualScheduler()
        results = []
    }

    private func makeController(microphone: MicrophoneAccess? = nil) -> VoiceCallController {
        let transport = transport!
        let controller = VoiceCallController(services: services, makeTransport: { transport }, scheduler: scheduler, microphone: microphone ?? GrantedMicrophoneAccess())
        controller.onEnded = { [weak self] in self?.results.append($0) }
        return controller
    }

    /// A call that reached `session.created`.
    private func liveCall() async -> VoiceCallController {
        let controller = makeController()
        await controller.start(.sample)
        transport.emit("session.created")
        return controller
    }

    // MARK: Connect

    func testConnectsWithTheOfferAndGoesLiveWhenTheSessionIsCreated() async throws {
        let controller = makeController()
        await controller.start(.sample)

        XCTAssertEqual(controller.status, .connecting)
        let request = try XCTUnwrap(services.requests.first)
        XCTAssertEqual(request.sdp, "offer-sdp")
        XCTAssertEqual(request.company, .general)
        XCTAssertEqual(request.companyName, "Glovo")
        XCTAssertEqual(request.durationMinutes, 15)
        XCTAssertEqual(request.cv, VoiceSessionRequest.CV(kind: "roast", id: "k57roast"))
        XCTAssertEqual(transport.offeredMicrophone, true)
        XCTAssertEqual(transport.answer, "answer-sdp")
        XCTAssertEqual(controller.sessionId, "kv1session")
        XCTAssertTrue(transport.sent.isEmpty, "nothing is sent before the session exists")

        transport.emit("session.created")

        XCTAssertEqual(controller.status, .live)
        XCTAssertEqual(transport.sentTypes, ["conversation.item.create", "response.create"])
        XCTAssertEqual(transport.sent.first?["item"]?["role"]?.stringValue, "system")
        XCTAssertTrue(transport.sentTexts.first?.hasPrefix("Empieza ya la entrevista en español") == true)
    }

    func testABlockedMicrophoneStopsBeforeAnyReservationAndTextModeConnectsWithoutIt() async throws {
        let controller = makeController(microphone: DeniedMicrophone())
        await controller.start(.sample)

        XCTAssertEqual(controller.status, .micDenied)
        XCTAssertTrue(services.requests.isEmpty)

        await controller.start(.sample, textOnly: true)
        transport.emit("session.created")

        XCTAssertEqual(controller.status, .live)
        XCTAssertEqual(transport.offeredMicrophone, false)
        XCTAssertTrue(controller.textOnly)
    }

    func testRouteErrorsMapToTheirCodeAndHoldNoSession() async throws {
        let cases: [(WebAPIError, CallErrorCode)] = [
            (.noMinutes, .noMinutes), (.planLimit, .planLimit), (.rateLimited, .rateLimited),
            (.unauthorized, .unauthorized), (.unavailable(code: "REALTIME_UNAVAILABLE"), .realtimeUnavailable),
            (.server(status: 500, message: nil), .realtimeUnavailable), (.network(.notConnectedToInternet), .connectionFailed),
        ]
        for (failure, code) in cases {
            transport = FakeTransport()
            services.start = .failure(failure)
            let controller = makeController()
            await controller.start(.sample)
            XCTAssertEqual(controller.status, .failed, "\(failure)")
            XCTAssertEqual(controller.error, code, "\(failure)")
            XCTAssertTrue(transport.closed)
        }
        await settle()
        XCTAssertTrue(services.ends.isEmpty, "a refused start never minted a session")
    }

    func testServerHangingUpWhileConnectingReleasesTheMintedSession() async throws {
        let controller = makeController()
        await controller.start(.sample)

        transport.emit(.channelClosed)
        await settle()

        XCTAssertEqual(controller.status, .failed)
        XCTAssertEqual(controller.error, .connectionFailed)
        XCTAssertEqual(services.ends, [.init(id: "kv1session", reason: .error, transcript: [], textFallbackUsed: false, usage: nil)])
        XCTAssertTrue(results.isEmpty)
    }

    func testCancellingWhileConnectingReleasesTheSession() async throws {
        let controller = makeController()
        await controller.start(.sample)

        controller.cancel()
        await settle()

        XCTAssertEqual(controller.status, .idle)
        XCTAssertEqual(services.ends.map(\.reason), [.user])
        XCTAssertTrue(transport.closed)
    }

    // MARK: Heartbeat and clock

    func testHeartbeatsEveryTwentySecondsWhileLive() async throws {
        let controller = await liveCall()

        scheduler.advance(by: 19)
        await settle()
        XCTAssertTrue(services.heartbeats.isEmpty)
        scheduler.advance(by: 41)
        await settle()

        XCTAssertEqual(services.heartbeats, ["kv1session", "kv1session", "kv1session"])
        XCTAssertEqual(controller.elapsedSeconds, 60)
    }

    func testAHeartbeatTheServerAnswersNotLiveEndsTheCall() async throws {
        let controller = await liveCall()
        services.heartbeatLive = false

        scheduler.advance(by: 20)
        await settle()

        XCTAssertEqual(controller.status, .ended)
        XCTAssertEqual(results.map(\.reason), [.error])
        XCTAssertEqual(services.ends.count, 1)
        scheduler.advance(by: 60)
        await settle()
        XCTAssertEqual(services.heartbeats.count, 1, "no heartbeat after the end")
    }

    func testTimeCuesAndTheMinuteLimit() async throws {
        let controller = await liveCall()
        let opening = transport.sent.count

        scheduler.advance(by: 809)
        XCTAssertEqual(transport.sent.count, opening)
        scheduler.advance(by: 1)
        XCTAssertTrue(transport.sentTexts.last?.hasPrefix("[Interview clock] About a minute and a half") == true)
        scheduler.advance(by: 90)
        XCTAssertTrue(transport.sentTexts.last?.hasPrefix("[Interview clock] The planned time is over") == true)
        XCTAssertEqual(transport.sent.count, opening + 2, "each cue is sent once")

        // The reservation (planned + 2 min) is the hard stop.
        scheduler.advance(by: 120)
        await settle()

        XCTAssertEqual(controller.status, .ended)
        XCTAssertEqual(results.first?.reason, .limit)
        XCTAssertEqual(results.first?.seconds, 1020)
        XCTAssertEqual(services.ends.first?.reason, .error, "the client may only claim user or interviewer")
    }

    // MARK: Ending

    func testHangingUpSavesTheTranscriptAndTheUsage() async throws {
        let controller = await liveCall()
        transport.emit("conversation.item.added", ["item": .object(["id": .string("a1"), "type": .string("message"), "role": .string("assistant"), "content": .array([])])])
        transport.emit("response.output_audio_transcript.done", ["item_id": .string("a1"), "transcript": .string("Cuéntame de ti")])
        transport.emit("conversation.item.added", ["previous_item_id": .string("a1"), "item": .object(["id": .string("u1"), "type": .string("message"), "role": .string("user"), "content": .array([])])])
        transport.emit("conversation.item.input_audio_transcription.completed", ["item_id": .string("u1"), "transcript": .string("Soy Ana, ingeniera.")])
        transport.emit("response.done", ["response": .object(["usage": .object([
            "input_token_details": .object(["audio_tokens": .number(120), "text_tokens": .number(30), "cached_tokens": .number(10)]),
            "output_token_details": .object(["audio_tokens": .number(200), "text_tokens": .number(40)]),
        ])])])
        scheduler.advance(by: 42)

        controller.end()
        await settle()

        XCTAssertEqual(controller.status, .ended)
        XCTAssertTrue(transport.closed)
        let end = try XCTUnwrap(services.ends.first)
        XCTAssertEqual(end.reason, .user)
        XCTAssertEqual(end.transcript, [
            TranscriptTurn(speaker: .interviewer, text: "Cuéntame de ti", typed: nil),
            TranscriptTurn(speaker: .candidate, text: "Soy Ana, ingeniera.", typed: nil),
        ])
        XCTAssertEqual(end.usage, VoiceUsage(inputAudioTokens: 120, inputTextTokens: 30, cachedTokens: 10, outputAudioTokens: 200, outputTextTokens: 40))
        XCTAssertEqual(results, [CallResult(sessionId: "kv1session", transcript: end.transcript, reason: .user, seconds: 42, textFallbackUsed: false, saved: true)])
    }

    func testEndingTwiceSettlesOnce() async throws {
        let controller = await liveCall()
        controller.end()
        controller.end()
        controller.audioInterrupted()
        await settle()
        XCTAssertEqual(services.ends.count, 1)
        XCTAssertEqual(results.count, 1)
    }

    func testSavingRetriesAndReportsWhenItCannot() async throws {
        services.endFailures = 2
        let controller = await liveCall()
        controller.end()
        await settle()
        XCTAssertEqual(results.last?.saved, true)
        XCTAssertEqual(services.endAttempts, 3)

        services.endFailures = 10
        transport = FakeTransport()
        let second = makeController()
        await second.start(.sample)
        transport.emit("session.created")
        second.end()
        await settle()
        XCTAssertEqual(results.last?.saved, false)
        XCTAssertEqual(services.endAttempts, 6, "three attempts, then the end screen says it was not saved")
    }

    func testTheInterviewerHangsUpAfterHerSpokenGoodbye() async throws {
        let controller = await liveCall()
        transport.emit("output_audio_buffer.started")
        XCTAssertEqual(controller.interviewerState, .speaking)
        transport.emit("response.done", ["response": .object(["output": .array([
            .object(["type": .string("message"), "content": .array([.object(["type": .string("output_audio"), "transcript": .string("Gracias, hemos terminado.")])])]),
            .object(["type": .string("function_call"), "name": .string("end_interview"), "call_id": .string("call_1")]),
        ])])])
        scheduler.advance(by: 3)
        XCTAssertEqual(controller.status, .live, "waits for the goodbye to finish playing")

        transport.emit("output_audio_buffer.stopped")
        scheduler.advance(by: 0.3)
        await settle()

        XCTAssertEqual(controller.status, .ended)
        XCTAssertEqual(results.first?.reason, .interviewer)
        XCTAssertEqual(services.ends.first?.reason, .interviewer)
    }

    /// `response.output_audio.done` means generated, not heard.
    func testAGeneratedGoodbyeStillPlayingIsNotCut() async throws {
        let controller = await liveCall()
        transport.emit("response.done", ["response": .object(["output": .array([
            .object(["type": .string("function_call"), "name": .string("end_interview"), "call_id": .string("call_9")]),
        ])])])
        transport.emit("output_audio_buffer.started")
        transport.emit("response.output_audio.done")
        scheduler.advance(by: 5)
        await settle()
        XCTAssertEqual(controller.status, .live, "the goodbye is still playing")

        transport.emit("output_audio_buffer.stopped")
        scheduler.advance(by: 0.3)
        await settle()
        XCTAssertEqual(controller.status, .ended)
        XCTAssertEqual(results.first?.reason, .interviewer)
    }

    func testAGoodbyeThatStartsAfterItWasGeneratedIsNotCut() async throws {
        let controller = await liveCall()
        transport.emit("response.done", ["response": .object(["output": .array([
            .object(["type": .string("function_call"), "name": .string("end_interview"), "call_id": .string("call_9")]),
        ])])])
        transport.emit("response.output_audio.done")
        scheduler.advance(by: 1)
        transport.emit("output_audio_buffer.started")
        scheduler.advance(by: 5)
        await settle()
        XCTAssertEqual(controller.status, .live)
    }

    func testASilentEndInterviewAsksForTheGoodbyeFirst() async throws {
        let controller = await liveCall()
        transport.emit("response.done", ["response": .object(["output": .array([
            .object(["type": .string("function_call"), "name": .string("end_interview"), "call_id": .string("call_9")]),
        ])])])

        let output = transport.sent.first { $0["item"]?["type"]?.stringValue == "function_call_output" }
        XCTAssertEqual(output?["item"]?["call_id"]?.stringValue, "call_9")
        XCTAssertEqual(transport.sent.last?["response"]?["tool_choice"]?.stringValue, "none")
        XCTAssertEqual(controller.status, .live)

        scheduler.advance(by: 15)
        await settle()
        XCTAssertEqual(controller.status, .ended)
    }

    func testAPhoneCallInterruptionEndsTheCall() async throws {
        let controller = await liveCall()
        controller.audioInterrupted()
        await settle()
        XCTAssertEqual(controller.status, .ended)
        XCTAssertEqual(services.ends.first?.reason, .user)
    }

    func testAShortTripToTheBackgroundKeepsTheCallALongOneEndsIt() async throws {
        let controller = await liveCall()
        controller.didEnterBackground()
        scheduler.advance(by: 5)
        controller.willEnterForeground()
        scheduler.advance(by: 30)
        await settle()
        XCTAssertEqual(controller.status, .live)

        controller.didEnterBackground()
        scheduler.advance(by: 10)
        await settle()
        XCTAssertEqual(controller.status, .ended)
        XCTAssertEqual(services.ends.first?.reason, .user)
    }

    func testAReleaseAsksForBackgroundTimeUntilItIsSent() async throws {
        let controller = makeController()
        var begun = 0
        var ended = 0
        controller.keepAlive = {
            begun += 1
            return { ended += 1 }
        }
        await controller.start(.sample)
        controller.didEnterBackground()
        XCTAssertEqual(begun, 1)
        XCTAssertEqual(ended, 0, "held until the release request finishes")
        await settle()
        XCTAssertEqual(ended, 1)
        XCTAssertEqual(services.ends.map(\.reason), [.user])
    }

    func testAnEndThatNeverAnswersGivesUpAfterEachTimeout() async throws {
        services.endHangs = true
        let controller = await liveCall()
        controller.end()
        await settle()
        XCTAssertEqual(controller.status, .ending)
        for _ in 0..<VoiceCallController.endAttempts {
            scheduler.advance(by: VoiceCallController.endTimeoutSeconds)
            await settle()
        }
        XCTAssertEqual(controller.status, .ended)
        XCTAssertEqual(results.map(\.saved), [false])
        XCTAssertEqual(services.endAttempts, 3)
    }

    func testALostConnectionThatComesBackKeepsTheCallOneThatDoesNotEndsIt() async throws {
        let controller = await liveCall()
        transport.emit(.connection(.disconnected))
        XCTAssertEqual(controller.status, .reconnecting)
        scheduler.advance(by: 10)
        transport.emit(.connection(.connected))
        XCTAssertEqual(controller.status, .live)
        scheduler.advance(by: 30)
        await settle()
        XCTAssertEqual(controller.status, .live)

        transport.emit(.connection(.disconnected))
        scheduler.advance(by: 15)
        await settle()
        XCTAssertEqual(controller.status, .ended)
        XCTAssertEqual(results.first?.reason, .error)
        XCTAssertEqual(services.ends.count, 1)
    }

    func testAServerHangUpNearTheReservationCountsAsTheLimit() async throws {
        let controller = await liveCall()
        scheduler.advance(by: 1016)
        transport.emit(.connection(.failed))
        await settle()
        XCTAssertEqual(controller.status, .ended)
        XCTAssertEqual(results.first?.reason, .limit)
    }

    // MARK: In the call

    func testTypedAnswersGoAsUserItemsAndMarkTheTranscript() async throws {
        let controller = await liveCall()
        var turns: [CandidateTurnContext] = []
        controller.onCandidateTurn = { turn, _ in turns.append(turn) }

        XCTAssertTrue(controller.sendTyped("  Lideré el checkout.  "))

        let item = try XCTUnwrap(transport.sent.dropLast().last?["item"])
        XCTAssertEqual(item["role"]?.stringValue, "user")
        XCTAssertEqual(transport.sentTexts.last, "Lideré el checkout.")
        XCTAssertEqual(transport.sentTypes.last, "response.create")
        XCTAssertLessThanOrEqual(item["id"]?.stringValue?.count ?? 99, 32)
        XCTAssertEqual(controller.interviewerState, .thinking)
        XCTAssertEqual(turns.map(\.answer), ["Lideré el checkout."])
        XCTAssertFalse(controller.sendTyped("   "))

        controller.end()
        await settle()
        XCTAssertEqual(services.ends.first?.textFallbackUsed, true)
        XCTAssertEqual(services.ends.first?.transcript.first?.typed, true)
    }

    func testMuteTurnsTheMicrophoneTrackOff() async throws {
        let controller = await liveCall()
        controller.toggleMute()
        XCTAssertTrue(controller.muted)
        XCTAssertFalse(transport.microphoneEnabled)
        controller.toggleMute()
        XCTAssertTrue(transport.microphoneEnabled)
    }

    func testInterviewerStateFollowsTheEvents() async throws {
        let controller = await liveCall()
        transport.emit("input_audio_buffer.committed")
        XCTAssertEqual(controller.interviewerState, .thinking)
        transport.emit("output_audio_buffer.started")
        XCTAssertEqual(controller.interviewerState, .speaking)
        transport.emit("output_audio_buffer.stopped")
        XCTAssertEqual(controller.interviewerState, .listening)
    }
}
