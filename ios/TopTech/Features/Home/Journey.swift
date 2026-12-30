import SwiftUI

/// The job-search journey, computed exactly like the web
/// (app/src/lib/constants/journey-phases.ts and src/lib/contexts/journey-progress.tsx):
/// a step is done once `dashboard.getMyActivity` has a result of its tool (the
/// first one, "Conócete", once `onboarding.getOnboardingStatus` has a profile).
enum Phase: String, CaseIterable, Identifiable {
    case prepare, execute, practice

    var id: String { rawValue }

    var nameKey: LocalizedStringKey {
        switch self {
        case .prepare: "dashboard.journey.phases.prepare"
        case .execute: "dashboard.journey.phases.execute"
        case .practice: "dashboard.journey.phases.practice"
        }
    }
}

/// Where tapping a journey step or the next action goes.
enum JourneyDestination: Hashable {
    case tool(Tool)
    /// The web's /onboarding questionnaire (no native screen yet).
    case onboarding
    case newApplication
    case application(JobApplicationID)

    /// The app has a screen for it. Steps and actions that point elsewhere show
    /// their state but are not tappable (no placeholder screens in the App Store build).
    var isOpenable: Bool {
        switch self {
        case .tool(let tool): tool.hasNativeScreen
        case .onboarding: false
        case .newApplication, .application: true
        }
    }
}

struct JourneyStep: Identifiable, Equatable {
    /// `PHASES[].tools[].id` on the web, in the same order.
    enum Kind: String, CaseIterable {
        case selfMapping, cvRoast, resumeBuilder, selfMap, brandBoost, firstApplication, salary, coverLetter, mockInterview, resources
    }

    enum Status: Equatable {
        case completed, current, pending
    }

    let kind: Kind
    let phase: Phase
    let status: Status

    var id: String { kind.rawValue }

    /// "Recursos" is a library, never completed and never the next step.
    var isCompletable: Bool { kind != .resources }

    var nameKey: LocalizedStringKey {
        switch kind {
        case .selfMapping: "dashboard.journey.selfMapping"
        case .cvRoast: "dashboard.journey.cvRoast"
        case .resumeBuilder: "dashboard.journey.resumeBuilder"
        case .selfMap: "dashboard.journey.selfMap"
        case .brandBoost: "dashboard.journey.brandBoost"
        case .firstApplication: "dashboard.journey.firstApplication"
        case .salary: "dashboard.journey.salary"
        case .coverLetter: "dashboard.journey.coverLetter"
        case .mockInterview: "dashboard.journey.mockInterview"
        case .resources: "dashboard.journey.resources"
        }
    }

    var symbol: String {
        switch kind {
        case .selfMapping: "person.crop.circle"
        case .firstApplication: "briefcase.fill"
        default: tool?.symbol ?? "circle"
        }
    }

    var tool: Tool? {
        switch kind {
        case .cvRoast: .cvRoast
        case .resumeBuilder: .resumeBuilder
        case .selfMap: .selfMap
        case .brandBoost: .brandBoost
        case .salary: .salary
        case .coverLetter: .coverLetter
        case .mockInterview: .mockInterview
        case .resources: .resources
        case .selfMapping, .firstApplication: nil
        }
    }

    var destination: JourneyDestination {
        switch kind {
        case .selfMapping: .onboarding
        case .firstApplication: .newApplication
        default: tool.map(JourneyDestination.tool) ?? .onboarding
        }
    }
}

struct Journey: Equatable {
    /// `PHASES` (journey-phases.ts): the single grouping every surface uses.
    static let layout: [(JourneyStep.Kind, Phase)] = [
        (.selfMapping, .prepare), (.cvRoast, .prepare), (.resumeBuilder, .prepare), (.selfMap, .prepare), (.brandBoost, .prepare),
        (.firstApplication, .execute), (.salary, .execute), (.coverLetter, .execute),
        (.mockInterview, .practice), (.resources, .practice),
    ]

    /// `PRIMARY_RECOMMENDATION_ORDER`: the core journey first, then the visual order.
    static let primaryOrder: [JourneyStep.Kind] = [.selfMapping, .cvRoast, .brandBoost, .firstApplication]

    let steps: [JourneyStep]
    /// `getNextRecommendedTool`; nil once every completable step is done.
    let nextStep: JourneyStep?

    init(activity: Activity, hasProfile: Bool) {
        let done: Set<JourneyStep.Kind> = Set(JourneyStep.Kind.allCases.filter { kind in
            switch kind {
            case .selfMapping: hasProfile
            case .cvRoast: !activity.cvRoasts.isEmpty
            case .resumeBuilder: !activity.resumeDocuments.isEmpty || !activity.generatedResumes.isEmpty
            case .selfMap: !activity.selfMaps.isEmpty
            case .brandBoost: !activity.linkedinReviews.isEmpty
            case .firstApplication: !activity.jobApplications.isEmpty
            case .salary: !activity.salaryAnalyses.isEmpty
            case .coverLetter: !activity.coverLetters.isEmpty
            case .mockInterview: !activity.mockInterviews.isEmpty
            case .resources: false
            }
        })
        let completable = Self.layout.map(\.0).filter { $0 != .resources }
        let recommended = Self.primaryOrder + completable.filter { !Self.primaryOrder.contains($0) }
        let next = recommended.first { !done.contains($0) }

        steps = Self.layout.map { kind, phase in
            let status: JourneyStep.Status = done.contains(kind) ? .completed : (kind == next ? .current : .pending)
            return JourneyStep(kind: kind, phase: phase, status: status)
        }
        nextStep = steps.first { $0.kind == next }
    }

    var completableSteps: [JourneyStep] { steps.filter(\.isCompletable) }
    var completedCount: Int { steps.filter { $0.status == .completed }.count }
    var totalCount: Int { completableSteps.count }
    /// 0–100, rounded like the web's `progressPercent`.
    var progressPercent: Int { totalCount > 0 ? Int((Double(completedCount) / Double(totalCount) * 100).rounded()) : 0 }

    /// The phase of the next step, or the last phase when everything is done (mobile journey strip).
    var currentPhase: Phase { nextStep?.phase ?? Phase.allCases.last! }

    func steps(in phase: Phase) -> [JourneyStep] { steps.filter { $0.phase == phase } }
}

extension NextAction {
    /// The screen the web's `href` points at, in the app.
    var destination: JourneyDestination? {
        switch kindValue {
        case .profile: .onboarding
        case .interviewPrep: .tool(.mockInterview)
        case .cvRoast: .tool(.cvRoast)
        case .tailorCv: .tool(.resumeBuilder)
        case .coverLetter: .tool(.coverLetter)
        case .brandBoost: .tool(.brandBoost)
        case .addApplication, .anotherApplication: .newApplication
        case .followUp, .markApplied: job.map { .application($0.id) } ?? .newApplication
        case nil: nil
        }
    }
}
