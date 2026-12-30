import SwiftUI

/// CV Roast: the form, the wait, the result and the recent roasts (web `/cv-roast`).
struct CVRoastView: View {
    @Environment(AppEnvironment.self) private var app
    @Environment(\.scenePhase) private var scenePhase
    @State private var flow = CVRoastFlow()
    @State private var recent = LiveQuery<[CVRoastSummary]>()
    @State private var plan = LiveQuery<Entitlements>()
    @State private var jobs = LiveQuery<[JobApplication]>()
    /// Opened from an application (web `?jobId=`): it preselects that application.
    var jobApplicationId: JobApplicationID?

    init(jobApplicationId: JobApplicationID? = nil) {
        self.jobApplicationId = jobApplicationId
    }

    var body: some View {
        Group {
            switch flow.stage {
            case .form:
                CVRoastForm(flow: flow, recent: recent.value ?? [], applications: openApplications, isLocked: isLocked)
            case .submitting:
                CVRoastAnalyzingView(state: nil)
            case .analyzing:
                CVRoastAnalyzingView(state: flow.jobState)
            case .result(let id):
                RoastResultView(id: id, isHistoryView: false) { flow.reset() }
            case .failed(let failure):
                CVRoastErrorView(failure: failure) { flow.backToForm() }
            }
        }
        .animation(.smooth, value: flow.stage)
        .screenBackground()
        .navigationTitle("nav.links.cvRoast")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if case .result = flow.stage {
                Button("common.buttons.analyzeAnother") { flow.reset() }
                    .accessibilityIdentifier("cvRoast.analyzeAnother")
            }
        }
        // Polls while the app is in front; leaving the screen or the app stops it, coming back resumes.
        .task(id: PollKey(stage: flow.stage, active: scenePhase == .active)) {
            guard scenePhase == .active else { return }
            await flow.follow(backend: app.backend)
        }
        .onAppear {
            flow.restore(for: app.session.userId)
            #if DEBUG
            switch UITestRoute.current {
            case .cvRoastResult?: flow.show(MockData.roast._id)
            case .cvRoastError?: flow.showFailureForUITests(.generic)
            default: break
            }
            #endif
        }
        .task { await recent.run(app.backend.recentCVRoasts()) }
        .task { await plan.run(app.backend.entitlements()) }
        .task { await jobs.run(app.backend.jobApplications()) }
        .onChange(of: jobs.value) { _, _ in preselectApplication() }
        .sensoryFeedback(.success, trigger: resultShown)
        #if DEBUG
        // CI simulators ignore `XCUIDevice.appearance`; the dark screenshot asks for it here.
        .preferredColorScheme(ProcessInfo.processInfo.arguments.contains("-UITestDarkMode") ? .dark : nil)
        #endif
    }

    private var isLocked: Bool { plan.value?.isLocked(.cvRoast) ?? false }

    private var resultShown: Bool {
        if case .result = flow.stage { true } else { false }
    }

    /// Applications a roast can still help (web `LINKABLE_STATUSES`), latest first.
    private var openApplications: [JobApplication] {
        (jobs.value ?? [])
            .filter { ![.rejected, .closed].contains($0.status.normalized) }
            .sorted { $0.updatedAt > $1.updatedAt }
    }

    private func preselectApplication() {
        guard let jobApplicationId, flow.options.application == nil,
              let job = jobs.value?.first(where: { $0._id == jobApplicationId }) else { return }
        flow.options.application = job
        if flow.options.targetRole.isEmpty { flow.options.targetRole = String(job.role.prefix(CVRoastOptions.targetRoleLimit)) }
    }
}

private struct PollKey: Hashable {
    let jobId: AIJobID?
    let active: Bool

    init(stage: CVRoastFlow.Stage, active: Bool) {
        if case .analyzing(let pending) = stage { jobId = pending.jobId } else { jobId = nil }
        self.active = active
    }
}

// MARK: - Form

private struct CVRoastForm: View {
    @Environment(AppEnvironment.self) private var app
    @Environment(\.dynamicTypeSize) private var typeSize
    @Bindable var flow: CVRoastFlow
    let recent: [CVRoastSummary]
    let applications: [JobApplication]
    let isLocked: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("app.tools.cvRoast.desc").ttFont(.body).foregroundStyle(Theme.mutedForeground)

                if isLocked {
                    NotInPlanNote()
                } else {
                    CVSourcePicker(flow: flow)

                    if flow.file != nil {
                        options
                    }

                    if let notice = flow.notice {
                        CVRoastNotice(failure: notice)
                    }

                    if flow.file != nil {
                        LaunchConsent(checked: $flow.consent, privacyURL: app.config.privacyURL)
                        Button("features.cvRoast.cta") {
                            Task { await flow.submit(backend: app.backend, webAPI: app.webAPI) }
                        }
                        .buttonStyle(.primary)
                        .disabled(!flow.canSubmit)
                        .accessibilityIdentifier("cvRoast.submit")
                    }
                }

                if !recent.isEmpty {
                    PastRoasts(roasts: recent)
                }
            }
            .padding()
            .readableWidth()
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private var options: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 10) {
                FieldLabel("tools.cvRoast.form.brutalityLabel")
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: typeSize.isAccessibilitySize ? 1 : 2), spacing: 8) {
                    ForEach(CVRoastRequest.Brutality.allCases, id: \.self) { level in
                        BrutalityOption(level: level, selected: flow.options.brutality == level) {
                            flow.options.brutality = level
                        }
                    }
                }
            }
            .sensoryFeedback(.selection, trigger: flow.options.brutality)

            VStack(alignment: .leading, spacing: 8) {
                FieldLabel("tools.cvRoast.form.targetRoleLabel")
                TextField("tools.cvRoast.form.targetRoleLabel", text: targetRole, prompt: Text("tools.cvRoast.form.targetRolePlaceholder").foregroundStyle(Theme.mutedForeground))
                    .textInputAutocapitalization(.sentences)
                    .submitLabel(.done)
                    .fieldStyle()
                    .accessibilityIdentifier("cvRoast.targetRole")
            }

            if !applications.isEmpty {
                ApplicationField(selection: application, applications: applications)
            }
        }
    }

    private var targetRole: Binding<String> {
        Binding {
            flow.options.targetRole
        } set: {
            flow.options.targetRole = String($0.prefix(CVRoastOptions.targetRoleLimit))
        }
    }

    private var application: Binding<JobApplication?> {
        Binding {
            flow.options.application
        } set: { job in
            flow.options.application = job
            // Like the web, the application's role fills an empty target role.
            if let job, flow.options.targetRole.isEmpty {
                flow.options.targetRole = String(job.role.prefix(CVRoastOptions.targetRoleLimit))
            }
        }
    }
}

private struct FieldLabel: View {
    let key: LocalizedStringKey

    init(_ key: LocalizedStringKey) {
        self.key = key
    }

    var body: some View {
        Text(key).ttFont(.subheadlineBold).accessibilityAddTraits(.isHeader)
    }
}

private struct BrutalityOption: View {
    let level: CVRoastRequest.Brutality
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(level.label)
                .ttFont(.bodyBold)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.horizontal, 12)
                .frame(maxWidth: .infinity, minHeight: Theme.controlHeight)
                .foregroundStyle(selected ? Theme.accentForeground : Theme.foreground)
                .background(selected ? Theme.accent : Theme.muted, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("cvRoast.brutality.\(level.rawValue)")
    }
}

extension CVRoastRequest.Brutality {
    /// `formOptions.brutality.*`.
    var label: LocalizedStringKey {
        switch self {
        case .gentle: "formOptions.brutality.gentle"
        case .honest: "formOptions.brutality.honest"
        case .brutal: "formOptions.brutality.brutal"
        case .savage: "formOptions.brutality.savage"
        }
    }
}

/// The application the roast is for (web `?jobId=` + `JobAppBanner`).
private struct ApplicationField: View {
    @Binding var selection: JobApplication?
    let applications: [JobApplication]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            FieldLabel("app.cvRoast.application.label")
            MenuField(label: "app.cvRoast.application.label", value: selection.map { Text(verbatim: $0.roleAtCompany) } ?? Text("app.cvRoast.application.none")) {
                Button("app.cvRoast.application.none") { selection = nil }
                ForEach(applications) { job in
                    Button { selection = job } label: { Text(verbatim: job.roleAtCompany) }
                }
            }
            .accessibilityIdentifier("cvRoast.application")
        }
    }
}

/// A form-level problem: the plan note stays neutral, the rest read as errors.
struct CVRoastNotice: View {
    let failure: CVRoastFailure

    var body: some View {
        if failure == .planLimit {
            Label {
                Text("app.cvRoast.planLimit").ttFont(.footnote)
            } icon: {
                Image(systemName: "lock.fill").symbolFont(.footnote)
            }
            .foregroundStyle(Theme.mutedForeground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .card(padding: 12)
            .accessibilityIdentifier("cvRoast.planLimit")
        } else {
            ErrorText(key: failure.messageKey)
        }
    }
}

extension CVRoastFailure {
    /// The catalog key of the message (web wording where the web has it).
    var messageKey: String {
        switch self {
        case .fileType: "errors.validation.cvFileType"
        case .fileTooLarge: "app.cvRoast.error.fileTooLarge"
        case .unreadable: "app.cvRoast.error.unreadable"
        case .scanned: "tools.cvRoast.errors.scannedPdf"
        case .planLimit: "app.cvRoast.planLimit"
        case .rateLimited: "errors.api.rateLimit"
        case .sessionExpired: "tools.common.pdf.errors.unauthorized"
        case .offline: "app.auth.error.network"
        case .cvTooLong: "tools.cvRoast.errors.cvTooLong"
        case .requestTooLarge: "app.cvRoast.error.requestTooLarge"
        case .aiDisabled: "errors.jobError.aiDisabled"
        case .timedOut: "errors.jobError.timeout"
        case .generic: "app.cvRoast.failed.generic"
        }
    }
}

// MARK: - History

/// `cvRoasts.getMyRecent` (the latest five), each opening `cvRoasts.getById`.
private struct PastRoasts: View {
    let roasts: [CVRoastSummary]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("tools.common.pastSessions.title").ttFont(.title3).accessibilityAddTraits(.isHeader)
            ForEach(roasts) { roast in
                NavigationLink {
                    RoastDetailScreen(id: roast.id)
                } label: {
                    PastRoastRow(roast: roast)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("cvRoast.history.row")
            }
        }
    }
}

private struct PastRoastRow: View {
    let roast: CVRoastSummary

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: roast.title ?? roast.verdict).ttFont(.subheadlineBold).lineLimit(2)
                Text(roast.createdAt.convexDate, format: .relative(presentation: .named))
                    .ttFont(.caption)
                    .foregroundStyle(Theme.mutedForeground)
            }
            Spacer(minLength: 0)
            Group {
                if let level = CVRoastRequest.Brutality(rawValue: roast.brutalityLevel) {
                    Text(level.label)
                } else {
                    Text(verbatim: roast.brutalityLevel)
                }
            }
            .ttFont(.subheadline)
            .foregroundStyle(Theme.mutedForeground)
            RowChevron()
        }
        .card(padding: 12)
        .accessibilityElement(children: .combine)
    }
}

/// A saved roast (web `/cv-roast/[id]`).
private struct RoastDetailScreen: View {
    @Environment(\.dismiss) private var dismiss
    let id: CVRoastID

    var body: some View {
        RoastResultView(id: id, isHistoryView: true) { dismiss() }
            .screenBackground()
            .navigationTitle("nav.links.cvRoast")
            .navigationBarTitleDisplayMode(.inline)
    }
}

#Preview("Form") {
    NavigationStack { CVRoastView() }.environment(AppEnvironment.mock(signedIn: true))
}
