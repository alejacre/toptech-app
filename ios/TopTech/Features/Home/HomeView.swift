import SwiftUI

/// Inicio, the web's "Tu búsqueda" (src/components/job-search/job-search-home.tsx)
/// for a phone: greeting, the next step (`jobSearch.getNextAction`), the
/// journey progress and phases (journey-phases.ts), and programme milestones.
struct HomeView: View {
    @Environment(AppEnvironment.self) private var app
    @State private var user = LiveQuery<CurrentUser?>()
    @State private var activity = LiveQuery<Activity>()
    @State private var onboarding = LiveQuery<OnboardingStatus?>()
    @State private var nextAction = LiveQuery<NextAction?>()
    @State private var milestones = LiveQuery<MilestoneProgress>()
    @State private var jobs = LiveQuery<[JobApplication]>()
    @State private var reload = 0
    @State private var path = NavigationPath()
    @State private var sheet: ApplicationSheet?

    private var hasProfile: Bool { (onboarding.value ?? nil)?.hasProfile ?? false }
    private var journey: Journey { Journey(activity: activity.value ?? .empty, hasProfile: hasProfile) }
    /// One skeleton until the cards above the fold are in, like the web.
    private var isLoading: Bool { !(activity.hasLoaded && onboarding.hasLoaded && nextAction.hasLoaded) }
    private var loadFailed: Bool { activity.error != nil && activity.value == nil }

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    OfflineBanner()
                    if loadFailed {
                        LoadErrorView { reload += 1 }
                    } else if isLoading {
                        SkeletonStack(heights: [210, 72, 200, 290])
                    } else {
                        if let action = nextAction.value ?? nil, action.destination != nil {
                            NextActionCard(action: action, open: open) {
                                try? await app.backend.dismissNextAction(key: action.key)
                            }
                            .transition(.opacity)
                        }
                        JourneyProgressCard(journey: journey)
                        if let progress = milestones.value, progress.hasProgramMilestones {
                            MilestonesPanel(progress: progress, open: open)
                        }
                        ForEach(Phase.allCases) { phase in
                            PhaseSection(phase: phase, steps: journey.steps(in: phase), open: open)
                        }
                    }
                }
                .padding()
                .animation(.smooth, value: nextAction.value??.key)
                .animation(.smooth, value: isLoading)
                .readableWidth()
            }
            .refreshable { reload += 1 }
            .screenBackground()
            .navigationTitle(greeting)
            .navigationDestination(for: Tool.self) { ToolDetailView(tool: $0) }
            .sheet(item: $sheet) { sheet in
                ApplicationSheetView(sheet: sheet, jobs: jobs) { reload += 1 }
            }
        }
        .task(id: reload) { await user.run(app.backend.currentUser()) }
        .task(id: reload) { await activity.run(app.backend.activity()) }
        .task(id: reload) { await onboarding.run(app.backend.onboardingStatus()) }
        .task(id: reload) { await nextAction.run(app.backend.nextAction()) }
        .task(id: reload) { await milestones.run(app.backend.milestoneProgress()) }
        .task(id: reload) { await jobs.run(app.backend.jobApplications()) }
    }

    /// `firstName` of `jobSearch.getHome`: the first word of the name, else "Hola de nuevo".
    private var greeting: Text {
        let first = (user.value ?? nil)?.name?.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? ""
        return first.isEmpty ? Text("jobSearch.home.greetingNoName") : Text("jobSearch.home.greeting \(first)")
    }

    private func open(_ destination: JourneyDestination) {
        guard destination.isOpenable else { return }
        switch destination {
        case .tool(let tool): path.append(tool)
        case .onboarding: break
        case .newApplication: sheet = .new
        case .application(let id): sheet = .edit(id)
        }
    }
}

/// The application form opened from Inicio.
enum ApplicationSheet: Identifiable {
    case new
    case edit(JobApplicationID)

    var id: String {
        switch self {
        case .new: "new"
        case .edit(let id): id.rawValue
        }
    }

    enum Content: Equatable {
        /// Nil adds a new application.
        case form(JobApplication?)
        case loading
        case failed
    }

    /// An `.edit` sheet never falls back to the empty form: saving it would add a
    /// second application. `jobs` is nil until the query answers.
    func content(jobs: [JobApplication]?, failed: Bool) -> Content {
        guard case .edit(let id) = self else { return .form(nil) }
        if let job = jobs?.first(where: { $0.id == id }) { return .form(job) }
        return jobs == nil && !failed ? .loading : .failed
    }
}

/// The form once its application is in; until then a spinner, or the error with a retry.
private struct ApplicationSheetView: View {
    let sheet: ApplicationSheet
    let jobs: LiveQuery<[JobApplication]>
    let retry: () -> Void
    @Environment(\.dismiss) private var dismiss
    /// The application the form opened with: it stays if the list changes under it.
    @State private var opened: JobApplication?

    private var content: ApplicationSheet.Content {
        if let opened { return .form(opened) }
        return sheet.content(jobs: jobs.value, failed: jobs.error != nil)
    }

    var body: some View {
        switch content {
        case .form(let job):
            ApplicationFormView(job: job).onAppear { opened = job }
        case .loading:
            waiting { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        case .failed:
            waiting { ScrollView { LoadErrorView(retry: retry).padding() } }
        }
    }

    private func waiting(@ViewBuilder _ content: () -> some View) -> some View {
        NavigationStack {
            content()
                .screenBackground()
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("common.dialog.cancel") { dismiss() }
                    }
                }
        }
    }
}

// MARK: Next action

/// The next step (src/components/job-search/next-action-card.tsx).
private struct NextActionCard: View {
    let action: NextAction
    let open: (JourneyDestination) -> Void
    let dismiss: () async -> Void
    @State private var dismissing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            NextActionCopy.title(action).ttFont(.title3).foregroundStyle(Theme.foreground)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("home.nextAction.title")
            NextActionCopy.body(action)
                .ttFont(.subheadline)
                .foregroundStyle(Theme.mutedForeground)
                .fixedSize(horizontal: false, vertical: true)
            // Only when the app has the screen; otherwise the card just says what is next.
            if let destination = action.destination, destination.isOpenable {
                Button {
                    open(destination)
                } label: {
                    Text(verbatim: NextActionCopy.cta(action))
                }
                .buttonStyle(.primary)
                .accessibilityIdentifier("home.nextAction")
            }
            if action.isDismissible {
                Button {
                    dismissing = true
                    Task {
                        await dismiss()
                        dismissing = false
                    }
                } label: {
                    Text("jobSearch.nextAction.done")
                }
                .buttonStyle(.outline)
                .disabled(dismissing)
                .accessibilityIdentifier("home.nextAction.done")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
        .accessibilityElement(children: .contain)
    }
}

/// The web's copy for each next action (`jobSearch.nextAction.<kind>.*`).
enum NextActionCopy {
    static func title(_ action: NextAction) -> Text {
        let company = action.job?.company ?? ""
        switch action.kindValue {
        case .profile: return Text("jobSearch.nextAction.profile.title")
        case .interviewPrep: return Text("jobSearch.nextAction.interviewPrep.title \(company)")
        case .followUp: return Text("jobSearch.nextAction.followUp.title \(company)")
        case .cvRoast: return Text("jobSearch.nextAction.cvRoast.title")
        case .addApplication: return Text("jobSearch.nextAction.addApplication.title")
        case .tailorCv: return Text("jobSearch.nextAction.tailorCv.title \(company)")
        case .coverLetter: return Text("jobSearch.nextAction.coverLetter.title \(company)")
        case .markApplied: return Text("jobSearch.nextAction.markApplied.title \(company)")
        case .brandBoost: return Text("jobSearch.nextAction.brandBoost.title")
        case .anotherApplication, nil: return Text("jobSearch.nextAction.anotherApplication.title")
        }
    }

    /// `bodyKey` of next-action-card.tsx: CV Roast mentions the saved CV, Mi CV the roast score.
    static func body(_ action: NextAction) -> Text {
        let role = action.job?.role ?? ""
        let days = Int(action.params.days ?? 0)
        switch action.kindValue {
        case .profile: return Text("jobSearch.nextAction.profile.body")
        case .interviewPrep:
            let practice = Text("app.home.interviewPrep.practice \(role)")
            guard action.params.days != nil else { return practice }
            return Text("app.home.interviewPrep.when \(days)") + Text(verbatim: " ") + practice
        case .followUp: return Text("jobSearch.nextAction.followUp.body \(days)")
        case .cvRoast:
            return action.href.contains("source=saved") ? Text("jobSearch.nextAction.cvRoast.bodySaved") : Text("jobSearch.nextAction.cvRoast.body")
        case .addApplication: return Text("jobSearch.nextAction.addApplication.body")
        case .tailorCv:
            if let score = action.params.score.map({ Int($0) }) { return Text("jobSearch.nextAction.tailorCv.bodyScore \(score) \(role)") }
            return Text("jobSearch.nextAction.tailorCv.body \(role)")
        case .coverLetter: return Text("jobSearch.nextAction.coverLetter.body \(role)")
        case .markApplied: return Text("jobSearch.nextAction.markApplied.body")
        case .brandBoost: return Text("jobSearch.nextAction.brandBoost.body")
        case .anotherApplication, nil: return Text("jobSearch.nextAction.anotherApplication.body")
        }
    }

    static func cta(_ action: NextAction) -> String {
        switch action.kindValue {
        case .profile: String(localized: "jobSearch.nextAction.profile.cta")
        case .interviewPrep: String(localized: "jobSearch.nextAction.interviewPrep.cta")
        case .followUp: String(localized: "jobSearch.nextAction.followUp.cta")
        case .cvRoast: String(localized: "jobSearch.nextAction.cvRoast.cta")
        case .addApplication: String(localized: "jobSearch.nextAction.addApplication.cta")
        case .tailorCv: String(localized: "jobSearch.nextAction.tailorCv.cta")
        case .coverLetter: String(localized: "jobSearch.nextAction.coverLetter.cta")
        case .markApplied: String(localized: "jobSearch.nextAction.markApplied.cta")
        case .brandBoost: String(localized: "jobSearch.nextAction.brandBoost.cta")
        case .anotherApplication, nil: String(localized: "jobSearch.nextAction.anotherApplication.cta")
        }
    }
}

// MARK: Journey

/// "Tu camino": completed of total and the bar (mobile-journey-strip.tsx).
private struct JourneyProgressCard: View {
    let journey: Journey

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text("dashboard.journey.title").ttFont(.headline)
                Spacer()
                Text("dashboard.journey.progress \(journey.completedCount) \(journey.totalCount)")
                    .ttFont(.subheadline, monospacedDigit: true)
                    .foregroundStyle(Theme.mutedForeground)
            }
            ProgressView(value: Double(journey.completedCount), total: Double(max(journey.totalCount, 1)))
                .progressViewStyle(.meter)
                .animation(.smooth, value: journey.completedCount)
                .accessibilityHidden(true)
        }
        .card()
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("home.journey")
    }
}

private struct PhaseSection: View {
    let phase: Phase
    let steps: [JourneyStep]
    let open: (JourneyDestination) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(phase.nameKey).ttFont(.headline).accessibilityAddTraits(.isHeader)
                .padding(.bottom, 6)

            ForEach(steps) { step in
                if step.id != steps.first?.id { Divider().overlay(Theme.border) }
                if step.destination.isOpenable {
                    Button { open(step.destination) } label: { StepRow(step: step, opens: true) }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("journey.\(step.id)")
                } else {
                    StepRow(step: step, opens: false)
                        .accessibilityIdentifier("journey.\(step.id)")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }
}

private struct StepRow: View {
    let step: JourneyStep
    /// Tapping opens the tool: chevron and button trait.
    let opens: Bool

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.title3)
                .foregroundStyle(color)
                .symbolEffect(.bounce, value: step.status == .completed)
                .scaledWidth(28, relativeTo: .title3)
                // The symbol is the only sign of done or pending: VoiceOver reads it in words.
                .accessibilityLabel(status.map { Text($0) } ?? Text(verbatim: ""))
                .accessibilityHidden(status == nil)
                .accessibilityRemoveTraits(.isImage)
            VStack(alignment: .leading, spacing: 2) {
                Text(step.nameKey).ttFont(.body).foregroundStyle(Theme.foreground)
                if step.isCompletable, step.status == .current {
                    Text("dashboard.journey.status.current").ttFont(.caption).foregroundStyle(Theme.accentLink)
                }
            }
            Spacer(minLength: 8)
            if opens {
                RowChevron()
            }
        }
        .padding(.vertical, 8)
        .frame(minHeight: Theme.controlHeight)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(opens ? .isButton : [])
    }

    private var icon: String {
        guard step.isCompletable else { return step.symbol }
        switch step.status {
        case .completed: return "checkmark.circle.fill"
        case .current: return "circle.circle.fill"
        case .pending: return "circle"
        }
    }

    private var color: Color {
        guard step.isCompletable else { return Theme.mutedForeground }
        switch step.status {
        case .completed: return Theme.success
        case .current: return Theme.accentLink
        case .pending: return Theme.mutedForeground
        }
    }

    /// Nil for the current step, which says so in its own line, and for Recursos.
    private var status: LocalizedStringKey? {
        guard step.isCompletable else { return nil }
        switch step.status {
        case .completed: return "dashboard.journey.status.completed"
        case .current: return nil
        case .pending: return "dashboard.journey.status.pending"
        }
    }
}

#Preview {
    HomeView().environment(AppEnvironment.mock(signedIn: true))
}
