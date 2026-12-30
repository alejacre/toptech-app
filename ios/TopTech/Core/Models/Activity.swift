import Foundation

/// `dashboard.getMyActivity` (convex/dashboard.ts `loadMyActivity`): the latest
/// 20 rows per tool, projected for the dashboard. All lists are empty when signed out.
struct Activity: Decodable, Equatable, Sendable {
    let cvRoasts: [CVRoastItem]
    let salaryAnalyses: [SalaryItem]
    let linkedinReviews: [LinkedInItem]
    let mockInterviews: [MockInterviewItem]
    let coverLetters: [CoverLetterItem]
    let generatedResumes: [GeneratedResumeItem]
    let resumeDocuments: [ResumeDocumentItem]
    let jobApplications: [JobApplicationItem]
    let selfMaps: [SelfMapItem]

    static let empty = Activity(
        cvRoasts: [], salaryAnalyses: [], linkedinReviews: [], mockInterviews: [], coverLetters: [],
        generatedResumes: [], resumeDocuments: [], jobApplications: [], selfMaps: []
    )

    struct CVRoastItem: Decodable, Equatable, Sendable {
        let id: CVRoastID
        let brutalityLevel: String
        let verdict: String
        let createdAt: Double
    }

    struct SalaryItem: Decodable, Equatable, Sendable {
        struct Range: Decodable, Equatable, Sendable {
            let low: Double
            let median: Double?
            let high: Double
        }

        let id: String
        let role: String?
        let location: String?
        let countryCode: String?
        let currencyCode: String?
        let payPeriod: String?
        let locale: String?
        let baseRange: Range?
        let createdAt: Double
    }

    struct LinkedInItem: Decodable, Equatable, Sendable {
        let id: String
        let score: Double
        let verdict: String
        let createdAt: Double
    }

    struct MockInterviewItem: Decodable, Equatable, Sendable {
        let id: String
        let company: String?
        let question: String?
        let score: Double?
        let createdAt: Double
    }

    struct CoverLetterItem: Decodable, Equatable, Sendable {
        let id: String
        let company: String?
        let role: String?
        let createdAt: Double
    }

    struct GeneratedResumeItem: Decodable, Equatable, Sendable {
        let id: String
        let targetRole: String?
        let createdAt: Double
    }

    struct ResumeDocumentItem: Decodable, Equatable, Sendable {
        let id: String
        let title: String?
        let updatedAt: Double?
        let createdAt: Double
    }

    struct JobApplicationItem: Decodable, Equatable, Sendable {
        let id: JobApplicationID
        let company: String
        let role: String
        let status: JobStatus
        let createdAt: Double
    }

    struct SelfMapItem: Decodable, Equatable, Sendable {
        let id: String
        let createdAt: Double
    }
}

/// `milestones.getMyProgress` (convex/milestones.ts `buildProgress`). Requires a session.
struct MilestoneProgress: Decodable, Equatable, Sendable {
    let milestones: [Milestone]
    let completedCount: Double
    let waivedCount: Double
    let resolvedCount: Double
    let totalCount: Double
    let requiredCount: Double
    let requiredResolvedCount: Double
    let overdueCount: Double
    let progressPercent: Double

    struct Milestone: Decodable, Equatable, Sendable, Identifiable {
        /// `template:<id>` or `personal:<key>`.
        let id: String
        let templateId: String?
        let instanceId: String?
        /// Legacy personal key: `cv_updated`, `linkedin_updated`.
        let key: String?
        let title: String?
        /// `cv`, `linkedin`, `certification`...
        let type: String
        /// `locked`, `available`, `in_progress`, `completed`, `waived`.
        let status: String
        let required: Bool
        /// `personal`, `organization`, `cohort`.
        let scope: String
        let organizationId: String?
        let organizationName: String?
        let cohortId: String?
        let cohortName: String?
        let source: String?
        let evidenceType: String?
        let evidenceValue: String?
        let evidenceNote: String?
        let availableAt: Double?
        let dueAt: Double?
        let overdue: Bool
        let startedAt: Double?
        let completedAt: Double?
        let waivedAt: Double?
        let updatedAt: Double?
        let persisted: Bool
        let migratedFromLegacy: Bool
        let sortOrder: Double

        var isResolved: Bool { status == "completed" || status == "waived" }
    }
}
