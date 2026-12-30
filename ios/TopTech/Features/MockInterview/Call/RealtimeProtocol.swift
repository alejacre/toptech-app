import Foundation

/// The client side of the OpenAI Realtime call, ported from the web:
/// app/src/lib/voice-interview/realtime.ts (events the client sends) and
/// app/src/components/voice-interview/lib/call-protocol.ts (time cues, usage,
/// end of interview, error codes). The texts are the web's, word for word: the
/// voice eval tests exactly these, so keep them in sync.
enum RealtimeProtocol {
    /// The interviewer calls this after its spoken goodbye; the client then hangs up.
    static let endInterviewTool = "end_interview"
    /// Seconds before the planned end at which the interviewer hears `twoMinutesLeft`.
    static let lastQuestionCueLeadSeconds: Double = 90
    /// Below this length a "last question" cue would land almost at the start.
    static let twoMinuteCueMinSeconds: Double = 150
    /// Seconds of slack before the reserved time at which a server hang-up counts as the time limit.
    static let limitSlackSeconds: Double = 5

    // MARK: Events the client sends

    private static let opening: [AppLanguage: String] = [
        .es: "Empieza ya la entrevista en español: saluda, preséntate en una frase con tu nombre y tu rol, y pide al candidato que te hable de sí mismo. Después calla y escucha.",
        .en: "Start the interview now in English: greet the candidate, introduce yourself in one sentence with your name and role, and ask them to tell you about themselves. Then stop and listen.",
        .fr: "Commence l'entretien maintenant en français : salue le candidat, présente-toi en une phrase avec ton prénom et ton rôle, et demande-lui de se présenter. Ensuite tais-toi et écoute.",
        .it: "Inizia ora il colloquio in italiano: saluta il candidato, presentati in una frase con il tuo nome e il tuo ruolo e chiedigli di parlarti di sé. Poi taci e ascolta.",
    ]

    private static let languageName: [AppLanguage: String] = [.es: "Spanish", .en: "English", .fr: "French", .it: "Italian"]

    enum TimeCue: String, CaseIterable, Sendable {
        case twoMinutesLeft = "two_minutes_left"
        case timeUp = "time_up"

        var text: String {
            switch self {
            case .twoMinutesLeft:
                "[Interview clock] About a minute and a half of the planned time remains. Do not close yet. Let the candidate finish; in your next turn ask one last short question (ask it, do not just announce it). Close the interview after they answer it."
            case .timeUp:
                "[Interview clock] The planned time is over. In your next turn, once the candidate finishes, say your short closing words aloud (thanks, the interview is over, feedback appears on screen) and then call end_interview with reason \"time_up\". Do not ask another question."
            }
        }
    }

    /// Sent on `session.created` so the interviewer speaks first. The cue is a
    /// system item, not `response.instructions` (those would replace the persona).
    static func openingEvents(_ language: AppLanguage) -> [JSONValue] {
        [systemItem(opening[language] ?? opening[.es]!), responseCreate()]
    }

    /// A system message at a clock milestone. It does not trigger a response.
    static func timeCueEvent(_ cue: TimeCue) -> JSONValue {
        systemItem(cue.text)
    }

    /// Typed answer: a user text item with the given item id, then a response request.
    static func typedAnswerEvents(_ text: String, itemId: String) -> [JSONValue] {
        let item: JSONValue = .object([
            "id": .string(itemId),
            "type": .string("message"),
            "role": .string("user"),
            "content": .array([.object(["type": .string("input_text"), "text": .string(text)])]),
        ])
        return [.object(["type": .string("conversation.item.create"), "item": item]), responseCreate()]
    }

    /// After a silent `end_interview`: answer the tool call and ask for the spoken goodbye with tools off.
    static func goodbyeEvents(callId: String, language: AppLanguage) -> [JSONValue] {
        let name = languageName[language] ?? "Spanish"
        return [
            .object([
                "type": .string("conversation.item.create"),
                "item": .object([
                    "type": .string("function_call_output"),
                    "call_id": .string(callId),
                    "output": .string(#"{"ok":true}"#),
                ]),
            ]),
            systemItem("You ended the interview without saying goodbye aloud. Say your short closing words now in \(name): thank the candidate, say the interview is over and that their feedback will appear on screen in a moment. No evaluation, no question."),
            .object(["type": .string("response.create"), "response": .object(["tool_choice": .string("none")])]),
        ]
    }

    /// A Realtime item id for a typed answer: at most 32 characters.
    static func typedItemId() -> String {
        let random = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased().prefix(16)
        return "typed_\(random)"
    }

    private static func systemItem(_ text: String) -> JSONValue {
        .object([
            "type": .string("conversation.item.create"),
            "item": .object([
                "type": .string("message"),
                "role": .string("system"),
                "content": .array([.object(["type": .string("input_text"), "text": .string(text)])]),
            ]),
        ])
    }

    private static func responseCreate() -> JSONValue {
        .object(["type": .string("response.create")])
    }

    // MARK: Clock

    struct ScheduledCue: Equatable, Sendable {
        let cue: TimeCue
        let atSeconds: Double
    }

    static func scheduleTimeCues(plannedSeconds: Double) -> [ScheduledCue] {
        guard plannedSeconds.isFinite, plannedSeconds > 0 else { return [] }
        var cues: [ScheduledCue] = []
        if plannedSeconds > twoMinuteCueMinSeconds {
            cues.append(ScheduledCue(cue: .twoMinutesLeft, atSeconds: plannedSeconds - lastQuestionCueLeadSeconds))
        }
        cues.append(ScheduledCue(cue: .timeUp, atSeconds: plannedSeconds))
        return cues
    }

    /// Cues whose time has come and that have not been sent yet, in order.
    static func dueTimeCues(_ schedule: [ScheduledCue], elapsedSeconds: Double, sent: Set<TimeCue>) -> [TimeCue] {
        schedule.filter { elapsedSeconds >= $0.atSeconds && !sent.contains($0.cue) }.map(\.cue)
    }

    /// Why the call ended when the server hung up on us while live.
    static func serverHangupReason(elapsedSeconds: Double, reservedSeconds: Double) -> CallEndReason {
        elapsedSeconds >= reservedSeconds - limitSlackSeconds ? .limit : .error
    }

    /// mm:ss for the call clock.
    static func formatClock(_ totalSeconds: Double) -> String {
        let safe = max(0, Int(totalSeconds.rounded(.down)))
        return String(format: "%02d:%02d", safe / 60, safe % 60)
    }

    // MARK: Server events

    /// Adds the usage of one `response.done` event.
    static func addResponseUsage(_ total: VoiceUsage, _ event: JSONValue) -> VoiceUsage {
        let usage = event["response"]?["usage"]
        let input = usage?["input_token_details"]
        let output = usage?["output_token_details"]
        func number(_ value: JSONValue?) -> Double {
            guard let value = value?.numberValue, value.isFinite else { return 0 }
            return value
        }
        return VoiceUsage(
            inputAudioTokens: total.inputAudioTokens + number(input?["audio_tokens"]),
            inputTextTokens: total.inputTextTokens + number(input?["text_tokens"]),
            cachedTokens: total.cachedTokens + number(input?["cached_tokens"]),
            outputAudioTokens: total.outputAudioTokens + number(output?["audio_tokens"]),
            outputTextTokens: total.outputTextTokens + number(output?["text_tokens"])
        )
    }

    static let emptyUsage = VoiceUsage(inputAudioTokens: 0, inputTextTokens: 0, cachedTokens: 0, outputAudioTokens: 0, outputTextTokens: 0)

    static func hasUsage(_ usage: VoiceUsage) -> Bool {
        [usage.inputAudioTokens, usage.inputTextTokens, usage.cachedTokens, usage.outputAudioTokens, usage.outputTextTokens].contains { $0 > 0 }
    }

    struct EndRequest: Equatable {
        let callId: String
        /// The same response spoke a goodbye (a silent end needs it asked for).
        let spoke: Bool
    }

    /// The `end_interview` call of a `response.done`, if any.
    static func endOfInterviewRequest(_ event: JSONValue) -> EndRequest? {
        guard let output = jsonArray(event["response"]?["output"]) else { return nil }
        guard let call = output.first(where: { $0["type"]?.stringValue == "function_call" && $0["name"]?.stringValue == endInterviewTool }) else {
            return nil
        }
        let spoke = output.contains { entry in
            guard entry["type"]?.stringValue == "message", let content = jsonArray(entry["content"]) else { return false }
            return content.contains { part in
                part["type"]?.stringValue == "output_audio"
                    && !(part["transcript"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            }
        }
        return EndRequest(callId: call["call_id"]?.stringValue ?? "", spoke: spoke)
    }
}

/// Why a call ended, as the client sees it (call-protocol.ts `EndReason`).
enum CallEndReason: String, Equatable, Sendable {
    case user, interviewer, limit, error

    /// The server only accepts `user` or `interviewer` from a client; it records
    /// its own reason ('limit', 'stale') for hang-ups it caused.
    var serverReason: VoiceEndReason {
        switch self {
        case .user: .user
        case .interviewer: .interviewer
        case .limit, .error: .error
        }
    }
}

/// What can go wrong before the interview starts (call-protocol.ts `CallErrorCode`,
/// plus `planLimit` for the 403 the native app maps to the neutral "not in plan").
enum CallErrorCode: String, Equatable, Sendable {
    case noMinutes = "NO_MINUTES"
    case rateLimited = "RATE_LIMITED"
    case alreadyInCall = "ALREADY_IN_CALL"
    case realtimeUnavailable = "REALTIME_UNAVAILABLE"
    case unauthorized = "UNAUTHORIZED"
    case planLimit = "PLAN_LIMIT"
    case connectionFailed = "CONNECTION_FAILED"
    case unknown = "UNKNOWN"

    /// `sessionErrorCode` of the web, from the `WebAPIError` the route produced.
    init(_ error: WebAPIError) {
        switch error {
        case .noMinutes: self = .noMinutes
        case .rateLimited: self = .rateLimited
        case .unauthorized: self = .unauthorized
        case .planLimit: self = .planLimit
        case .forbidden: self = .unauthorized
        case .unavailable: self = .realtimeUnavailable
        case .network: self = .connectionFailed
        case .conflict: self = .alreadyInCall
        case .server(let status, _) where status >= 500: self = .realtimeUnavailable
        case .notFound, .invalidRequest, .server, .invalidResponse: self = .unknown
        }
    }
}
