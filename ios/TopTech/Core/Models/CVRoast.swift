import Foundation

/// One row of `cvRoasts.getMyRecent` (the latest five, projected).
struct CVRoastSummary: Decodable, Equatable, Sendable, Identifiable {
    let id: CVRoastID
    let brutalityLevel: String
    let verdict: String
    let title: String?
    let createdAt: Double
}

/// `cvRoasts.getById`: the `cvRoasts` document plus the owner's `email`
/// (convex/lib/featureHelpers.ts `getFeatureByIdForCurrentUser`). Null when not the caller's.
struct CVRoast: Decodable, Equatable, Sendable, Identifiable {
    /// Encodable so the PDF export can send it back (`/api/pdf` `cvRoastResultSchema`).
    struct Analysis: Codable, Equatable, Sendable {
        struct ATSScore: Codable, Equatable, Sendable {
            let score: Double
            let keywordsFound: [String]
            let keywordsMissing: [String]
            let formatIssues: [String]
        }

        struct Section: Codable, Equatable, Sendable {
            let name: String
            let score: Double
            let current: String?
            let verdict: String
            let rewrite: String?
        }

        struct QuickWin: Codable, Equatable, Sendable {
            let title: String?
            let action: String
            let before: String?
            let after: String
            let impact: String
        }

        struct MethodologyScores: Codable, Equatable, Sendable {
            let atsCompatibility: Double
            let firstImpression: Double
            let contentAchievements: Double
            let professionalism: Double
        }

        let atsScore: ATSScore
        let overallScore: Double
        let percentile: String
        let sixSecondVerdict: String
        let sections: [Section]
        let hardTruths: [String]
        let quickWins: [QuickWin]
        let recruiterPerspective: String
        let methodologyScores: MethodologyScores?
    }

    let _id: CVRoastID
    let _creationTime: Double
    let userId: UserID
    let cvFileId: StorageID?
    let cvContent: String
    let brutalityLevel: String
    let targetRole: String?
    let company: String?
    let jobDescription: String?
    let analysis: Analysis
    let title: String?
    let model: String?
    let jobApplicationId: JobApplicationID?
    let aiJobId: AIJobID?
    let createdAt: Double
    let email: String?

    var id: CVRoastID { _id }
}

/// `aiJobs.getStatus`: the state of a background AI job the web routes start
/// (`/api/roast-cv` returns its `jobId`). Null when the job is not the caller's.
struct AIJobStatus: Decodable, Equatable, Sendable {
    enum State: String, Decodable, Sendable {
        case pending, processing, completed, failed
    }

    let status: State
    /// The tool output; for CV Roast the feature row is `resultId`, read it with `cvRoasts.getById`.
    let result: JSONValue?
    let modelUsed: String?
    let error: String?
    let type: String
    let salaryContext: JSONValue?
    /// Id of the feature row `completeJob` inserted (a `cvRoasts` id for CV Roast).
    let resultId: String?
    let createdAt: Double
    let completedAt: Double?

    var isFinished: Bool { status == .completed || status == .failed }
}
