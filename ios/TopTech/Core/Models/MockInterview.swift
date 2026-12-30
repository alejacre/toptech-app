import Foundation

typealias MockInterviewID = ConvexID<Table.MockInterviews>

/// `mockInterviews.getMyRecent`: the latest five reports (convex/mockInterviews.ts).
struct MockInterviewSummary: Decodable, Equatable, Sendable, Identifiable, Hashable {
    let id: MockInterviewID
    /// The typed company name, else the company enum.
    let company: String
    /// Voice rows: the role; legacy rows: the question.
    let question: String
    /// `voice` for voice interviews; nil for the legacy one-question rows.
    let format: String?
    let durationSeconds: Double?
    let score: Double
    let title: String?
    let seniorityLevel: String?
    let createdAt: Double
}

/// `mockInterviews.getById`: the whole row, null when it is not the caller's.
/// Voice rows (`format: 'voice'`) hold the whole interview; legacy rows one answer.
/// The analysis is `v.any()`-shaped for voice rows: read it through `VoiceAnalysis(_:)`.
struct MockInterviewRecord: Decodable, Equatable, Sendable, Identifiable {
    let _id: MockInterviewID
    let userId: UserID?
    let format: String?
    let company: String
    let companyName: String?
    let role: String?
    let question: String?
    let interviewType: String?
    let language: String?
    let durationSeconds: Double?
    let transcript: [TranscriptTurn]?
    let coachTips: [VoiceCoachTip]?
    let analysis: JSONValue?
    let jobApplicationId: JobApplicationID?
    let createdAt: Double

    var id: MockInterviewID { _id }
    var isVoice: Bool { format == "voice" }
}

/// The report of a voice interview, normalized like the web's
/// `normalizeVoiceAnalysis` (components/voice-interview/types.ts): malformed
/// entries are dropped so a partial analysis still renders.
struct VoiceAnalysis: Equatable, Sendable {
    struct Question: Equatable, Sendable {
        let question: String
        let score: Double
        let summary: String
        let missing: [String]
    }

    struct Gap: Equatable, Sendable {
        let point: String
        /// The candidate's own words.
        let quote: String
    }

    struct WeakestAnswer: Equatable, Sendable {
        let question: String
        let original: String
        let improved: String
        let why: String
    }

    struct NextStep: Equatable, Sendable {
        enum Tool: String, Sendable {
            case resume, coverLetter, practice
            case noTool = "none"
        }
        let action: String
        let tool: Tool
    }

    let overallScore: Double
    let verdict: String
    let questions: [Question]
    let strengths: [String]
    let gaps: [Gap]
    let weakestAnswer: WeakestAnswer?
    let nextSteps: [NextStep]
    let deliveryNotes: String?

    /// Nil when there is nothing usable (no score and no verdict).
    init?(_ raw: JSONValue?) {
        guard let raw, case .object = raw else { return nil }
        let score = Self.score(raw["overallScore"])
        let verdict = Self.text(raw["verdict"])
        guard score != nil || !verdict.isEmpty else { return nil }
        overallScore = score ?? 0
        self.verdict = verdict
        questions = (jsonArray(raw["questions"]) ?? []).compactMap { item in
            let question = Self.text(item["question"])
            guard !question.isEmpty, let value = Self.score(item["score"]) else { return nil }
            return Question(question: question, score: value, summary: Self.text(item["summary"]), missing: Self.texts(item["missing"]))
        }
        strengths = Self.texts(raw["strengths"])
        gaps = (jsonArray(raw["gaps"]) ?? []).compactMap { item in
            let point = Self.text(item["point"])
            return point.isEmpty ? nil : Gap(point: point, quote: Self.text(item["quote"]))
        }
        nextSteps = (jsonArray(raw["nextSteps"]) ?? []).compactMap { item in
            let action = Self.text(item["action"])
            guard !action.isEmpty else { return nil }
            return NextStep(action: action, tool: item["tool"]?.stringValue.flatMap(NextStep.Tool.init(rawValue:)) ?? NextStep.Tool.noTool)
        }
        if let weakest = raw["weakestAnswer"], case .object = weakest, !Self.text(weakest["improved"]).isEmpty {
            weakestAnswer = WeakestAnswer(
                question: Self.text(weakest["question"]),
                original: Self.text(weakest["original"]),
                improved: Self.text(weakest["improved"]),
                why: Self.text(weakest["why"])
            )
        } else {
            weakestAnswer = nil
        }
        let notes = Self.text(raw["deliveryNotes"])
        deliveryNotes = notes.isEmpty ? nil : notes
    }

    private static func text(_ value: JSONValue?) -> String {
        value?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    private static func texts(_ value: JSONValue?) -> [String] {
        (jsonArray(value) ?? []).map { text($0) }.filter { !$0.isEmpty }
    }

    private static func score(_ value: JSONValue?) -> Double? {
        guard let number = value?.numberValue, number.isFinite else { return nil }
        return min(100, max(0, number)).rounded()
    }
}

/// `voiceInterviews.getInterviewContext`: what the setup offers the interviewer
/// to read (open candidaturas, CVs) and the defaults the call would use.
struct InterviewContext: Decodable, Equatable, Sendable {
    struct Application: Decodable, Equatable, Sendable, Identifiable, Hashable {
        let id: JobApplicationID
        let company: String
        let role: String
        let status: String
        let updatedAt: Double
        let hasDescription: Bool
    }

    struct CVOption: Decodable, Equatable, Sendable, Hashable {
        /// `resume` (Mi CV) or `roast` (a CV Roast source).
        let kind: String
        let id: String
        let title: String
        let updatedAt: Double
        /// The candidatura a tailored resume was written for.
        let tailoredFor: String?
    }

    struct CVReference: Decodable, Equatable, Sendable {
        let kind: String
        let id: String
    }

    let applications: [Application]
    let defaultApplicationId: JobApplicationID?
    let cvOptions: [CVOption]
    let defaultCv: CVReference?
}

/// The elements of a JSON array, nil for anything else.
func jsonArray(_ value: JSONValue?) -> [JSONValue]? {
    if case .array(let items)? = value { return items }
    return nil
}
