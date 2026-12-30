import SwiftUI

/// Setup of a voice interview, as on the web (voice-interview-setup.tsx), ready to
/// start with the candidatura's data: who it is for (role, company, what Marina has
/// read) and how (type, length, language), each with a "Cambiar" that opens its
/// fields in place, then minutes, privacy, consent and the start button.
/// Minutes come from `voiceInterviews.getMyQuota`. Out of minutes or not in the
/// plan shows a neutral note: no prices, plans or web links (App Store rules).
struct VoiceSetupView: View {
    let flow: MockInterviewFlow

    @Environment(AppEnvironment.self) private var app
    @State private var quota = LiveQuery<VoiceQuota?>()
    @State private var plan = LiveQuery<Entitlements>()
    @State private var context = LiveQuery<InterviewContext?>()
    @State private var pending = LiveQuery<PendingVoiceAnalysis?>()
    @State private var recent = LiveQuery<[MockInterviewSummary]>()
    @State private var values = VoiceSetupValues()
    @State private var touched = false
    @State private var editedWho: Set<VoiceSetupValues.WhoField> = []
    @State private var prefilled = false
    @State private var consent = false
    @State private var sections = VoiceSetupSections()
    @State private var contextWaitOver = false
    @State private var showAllCompanies = false
    @FocusState private var focusedField: Field?
    @AccessibilityFocusState private var voiceOverFocus: SetupFocus?

    private enum Field { case companyName, role }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                if plan.value?.blocked == true || quota.value??.limitSeconds == 0 {
                    Text("app.tools.mockInterview.desc").ttFont(.body).foregroundStyle(Theme.mutedForeground)
                    NotInPlanNote()
                } else {
                    if let pendingCall = pending.value ?? nil {
                        PendingReportCard(pending: pendingCall) { flow.prepareMissingReport(pendingCall.sessionId) }
                    }
                    if waitingForContext {
                        SkeletonStack(heights: [72, 44])
                    } else {
                        VStack(alignment: .leading, spacing: 20) {
                            whoSection
                            howSection
                        }
                        beforeStart
                    }
                }
                history
            }
            .padding()
            .readableWidth()
        }
        .scrollDismissesKeyboard(.interactively)
        #if DEBUG
        .uiTestScrollAnchor()
        #endif
        .task { await quota.run(app.backend.voiceQuota()) }
        .task { await plan.run(app.backend.entitlements()) }
        .task { await context.run(app.backend.interviewContext(jobApplication: nil)) }
        .task { await pending.run(app.backend.pendingVoiceAnalysis()) }
        .task { await recent.run(app.backend.recentMockInterviews()) }
        .task {
            try? await Task.sleep(for: .seconds(2))
            contextWaitOver = true
        }
        .onAppear(perform: restore)
        .onChange(of: focusedField) { _, field in
            if field != nil { sections.holdWho(values) }
        }
        .onChange(of: context.value ?? nil) { _, loaded in applyDefaults(loaded) }
    }

    // MARK: Sections

    /// The candidatura fills the form a moment after it opens: wait for it (briefly, a
    /// slow connection must not hide the form) instead of opening "who" and closing it.
    private var waitingForContext: Bool {
        !context.hasLoaded && !contextWaitOver && !touched && flow.config == nil
    }

    @ViewBuilder
    private var whoSection: some View {
        if sections.whoOpen(values) {
            VStack(alignment: .leading, spacing: 20) {
                if let context = context.value ?? nil {
                    applicationField(context)
                }
                if chosenApplication == nil {
                    companyField
                }
                roleField
                if let context = context.value ?? nil {
                    cvField(context)
                }
                if !values.whoMissing {
                    doneButton(for: "tools.mockInterview.setup.roleLabel", identifier: "interview.who.done") {
                        focusedField = nil
                        withAnimation(.snappy) { sections.finishWho(values) }
                        moveVoiceOver(to: .who)
                    }
                }
            }
        } else {
            SetupSummaryRow(
                changeLabel: "tools.mockInterview.setup.changeWho",
                identifier: "interview.who",
                focus: $voiceOverFocus,
                focusValue: .who,
                onChange: {
                    withAnimation(.snappy) { sections.openWho() }
                    moveVoiceOver(to: (context.value ?? nil) == nil ? .company : .whoFields)
                }
            ) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: values.trimmedRole).ttFont(.title3)
                    companyText?.ttFont(.body)
                    if let context = context.value ?? nil {
                        contextSummary(context).ttFont(.footnote).foregroundStyle(Theme.mutedForeground)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var howSection: some View {
        if sections.howOpen {
            VStack(alignment: .leading, spacing: 20) {
                howFields
                doneButton(for: "tools.mockInterview.setup.typeLabel", identifier: "interview.how.done") {
                    withAnimation(.snappy) { sections.howOpen = false }
                    moveVoiceOver(to: .how)
                }
            }
        } else {
            SetupSummaryRow(
                changeLabel: "tools.mockInterview.setup.changeHow",
                identifier: "interview.how",
                focus: $voiceOverFocus,
                focusValue: .how,
                onChange: {
                    withAnimation(.snappy) { sections.howOpen = true }
                    moveVoiceOver(to: .howFields)
                }
            ) {
                howText.ttFont(.body)
            }
        }
    }

    private func doneButton(for subject: LocalizedStringKey, identifier: String, action: @escaping () -> Void) -> some View {
        Button("tools.mockInterview.setup.contextDone", action: action)
            .buttonStyle(.outline)
            .accessibilityLabel(Text("tools.mockInterview.setup.contextDone") + Text(verbatim: ", ") + Text(subject))
            .accessibilityIdentifier(identifier)
    }

    /// Nil for "Otra empresa" without a name: there is no company to show.
    private var companyText: Text? {
        guard let company = values.company else { return nil }
        guard company == .general else { return Text(InterviewText.company(company)) }
        let name = values.companyName.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? nil : Text(verbatim: name)
    }

    /// After "Cambiar" or "Listo" VoiceOver goes on where the user was: the opened fields or
    /// the row's button. A section that opens by itself does not take the focus.
    private func moveVoiceOver(to target: SetupFocus) {
        Task {
            // The target is on screen only once the transition ends.
            try? await Task.sleep(for: .milliseconds(400))
            voiceOverFocus = target
        }
    }

    /// "Mixta, 15 min, Español".
    private var howText: Text {
        let details = values.howSummary(trial: isTrial).map(howDetail)
        return details.dropFirst().reduce(details[0]) { line, detail in line + Text(verbatim: ", ") + detail }
    }

    private func howDetail(_ detail: HowDetail) -> Text {
        switch detail {
        case .interviewType(let type): Text(InterviewText.typeLabel(type))
        case .length(let minutes): Text("tools.mockInterview.setup.lengthOption \(minutes)")
        case .language(let language): Text(verbatim: language.nativeName)
        case .level(let level): Text(InterviewText.seniority(level))
        case .liveTips: Text("tools.mockInterview.setup.liveFeedbackLabel")
        }
    }

    private func applicationField(_ context: InterviewContext) -> some View {
        field("tools.mockInterview.setup.applicationLabel") {
            MenuField(label: "tools.mockInterview.setup.applicationLabel", value: applicationName(context)) {
                Picker("tools.mockInterview.setup.applicationLabel", selection: applicationBinding(context)) {
                    Text("tools.mockInterview.setup.applicationNone").tag(JobApplicationID?.none)
                    ForEach(context.applications) { item in
                        Text(verbatim: JobApplication.roleAtCompany(role: item.role, company: item.company)).tag(JobApplicationID?.some(item.id))
                    }
                }
            }
            .accessibilityFocused($voiceOverFocus, equals: .whoFields)
            .accessibilityIdentifier("interview.application")
        }
    }

    /// The CV Marina reads; with none to choose, how to add one.
    @ViewBuilder
    private func cvField(_ context: InterviewContext) -> some View {
        if context.cvOptions.isEmpty {
            contextSummary(context).ttFont(.footnote).foregroundStyle(Theme.mutedForeground)
        } else {
            field("tools.mockInterview.setup.cvLabel") {
                MenuField(label: "tools.mockInterview.setup.cvLabel", value: cvName(context)) {
                    Picker("tools.mockInterview.setup.cvLabel", selection: cvBinding(context)) {
                        ForEach(context.cvOptions, id: \.self) { option in
                            cvOptionLabel(option)
                                .tag(CVChoice(kind: option.kind, id: option.id) ?? .noCV)
                        }
                        Text("tools.mockInterview.setup.cvNone").tag(CVChoice.noCV)
                    }
                }
                .accessibilityIdentifier("interview.cv")
            }
        }
    }

    private func applicationName(_ context: InterviewContext) -> Text {
        guard let item = context.applications.first(where: { $0.id == values.applicationId }) else {
            return Text("tools.mockInterview.setup.applicationNone")
        }
        return Text(verbatim: JobApplication.roleAtCompany(role: item.role, company: item.company))
    }

    private func cvName(_ context: InterviewContext) -> Text {
        let choice = cvBinding(context).wrappedValue
        guard choice != .noCV, let option = context.cvOptions.first(where: { CVChoice(kind: $0.kind, id: $0.id) == choice }) else {
            return Text("tools.mockInterview.setup.cvNone")
        }
        return cvOptionLabel(option)
    }

    private func contextSummary(_ context: InterviewContext) -> Text {
        let cv = VoiceSetupValues.resolveCv(context, applicationId: values.applicationId, choice: values.cv)
        let application = context.applications.first { $0.id == values.applicationId }
        let offerCompany = application?.hasDescription == true ? application?.company : nil
        let date = cv.map { shortDate($0.updatedAt) } ?? ""
        switch (cv, offerCompany) {
        case (.some, let company?): return Text("tools.mockInterview.setup.contextCvAndOffer \(date) \(company)")
        case (.some, nil): return Text("tools.mockInterview.setup.contextCvOnly \(date)")
        case (nil, let company?): return Text("app.interview.contextOfferNoCv \(company)")
        case (nil, nil): return Text("app.interview.contextNoCv")
        }
    }

    /// The candidatura the interview is for, as the context lists it: its company is the interview's.
    private var chosenApplication: InterviewContext.Application? {
        guard let id = values.applicationId else { return nil }
        return (context.value ?? nil)?.applications.first { $0.id == id }
    }

    private var companyField: some View {
        field("tools.mockInterview.setup.companyTitle") {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 8)], spacing: 8) {
                ForEach(values.companyChips(expanded: showAllCompanies), id: \.self) { chip in
                    companyChip(chip)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityFocused($voiceOverFocus, equals: .company)
            if values.company == .general {
                TextField("tools.mockInterview.companyNameLabel", text: companyNameBinding, prompt: Text("tools.mockInterview.companyNamePlaceholder").foregroundStyle(Theme.mutedForeground))
                    .textContentType(.organizationName)
                    .focused($focusedField, equals: .companyName)
                    .fieldStyle()
                    .accessibilityIdentifier("interview.companyName")
            }
        }
    }

    private var roleField: some View {
        field("tools.mockInterview.setup.roleLabel") {
            TextField("tools.mockInterview.setup.roleLabel", text: whoBinding(\.role, .role), prompt: Text("tools.mockInterview.setup.rolePlaceholder").foregroundStyle(Theme.mutedForeground))
                .textContentType(.jobTitle)
                .focused($focusedField, equals: .role)
                .fieldStyle()
                .accessibilityIdentifier("interview.role")
        }
    }

    private func companyChip(_ chip: CompanyChip) -> some View {
        let selected = values.isSelected(chip)
        return Button {
            if chip == .more {
                withAnimation(.smooth) { showAllCompanies = true }
            } else {
                updateWho([.company]) { $0.choose(chip) }
            }
        } label: {
            Group {
                switch chip {
                case .company(let company): Text(InterviewText.company(company))
                case .more: Text("app.interview.moreCompanies")
                }
            }
            .ttFont(.subheadlineBold)
            .lineLimit(2)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, minHeight: Theme.controlHeight)
            .padding(.horizontal, 8)
            // Selected: the accent fill the filter chips use (dark text on teal, 6.1:1),
            // not a tint and border that barely differ from the other chips.
            .foregroundStyle(selected ? Theme.accentForeground : (chip == .more ? Theme.accentLink : Theme.foreground))
            .background(selected ? Theme.accent : Theme.muted, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(chipIdentifier(chip))
    }

    private func chipIdentifier(_ chip: CompanyChip) -> String {
        switch chip {
        case .company(let company): "interview.company.\(company.rawValue)"
        case .more: "interview.company.more"
        }
    }

    private var howFields: some View {
        VStack(alignment: .leading, spacing: 20) {
            field("tools.mockInterview.setup.seniorityLabel") {
                MenuField(
                    label: "tools.mockInterview.setup.seniorityLabel",
                    value: values.seniority.map { Text(InterviewText.seniority($0)) } ?? Text("tools.mockInterview.setup.seniorityAny")
                ) {
                    Picker("tools.mockInterview.setup.seniorityLabel", selection: binding(\.seniority)) {
                        Text("tools.mockInterview.setup.seniorityAny").tag(VoiceSessionRequest.Seniority?.none)
                        ForEach(VoiceSessionRequest.Seniority.allCases, id: \.self) { level in
                            Text(InterviewText.seniority(level)).tag(VoiceSessionRequest.Seniority?.some(level))
                        }
                    }
                }
                .accessibilityFocused($voiceOverFocus, equals: .howFields)
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("tools.mockInterview.setup.typeLabel").ttFont(.subheadlineBold)
                ForEach(VoiceSessionRequest.InterviewType.allCases, id: \.self) { type in
                    choiceRow(selected: values.interviewType == type) {
                        update { $0.interviewType = type }
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(InterviewText.typeLabel(type)).ttFont(.subheadlineBold)
                            Text(InterviewText.typeDescription(type)).ttFont(.footnote).foregroundStyle(Theme.mutedForeground)
                        }
                    }
                }
            }

            if !isTrial {
                VStack(alignment: .leading, spacing: 8) {
                    Text("tools.mockInterview.setup.lengthLabel").ttFont(.subheadlineBold)
                    Picker(selection: binding(\.durationMinutes)) {
                        ForEach(VoiceSetupValues.lengths, id: \.self) { minutes in
                            Text("tools.mockInterview.setup.lengthOption \(minutes)").tag(minutes)
                        }
                    } label: {
                        Text("tools.mockInterview.setup.lengthLabel")
                    }
                    .pickerStyle(.segmented)
                }
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("tools.mockInterview.setup.languageLabel").ttFont(.subheadlineBold)
                Picker(selection: binding(\.language)) {
                    ForEach(AppLanguage.allCases) { language in
                        Text(verbatim: language.nativeName).tag(language)
                    }
                } label: {
                    Text("tools.mockInterview.setup.languageLabel")
                }
                .pickerStyle(.segmented)
            }

            CheckboxRow(isOn: binding(\.liveFeedback)) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("tools.mockInterview.setup.liveFeedbackLabel").ttFont(.subheadlineBold)
                    Text("tools.mockInterview.setup.liveFeedbackHint").ttFont(.footnote).foregroundStyle(Theme.mutedForeground)
                }
            }
            .accessibilityIdentifier("interview.liveFeedback")
        }
    }

    /// Minutes left, what happens with the data, then the consent and the start button.
    private var beforeStart: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let quota = quota.value ?? nil {
                quotaLine(VoiceQuotaState(quota, durationMinutes: values.durationMinutes))
            }
            Text("app.interview.privacy").ttFont(.footnote).foregroundStyle(Theme.mutedForeground)
            if let quota = quota.value ?? nil, VoiceQuotaState(quota, durationMinutes: values.durationMinutes) == .exhausted {
                outOfMinutes
            } else {
                startSection
            }
        }
    }

    @ViewBuilder
    private func quotaLine(_ state: VoiceQuotaState) -> some View {
        switch state {
        case .available(let minutes, let cap):
            VStack(alignment: .leading, spacing: 2) {
                Text("tools.mockInterview.setup.quotaRemaining \(minutes)")
                if let cap {
                    Text("tools.mockInterview.setup.quotaCap \(cap)")
                }
            }
            .ttFont(.footnote)
            .foregroundStyle(Theme.foreground)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("interview.quota")
        case .unlimited, .exhausted:
            EmptyView()
        }
    }

    /// Neutral: what happened, no plans, prices or links (App Store rules).
    private var outOfMinutes: some View {
        Text("tools.mockInterview.setup.exhaustedTitle")
            .ttFont(.headline)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("interview.exhausted")
    }

    private var startSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            // The same warning and consent checkbox as CV Roast, with the locale-aware privacy link.
            LaunchConsent(
                checked: $consent,
                privacyURL: app.config.privacyURL,
                understandKey: "tools.common.consent.understand",
                identifier: "interview.consent"
            )

            if let missing = values.missingWho {
                Text(missing == .company ? LocalizedStringKey("tools.mockInterview.setup.companyRequired") : LocalizedStringKey("tools.mockInterview.setup.roleRequired"))
                    .ttFont(.footnote)
                    .foregroundStyle(Theme.mutedForeground)
                    .accessibilityIdentifier("interview.missing")
            }
            Button("tools.mockInterview.setup.start") {
                focusedField = nil
                if let config = values.config(context.value ?? nil) { flow.start(config) }
            }
            .buttonStyle(.primary)
            .disabled(!canStart)
            .accessibilityIdentifier("interview.start")
            Text("tools.mockInterview.setup.prepHint").ttFont(.footnote).foregroundStyle(Theme.mutedForeground)
        }
    }

    @ViewBuilder
    private var history: some View {
        if let sessions = recent.value, !sessions.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                InterviewSectionTitle("tools.common.pastSessions.title")
                ForEach(sessions) { session in
                    NavigationLink(value: session.id) {
                        HStack(spacing: 12) {
                            Text(verbatim: "\(Int(session.score))")
                                .ttFont(.title3, monospacedDigit: true)
                                .foregroundStyle(Theme.scoreTone(session.score))
                                .accessibilityLabel(Text(verbatim: "\(Int(session.score))/100"))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(verbatim: session.question).ttFont(.subheadlineBold).lineLimit(2)
                                Text(verbatim: InterviewCompany.label(for: session.company, typedName: session.company) ?? session.company)
                                    .ttFont(.footnote)
                                    .foregroundStyle(Theme.mutedForeground)
                            }
                            Spacer()
                            Text(session.createdAt.convexDate, format: .relative(presentation: .named))
                                .ttFont(.caption)
                                .foregroundStyle(Theme.mutedForeground)
                            RowChevron()
                        }
                        .foregroundStyle(Theme.foreground)
                        .card(padding: 12)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("interview.history.\(session.id.rawValue)")
                }
            }
        }
    }

    // MARK: Pieces

    private func field<Content: View>(_ label: LocalizedStringKey, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).ttFont(.subheadlineBold)
            content()
        }
    }

    private func choiceRow<Label: View>(selected: Bool, action: @escaping () -> Void, @ViewBuilder label: () -> Label) -> some View {
        Button(action: action) {
            HStack {
                label()
                Spacer()
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(selected ? Theme.accentLink : Theme.mutedForeground)
                    .accessibilityHidden(true)
            }
            .foregroundStyle(Theme.foreground)
            .padding(12)
            .frame(maxWidth: .infinity, minHeight: Theme.controlHeight, alignment: .leading)
            .background(selected ? Theme.accent.opacity(0.12) : Theme.muted, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous).strokeBorder(selected ? Theme.accent : .clear))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func cvOptionLabel(_ option: InterviewContext.CVOption) -> Text {
        let date = shortDate(option.updatedAt)
        return Text("app.interview.cvOption \(option.title) \(date)")
    }

    private func shortDate(_ millis: Double) -> String {
        millis.convexDate.formatted(.dateTime.day().month(.abbreviated))
    }

    // MARK: State

    private var isTrial: Bool { (quota.value ?? nil)?.trial == true }

    private var canStart: Bool {
        guard values.company != nil, !values.roleMissing, consent, quota.hasLoaded else { return false }
        if let quota = quota.value ?? nil, VoiceQuotaState(quota, durationMinutes: values.durationMinutes) == .exhausted { return false }
        return true
    }

    private func update(_ change: (inout VoiceSetupValues) -> Void) {
        change(&values)
        touched = true
    }

    /// An edit in "who": it stays open while the user works in it, and a late prefill
    /// leaves these fields alone.
    private func updateWho(_ fields: Set<VoiceSetupValues.WhoField>, _ change: (inout VoiceSetupValues) -> Void) {
        sections.holdWho(values)
        editedWho.formUnion(fields)
        update(change)
    }

    private func binding<T>(_ path: WritableKeyPath<VoiceSetupValues, T>) -> Binding<T> {
        Binding(get: { values[keyPath: path] }, set: { newValue in update { $0[keyPath: path] = newValue } })
    }

    private func whoBinding(_ path: WritableKeyPath<VoiceSetupValues, String>, _ field: VoiceSetupValues.WhoField) -> Binding<String> {
        Binding(get: { values[keyPath: path] }, set: { newValue in
            // The text field also sets its text when it only gains or loses the focus.
            guard newValue != values[keyPath: path] else { return }
            updateWho([field]) { $0[keyPath: path] = newValue }
        })
    }

    private var companyNameBinding: Binding<String> {
        Binding(get: { values.companyName }, set: { newValue in
            guard newValue != values.companyName else { return }
            updateWho([.company]) {
                $0.companyName = newValue
                $0.clearApplication()
            }
        })
    }

    private func applicationBinding(_ context: InterviewContext) -> Binding<JobApplicationID?> {
        Binding(get: { values.applicationId }, set: { id in
            updateWho(Set(VoiceSetupValues.WhoField.allCases)) { values in
                if let application = context.applications.first(where: { $0.id == id }) {
                    values.apply(application)
                } else {
                    values.clearApplication()
                }
            }
        })
    }

    private func cvBinding(_ context: InterviewContext) -> Binding<CVChoice> {
        Binding(get: {
            let resolved = VoiceSetupValues.resolveCv(context, applicationId: values.applicationId, choice: values.cv)
            return resolved.flatMap { CVChoice(kind: $0.kind, id: $0.id) } ?? .noCV
        }, set: { choice in updateWho([]) { $0.cv = choice } })
    }

    /// Back from a call, the form keeps what the user chose.
    private func restore() {
        guard let config = flow.config, !touched else { return }
        values.company = config.company
        values.companyName = config.companyName ?? ""
        values.role = config.role
        values.seniority = config.seniority
        values.interviewType = config.interviewType
        values.durationMinutes = config.durationMinutes
        values.language = config.language
        values.applicationId = config.jobApplicationId
        values.cv = config.cv
        values.liveFeedback = config.liveFeedback
        touched = true
        editedWho = Set(VoiceSetupValues.WhoField.allCases)
        prefilled = true
    }

    /// The most recent open candidatura fills, once, what the user has not edited of company and role.
    private func applyDefaults(_ context: InterviewContext?) {
        guard let context else { return }
        values.follow(context, keeping: editedWho, prefilled: &prefilled)
    }
}

/// Where VoiceOver goes when a part of the setup opens or closes.
private enum SetupFocus: Hashable {
    /// The "Cambiar" of each closed row.
    case who, how
    /// The first field of each open one; `company` when there is no candidatura list to start with.
    case whoFields, howFields, company
}

/// A closed part of the setup: what it is set to, and "Cambiar". At accessibility text
/// sizes the button goes under the text, which needs the whole width.
private struct SetupSummaryRow<Summary: View>: View {
    /// The button's VoiceOver label: the screen has two "Cambiar".
    let changeLabel: LocalizedStringKey
    let identifier: String
    let focus: AccessibilityFocusState<SetupFocus?>.Binding
    let focusValue: SetupFocus
    let onChange: () -> Void
    @ViewBuilder let summary: Summary
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        layout {
            summary
                .foregroundStyle(Theme.foreground)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier(identifier)
            Button("tools.mockInterview.setup.contextChange", action: onChange)
                .linkButton()
                .ttFont(.subheadlineBold)
                .tint(Theme.accentLink)
                .accessibilityLabel(Text(changeLabel))
                .accessibilityFocused(focus, equals: focusValue)
                .accessibilityIdentifier("\(identifier).change")
        }
    }
}

/// A finished call that still has no report (the user left before its analysis).
struct PendingReportCard: View {
    let pending: PendingVoiceAnalysis
    let onPrepare: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            title.ttFont(.subheadline)
            Button("tools.mockInterview.pending.prepare", action: onPrepare)
                .buttonStyle(.outline)
                .accessibilityIdentifier("interview.pending.prepare")
        }
        .card()
    }

    private var title: Text {
        let role = pending.role.trimmingCharacters(in: .whitespacesAndNewlines)
        if let company = InterviewCompany.label(for: pending.company, typedName: pending.companyName) {
            return Text("app.interview.pendingTitle \(role) \(company)")
        }
        return Text("tools.mockInterview.pending.titleNoCompany \(role)")
    }
}
