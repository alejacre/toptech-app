import Foundation

/// Body of `POST /api/roast-cv` (app/src/lib/validations/cv-roast.ts `cvRoastSchema`).
struct CVRoastRequest: Encodable, Equatable, Sendable {
    enum Brutality: String, Encodable, CaseIterable, Sendable {
        case gentle, honest, brutal, savage
    }

    /// A rendered first page, for scanned PDFs (`cvImage`).
    struct PageImage: Encodable, Equatable, Sendable {
        var base64: String
        var mediaType = "image/jpeg"
        var totalPages: Double
    }

    /// Extracted CV text, 1 to 50,000 characters.
    var cvContent: String
    var brutalityLevel: Brutality = .brutal
    /// At most 200 characters.
    var targetRole: String?
    var company: String?
    var jobDescription: String?
    var cvImage: PageImage?
    /// True when the PDF had too little text and `cvImage` carries the page.
    var isScannedPdf: Bool?
    var locale: String = AppLanguage.current.rawValue
    var jobApplicationId: JobApplicationID?
}

/// Body of `POST /api/pdf` for a CV Roast report (src/lib/pdf/validation.ts, kind `cvRoast`).
struct CVRoastPDFRequest: Encodable, Equatable, Sendable {
    struct Payload: Encodable, Equatable, Sendable {
        var result: CVRoast.Analysis
        /// At most 500 characters.
        var targetRole: String?
        var locale: String = AppLanguage.current.rawValue
    }

    var kind = "cvRoast"
    /// Without extension; the server sanitises it (web `cv-roast-<score>`).
    var filename: String
    var payload: Payload
}

/// Interviewer companies the voice route accepts (src/lib/ai/prompts/mock-interview/types.ts).
enum InterviewCompany: String, Encodable, CaseIterable, Sendable {
    case amazon, apple, aws, bcg, general, google, ibm, linkedin, loreal, meta, microsoft, netflix, revolut, salesforce, uber
}

/// Body of `POST /api/mock-interview/voice/session` (route `schema`).
struct VoiceSessionRequest: Encodable, Equatable, Sendable {
    enum InterviewType: String, Encodable, CaseIterable, Sendable { case behavioral, technical, mixed }
    enum Seniority: String, Encodable, CaseIterable, Sendable {
        case junior, senior
        case peopleManager = "people-manager"
        case ic
    }

    struct CV: Encodable, Equatable, Sendable {
        /// `resume`, `roast` or `none`.
        var kind: String
        var id: String?
    }

    /// The WebRTC SDP offer (at most 20,000 characters).
    var sdp: String
    var company: InterviewCompany
    /// Only for `general`: the company the candidate is interviewing with.
    var companyName: String?
    var role: String
    var seniority: Seniority?
    var interviewType: InterviewType
    /// 10, 15 or 20.
    var durationMinutes: Int
    var language: String = AppLanguage.current.rawValue
    var jobApplicationId: JobApplicationID?
    var cv: CV?
    var liveFeedback: Bool?
}

/// Body of `POST /api/mock-interview/voice/coach`.
struct VoiceCoachRequest: Encodable, Equatable, Sendable {
    var sessionId: VoiceSessionID
    var question: String
    var answer: String
    var turnIndex: Int
}

/// Body of `POST /api/mock-interview/voice/analyze`.
struct VoiceAnalyzeRequest: Encodable, Equatable, Sendable {
    var sessionId: VoiceSessionID
    var locale: String = AppLanguage.current.rawValue
}
