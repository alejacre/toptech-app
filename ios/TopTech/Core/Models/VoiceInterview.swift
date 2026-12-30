import ConvexMobile
import Foundation

/// `voiceInterviews.getMyQuota` (convex/lib/voiceQuota.ts). Null when signed out.
struct VoiceQuota: Decodable, Equatable, Sendable {
    let unlimited: Bool
    /// Null when `unlimited`.
    let limitSeconds: Double?
    let usedSeconds: Double
    let remainingSeconds: Double?
    /// `lifetime`, `monthly`, `subscription`, `unlimited`.
    let window: String
    /// Free plan: a few lifetime minutes, over as many calls as fit.
    var trial: Bool?

    var remainingMinutes: Int { Int(((remainingSeconds ?? 0) / 60).rounded(.down)) }
}

/// One caption turn (convex/lib/voiceInterviewValidators.ts `voiceTranscriptTurnValidator`).
struct TranscriptTurn: Codable, Equatable, Sendable, ConvexEncodable {
    enum Speaker: String, Codable, Sendable {
        case interviewer, candidate
    }

    var speaker: Speaker
    var text: String
    /// True when the candidate typed the answer instead of speaking it.
    var typed: Bool?
}

/// Token usage summed from the realtime events (`voiceUsageValidator`), cost monitoring only.
struct VoiceUsage: Codable, Equatable, Sendable, ConvexEncodable {
    var inputAudioTokens: Double
    var inputTextTokens: Double
    var cachedTokens: Double
    var outputAudioTokens: Double
    var outputTextTokens: Double
}

/// Why a call ended (`voiceEndReasonValidator`). The client may only send `user` or `interviewer`.
enum VoiceEndReason: String, Codable, Sendable, ConvexEncodable {
    case user, interviewer, limit, stale, replaced, error
}

/// Which CV the interviewer reads (`voiceCvSourceValidator`).
struct VoiceCVSource: Codable, Equatable, Sendable {
    /// `resume`, `roast` or `none`.
    var kind: String
    var id: String?

    static let none = VoiceCVSource(kind: "none", id: nil)
}

struct VoiceCoachTip: Decodable, Equatable, Sendable {
    let turnIndex: Double
    let question: String
    let text: String
}

/// `voiceInterviews.getSession`. Null when the session is not the caller's.
struct VoiceSession: Decodable, Equatable, Sendable, Identifiable {
    let _id: VoiceSessionID
    /// `reserved`, `live`, `ended`, `failed`.
    let status: String
    let company: String
    let companyName: String?
    let role: String
    let seniority: String?
    /// `behavioral`, `technical`, `mixed`.
    let interviewType: String
    let durationMinutes: Double
    let language: String
    let transcript: [TranscriptTurn]?
    let usedSeconds: Double?
    let endReason: VoiceEndReason?
    let mockInterviewId: String?
    let analysisJobId: AIJobID?
    let jobApplicationId: JobApplicationID?
    let cvSource: VoiceCVSource?
    let liveFeedback: Bool
    let coachTips: [VoiceCoachTip]?
    let coachTipsUsed: Double

    var id: VoiceSessionID { _id }
}

/// `voiceInterviews.getMyPendingAnalysis`: the latest finished call of the last day without a report.
struct PendingVoiceAnalysis: Decodable, Equatable, Sendable {
    let sessionId: VoiceSessionID
    let company: String
    let companyName: String?
    let role: String
    let endedAt: Double
    let analysisJobId: AIJobID?
}

/// `voiceInterviews.heartbeat` result.
struct VoiceHeartbeat: Decodable, Equatable, Sendable {
    let live: Bool
}

/// `voiceInterviews.end` result: seconds billed, from the server clock.
struct VoiceEndResult: Decodable, Equatable, Sendable {
    let usedSeconds: Double
}

/// What `voiceInterviews.reserve` + `attachCall` produce. Both mutations are
/// gated by the server-bridge secret, so the app never calls them: it posts
/// `/api/mock-interview/voice/session` (`WebAPI.startVoiceInterview`), which
/// reserves, mints the realtime call and returns this.
struct VoiceSessionStart: Decodable, Equatable, Sendable {
    let sessionId: VoiceSessionID
    /// SDP answer of the realtime (WebRTC) call.
    let sdp: String
    let reservedSeconds: Double
    let plannedSeconds: Double
}
