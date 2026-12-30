import SwiftUI

/// Add or edit an application (`jobApplications.create` / `update` / `remove`),
/// with the fields of the web's form and progress section, plus an optional
/// on-device reminder before the interview.
struct ApplicationFormView: View {
    /// Nil adds a new application.
    let job: JobApplication?

    @Environment(AppEnvironment.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var draft = ApplicationDraft()
    @State private var loaded = false
    @State private var saving = false
    @State private var errorKey: String?
    @State private var reminder = false
    @State private var reminderDenied = false
    @State private var confirmingDelete = false
    @State private var confirmingDiscard = false
    /// What the form showed when it opened: Cancel asks before throwing edits away.
    @State private var original = ApplicationDraft()
    @State private var originalReminder = false
    @State private var newSave = NewApplicationSave()
    @FocusState private var focus: Field?

    private enum Field: Hashable { case company, role, location, url, salaryMin, salaryMax, notes }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent {
                        TextField("", text: limited(\.company, ApplicationDraft.Limit.company), prompt: Text("common.labels.required").foregroundStyle(Theme.mutedForeground))
                            .multilineTextAlignment(.trailing)
                            .focused($focus, equals: .company)
                            .textContentType(.organizationName)
                            .submitLabel(.next)
                            .onSubmit { focus = .role }
                            .accessibilityLabel(Text("tools.jobTracker.fields.company"))
                            .accessibilityIdentifier("applications.company")
                    } label: {
                        Text("tools.jobTracker.fields.company")
                    }
                    LabeledContent {
                        TextField("", text: limited(\.role, ApplicationDraft.Limit.role), prompt: Text("common.labels.required").foregroundStyle(Theme.mutedForeground))
                            .multilineTextAlignment(.trailing)
                            .focused($focus, equals: .role)
                            .textContentType(.jobTitle)
                            .submitLabel(.next)
                            .onSubmit { focus = .location }
                            .accessibilityLabel(Text("tools.jobTracker.fields.role"))
                            .accessibilityIdentifier("applications.role")
                    } label: {
                        Text("tools.jobTracker.fields.role")
                    }
                    Picker("tools.jobTracker.fields.status", selection: $draft.status) {
                        ForEach(JobStatus.pipeline, id: \.self) { status in
                            Text(status.labelKey).tag(status)
                        }
                    }
                    .accessibilityIdentifier("applications.status")
                }

                Section {
                    LabeledContent {
                        TextField("", text: limited(\.location, ApplicationDraft.Limit.location), prompt: Text("tools.jobTracker.fields.locationPlaceholder").foregroundStyle(Theme.mutedForeground))
                            .multilineTextAlignment(.trailing)
                            .focused($focus, equals: .location)
                            .textContentType(.addressCity)
                            .accessibilityLabel(Text("tools.jobTracker.fields.location"))
                    } label: {
                        Text("tools.jobTracker.fields.location")
                    }
                    Picker("tools.selfMapping.form.workMode", selection: $draft.workMode) {
                        Text("tools.jobTracker.tracking.none").tag(WorkMode?.none)
                        ForEach(WorkMode.allCases) { mode in
                            Text(mode.labelKey).tag(WorkMode?.some(mode))
                        }
                    }
                    LabeledContent {
                        TextField("", text: $draft.salaryMin, prompt: Text(verbatim: "45000").foregroundStyle(Theme.mutedForeground))
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .focused($focus, equals: .salaryMin)
                            .accessibilityLabel(Text("tools.jobTracker.fields.salaryMin"))
                    } label: {
                        Text("tools.jobTracker.fields.salaryMin")
                    }
                    LabeledContent {
                        TextField("", text: $draft.salaryMax, prompt: Text(verbatim: "55000").foregroundStyle(Theme.mutedForeground))
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .focused($focus, equals: .salaryMax)
                            .accessibilityLabel(Text("tools.jobTracker.fields.salaryMax"))
                    } label: {
                        Text("tools.jobTracker.fields.salaryMax")
                    }
                    LabeledContent {
                        TextField("", text: limited(\.url, ApplicationDraft.Limit.url), prompt: Text(verbatim: "https://").foregroundStyle(Theme.mutedForeground))
                            .multilineTextAlignment(.trailing)
                            .focused($focus, equals: .url)
                            .keyboardType(.URL)
                            .textContentType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .accessibilityLabel(Text("tools.jobTracker.fields.url"))
                    } label: {
                        Text("tools.jobTracker.fields.url")
                    }
                }

                Section {
                    Toggle("tools.jobTracker.progress.appliedAt", isOn: $draft.hasAppliedAt.animation())
                    if draft.hasAppliedAt {
                        DatePicker("tools.jobTracker.progress.appliedAt", selection: $draft.appliedAt, in: ...Date(), displayedComponents: .date)
                            .labelsHidden()
                    }
                }

                Section {
                    ForEach(Array(draft.interviewDates.enumerated()), id: \.offset) { index, _ in
                        HStack {
                            DatePicker("tools.jobTracker.progress.newInterview", selection: interviewBinding(index))
                                .labelsHidden()
                            Spacer()
                            Button(role: .destructive) {
                                withAnimation {
                                    if draft.interviewDates.indices.contains(index) { draft.interviewDates.remove(at: index) }
                                }
                            } label: {
                                Image(systemName: "minus.circle.fill")
                            }
                            .buttonStyle(.borderless)
                            .accessibilityLabel(Text("tools.jobTracker.progress.removeInterview"))
                        }
                    }
                    Button {
                        withAnimation { draft.interviewDates.append(Self.suggestedInterview(after: draft.interviewDates.max())) }
                    } label: {
                        Label("tools.jobTracker.progress.addInterview", systemImage: "plus.circle.fill")
                    }
                    .accessibilityIdentifier("applications.addInterview")
                    if InterviewReminders.canRemind(draft.interviewDates) {
                        Toggle("app.applications.reminder.toggle", isOn: $reminder)
                            .accessibilityIdentifier("applications.reminder")
                            .onChange(of: reminder) { _, on in
                                guard on else { return }
                                reminderDenied = false
                                Task {
                                    // Permission is asked only now, when the user turns a reminder on.
                                    if !(await InterviewReminders.requestPermission()) {
                                        reminder = false
                                        reminderDenied = true
                                    }
                                }
                            }
                    }
                } header: {
                    Text("tools.jobTracker.progress.interviews")
                } footer: {
                    if reminderDenied {
                        Text("app.applications.reminder.denied").foregroundStyle(Theme.destructive)
                    }
                }

                Section {
                    TextField("tools.jobTracker.fields.notes", text: limited(\.notes, ApplicationDraft.Limit.notes), prompt: Text("tools.jobTracker.fields.notesPlaceholder").foregroundStyle(Theme.mutedForeground), axis: .vertical)
                        .lineLimit(3...8)
                        .focused($focus, equals: .notes)
                        .accessibilityLabel(Text("tools.jobTracker.fields.notes"))
                } header: {
                    Text("tools.jobTracker.fields.notes")
                }

                if let key = errorKey ?? draft.problem?.messageKey {
                    Section { ErrorText(key: key) }
                }

                if job != nil {
                    Section {
                        Button("tools.jobTracker.deleteTitle", role: .destructive) { confirmingDelete = true }
                            .accessibilityIdentifier("applications.delete")
                    }
                }
            }
            .ttFont(.body)
            .scrollContentBackground(.hidden)
            .screenBackground()
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(job == nil ? LocalizedStringKey("dashboard.candidaturas.addOffer") : LocalizedStringKey("tools.jobTracker.editJob"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("common.dialog.cancel") {
                        if isDirty { confirmingDiscard = true } else { dismiss() }
                    }
                    .accessibilityIdentifier("applications.cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        Task { await save() }
                    } label: {
                        if saving { ProgressView() } else { Text("tools.jobTracker.saveJob").bold() }
                    }
                    .disabled(!draft.canSave || saving)
                    .accessibilityIdentifier("applications.save")
                }
            }
            .confirmationDialog("tools.jobTracker.confirmDelete", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("tools.jobTracker.deleteJob", role: .destructive) { Task { await delete() } }
                Button("common.dialog.cancel", role: .cancel) {}
            }
            .confirmationDialog("app.applications.discard.title", isPresented: $confirmingDiscard, titleVisibility: .visible) {
                Button("tools.selfMapping.discard.confirm", role: .destructive) { dismiss() }
                Button("tools.resumeBuilder.interview.guest.keepEditing", role: .cancel) {}
            } message: {
                Text("app.applications.discard.message")
            }
            .sensoryFeedback(.error, trigger: errorKey)
        }
        .interactiveDismissDisabled(saving || isDirty)
        .onAppear {
            guard !loaded else { return }
            loaded = true
            if let job {
                draft = ApplicationDraft(job: job)
                reminder = InterviewReminders.isEnabled(job.id)
            } else {
                focus = .company
            }
            original = draft
            originalReminder = reminder
            #if DEBUG
            if UITestRoute.flag("-UITestDiscardPrompt") {
                draft.notes += " Llamar a la recruiter el lunes."
                confirmingDiscard = true
            }
            #endif
        }
    }

    private var isDirty: Bool { draft != original || reminder != originalReminder }

    /// A binding that survives the row being removed mid-animation.
    private func interviewBinding(_ index: Int) -> Binding<Date> {
        Binding {
            draft.interviewDates.indices.contains(index) ? draft.interviewDates[index] : Date()
        } set: { value in
            if draft.interviewDates.indices.contains(index) { draft.interviewDates[index] = value }
        }
    }

    /// A binding that never lets a field grow past the server's limit.
    private func limited(_ keyPath: WritableKeyPath<ApplicationDraft, String>, _ limit: Int) -> Binding<String> {
        Binding {
            draft[keyPath: keyPath]
        } set: { value in
            draft[keyPath: keyPath] = String(value.prefix(limit))
        }
    }

    /// Next weekday-ish slot at 10:00, a day after the last interview or tomorrow.
    static func suggestedInterview(after last: Date?, now: Date = Date()) -> Date {
        let base = max(last ?? now, now)
        let next = Calendar.current.date(byAdding: .day, value: 1, to: base) ?? base
        return Calendar.current.date(bySettingHour: 10, minute: 0, second: 0, of: next) ?? next
    }

    private func save() async {
        guard draft.canSave else { return }
        saving = true
        errorKey = nil
        defer { saving = false }
        do {
            let id: JobApplicationID
            if let job {
                id = job.id
                if let patch = draft.patch(from: job) {
                    try await app.backend.updateJobApplication(job.id, patch)
                }
            } else {
                id = try await newSave.save(draft, backend: app.backend)
            }
            await applyReminder(id)
            dismiss()
        } catch {
            errorKey = ApplicationDraft.messageKey(for: error)
        }
    }

    private func applyReminder(_ id: JobApplicationID) async {
        let target = ReminderJob(id: id, company: draft.company, role: draft.role, interviews: draft.interviewDates)
        if reminder && InterviewReminders.canRemind(draft.interviewDates) {
            if InterviewReminders.isEnabled(id) {
                await InterviewReminders.refresh(target)
            } else if !(await InterviewReminders.enable(for: target)) {
                reminderDenied = true
                reminder = false
            }
        } else if InterviewReminders.isEnabled(id) {
            await InterviewReminders.disable(id)
        }
    }

    private func delete() async {
        guard let job else { return }
        saving = true
        defer { saving = false }
        do {
            try await app.backend.removeJobApplication(job.id)
            await InterviewReminders.disable(job.id)
            dismiss()
        } catch {
            errorKey = "tools.jobTracker.deleteError"
        }
    }
}

#Preview("Add") {
    ApplicationFormView(job: nil).environment(AppEnvironment.mock(signedIn: true))
}

#Preview("Edit") {
    ApplicationFormView(job: MockData.applications[0]).environment(AppEnvironment.mock(signedIn: true))
}
