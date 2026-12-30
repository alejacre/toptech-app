import Foundation

/// One caption of the live call (captions.ts `CaptionTurn`).
struct CaptionTurn: Equatable, Identifiable, Sendable {
    /// Realtime conversation item id.
    let id: String
    let speaker: TranscriptTurn.Speaker
    var text: String
    /// False while the text is still streaming.
    var final: Bool
    /// Answer typed with the "type instead" fallback.
    var typed = false
}

/// What the live coach needs about one finished answer.
struct CandidateTurnContext: Equatable, Sendable {
    /// The interviewer's last full turn before the answer (empty when the candidate spoke first).
    let question: String
    let answer: String
    /// Position of the answer in the transcript the server stores.
    let turnIndex: Int
}

/// Live captions assembled from Realtime server events, ported from
/// app/src/components/voice-interview/lib/captions.ts. Both speakers stream:
/// the interviewer through `response.output_audio_transcript.*`, the candidate
/// through `conversation.item.input_audio_transcription.*`. Turns are ordered by
/// the conversation (`previous_item_id`), not by arrival.
struct Captions: Equatable, Sendable {
    static let transcriptMaxTurns = 200
    static let transcriptMaxChars = 4000

    private(set) var turns: [CaptionTurn] = []

    /// Turns worth showing: anything with text.
    var visibleTurns: [CaptionTurn] {
        turns.filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    /// The transcript the server persists and analyzes, within its limits.
    var transcript: [TranscriptTurn] {
        visibleTurns.prefix(Self.transcriptMaxTurns).map {
            TranscriptTurn(
                speaker: $0.speaker,
                text: String($0.text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.transcriptMaxChars)),
                typed: $0.typed ? true : nil
            )
        }
    }

    /// The candidate typed an answer (shown before the server echoes it).
    mutating func addTyped(id: String, text: String) {
        turns.removeAll { $0.id == id }
        turns.append(CaptionTurn(id: id, speaker: .candidate, text: text, final: true, typed: true))
    }

    /// Applies one server event; returns false when it changed nothing.
    @discardableResult
    mutating func apply(_ event: JSONValue) -> Bool {
        let before = turns
        let itemId = event["item_id"]?.stringValue ?? ""
        let delta = event["delta"]?.stringValue ?? ""
        let full = event["transcript"]?.stringValue ?? ""
        switch event["type"]?.stringValue {
        case "conversation.item.created", "conversation.item.added":
            itemAdded(event)
        case "conversation.item.input_audio_transcription.delta":
            upsert(itemId, .candidate, final: false) { $0 + delta }
        case "conversation.item.input_audio_transcription.completed":
            upsert(itemId, .candidate, final: true) { full.isEmpty ? $0 : full }
        case "conversation.item.input_audio_transcription.failed":
            upsert(itemId, .candidate, final: true) { $0 }
        case "response.output_audio_transcript.delta":
            upsert(itemId, .interviewer, final: false) { $0 + delta }
        case "response.output_audio_transcript.done":
            upsert(itemId, .interviewer, final: true) { full.isEmpty ? $0 : full }
        default:
            break
        }
        return turns != before
    }

    /// The question and answer around a finished candidate turn.
    func candidateTurnContext(_ id: String) -> CandidateTurnContext? {
        let visible = visibleTurns
        guard let index = visible.firstIndex(where: { $0.id == id }), index < Self.transcriptMaxTurns else { return nil }
        let answer = visible[index]
        guard answer.speaker == .candidate else { return nil }
        let question = visible[..<index].last(where: { $0.speaker == .interviewer })
        return CandidateTurnContext(
            question: question?.text.trimmingCharacters(in: .whitespacesAndNewlines) ?? "",
            answer: String(answer.text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.transcriptMaxChars)),
            turnIndex: index
        )
    }

    // MARK: Reducer steps

    private mutating func itemAdded(_ event: JSONValue) {
        guard let item = event["item"], item["type"]?.stringValue == "message" else { return }
        let speaker: TranscriptTurn.Speaker
        switch item["role"]?.stringValue {
        case "user": speaker = .candidate
        case "assistant": speaker = .interviewer
        default: return
        }
        guard let id = item["id"]?.stringValue, !id.isEmpty else { return }
        let previousId = event["previous_item_id"]?.stringValue
        let text = (jsonArray(item["content"]) ?? []).map { $0["text"]?.stringValue ?? "" }.joined()
        // Typed text items carry their text; audio items start empty.
        let turn = turns.first { $0.id == id }
            ?? CaptionTurn(id: id, speaker: speaker, text: text, final: speaker == .candidate && !text.isEmpty)
        place(turn, after: previousId)
    }

    private mutating func place(_ turn: CaptionTurn, after previousId: String?) {
        var without = turns.filter { $0.id != turn.id }
        if let previousId, !previousId.isEmpty, let anchor = without.firstIndex(where: { $0.id == previousId }) {
            without.insert(turn, at: anchor + 1)
        } else {
            without.append(turn)
        }
        turns = without
    }

    private mutating func upsert(_ id: String, _ speaker: TranscriptTurn.Speaker, final: Bool, _ update: (String) -> String) {
        guard !id.isEmpty else { return }
        guard let index = turns.firstIndex(where: { $0.id == id }) else {
            turns.append(CaptionTurn(id: id, speaker: speaker, text: update(""), final: final))
            return
        }
        // A typed answer already shows its final text; the server echo adds nothing.
        guard !turns[index].typed else { return }
        turns[index].text = update(turns[index].text)
        turns[index].final = final || turns[index].final
    }
}

extension Array where Element == TranscriptTurn {
    var hasCandidateSpeech: Bool {
        contains { $0.speaker == .candidate && !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }
}
