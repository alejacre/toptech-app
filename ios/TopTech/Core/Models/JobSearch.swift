import Foundation

/// `jobSearch.getNextAction` (convex/lib/nextAction.ts `NextAction`): "Tu siguiente
/// paso", the one next-best action the server picks. Null when signed out.
struct NextAction: Decodable, Equatable, Sendable {
    /// `convex/lib/nextAction.ts` `NextActionKind`.
    enum Kind: String, Sendable, CaseIterable {
        case profile, interviewPrep, followUp, cvRoast, addApplication, tailorCv, coverLetter, markApplied, brandBoost, anotherApplication
    }

    struct Job: Decodable, Equatable, Sendable {
        let id: JobApplicationID
        let company: String
        let role: String
    }

    struct Params: Decodable, Equatable, Sendable {
        let score: Double?
        let days: Double?
        let date: Double?
    }

    /// Stable id: the kind, plus the application for per-job actions.
    let key: String
    /// Raw kind; `kindValue` is nil for a kind this build does not know yet.
    let kind: String
    /// The web path with its context (`/cv-roast?jobId=…&source=saved`).
    let href: String
    let job: Job?
    let params: Params
    let minutes: Double

    var kindValue: Kind? { Kind(rawValue: kind) }

    /// "Ya lo hice" exists for every action except the never-ending fallback.
    var isDismissible: Bool { kindValue != .anotherApplication }
}

/// `onboarding.getOnboardingStatus` (convex/onboarding.ts). Null when signed out.
struct OnboardingStatus: Decodable, Equatable, Sendable {
    let hasProfile: Bool
    let skippedOnboarding: Bool
}
