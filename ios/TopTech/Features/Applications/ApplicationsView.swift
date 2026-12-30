import SwiftUI

/// Candidaturas, the web's tracker (src/components/dashboard/candidaturas-section.tsx):
/// live `jobApplications.getMyJobs`, filter by status, tap to edit, swipe right
/// to move to the next status, swipe left to change the status or delete.
struct ApplicationsView: View {
    @Environment(AppEnvironment.self) private var app
    @State private var jobs = LiveQuery<[JobApplication]>()
    @State private var filter: JobStatus?
    @State private var form: FormTarget?
    @State private var changingStatus: JobApplication?
    @State private var deleting: JobApplication?
    @State private var failureKey: String?
    @State private var reload = 0
    @State private var feedback = 0

    private var all: [JobApplication] { (jobs.value ?? []).sorted { $0.updatedAt > $1.updatedAt } }
    private var visible: [JobApplication] { all.filter { filter == nil || $0.status.normalized == filter } }

    var body: some View {
        NavigationStack {
            List {
                // A section header, not a row: rows clip their content at the row's
                // edge, short of the screen edge, and the chips should scroll out to it.
                Section {} header: {
                    filterChips
                        .textCase(nil)
                        .listRowInsets(EdgeInsets())
                }

                if let failureKey {
                    ErrorText(key: failureKey).listRowBackground(Color.clear)
                }

                if jobs.error != nil && jobs.value == nil {
                    LoadErrorView { reload += 1 }
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                } else if !jobs.hasLoaded {
                    SkeletonStack(heights: [64, 64, 64, 64])
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                } else if visible.isEmpty {
                    EmptyApplications(filtered: filter != nil && !all.isEmpty, onAdd: { form = .new }, onShowAll: { filter = nil })
                        // The card draws its own surface: no row inset, so its edges line up with the rows'.
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                }

                ForEach(visible) { job in
                    Button { form = .edit(job.id) } label: { ApplicationRow(job: job) }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("application.\(job.id.rawValue)")
                        .accessibilityHint(Text("tools.jobTracker.editJob"))
                        .swipeActions(edge: .leading, allowsFullSwipe: true) {
                            if job.status.next != job.status.normalized {
                                Button { setStatus(job, job.status.next) } label: {
                                    Label("app.applications.advance", systemImage: "arrow.right.circle")
                                }
                                .tint(Theme.accentLink)
                            }
                        }
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                            Button { deleting = job } label: { Label("tools.jobTracker.deleteJob", systemImage: "trash") }
                                .tint(Theme.destructive)
                            Button { changingStatus = job } label: { Label("tools.jobTracker.fields.status", systemImage: "arrow.triangle.swap") }
                                .tint(Theme.secondaryForeground)
                        }
                        .contextMenu {
                            Picker("tools.jobTracker.fields.status", selection: Binding(get: { job.status.normalized }, set: { setStatus(job, $0) })) {
                                ForEach(JobStatus.pipeline, id: \.self) { Text($0.labelKey).tag($0) }
                            }
                            .pickerStyle(.menu)
                            Button { form = .edit(job.id) } label: { Label("tools.jobTracker.editJob", systemImage: "pencil") }
                            Button(role: .destructive) { deleting = job } label: { Label("tools.jobTracker.deleteJob", systemImage: "trash") }
                        }
                        .accessibilityActions {
                            Button { changingStatus = job } label: { Text("tools.jobTracker.fields.status") }
                            Button { deleting = job } label: { Text("tools.jobTracker.deleteJob") }
                        }
                        .listRowBackground(Theme.card)
                }
            }
            .scrollContentBackground(.hidden)
            .screenBackground()
            .safeAreaInset(edge: .top) { OfflineBanner().padding(.horizontal) }
            .animation(.smooth, value: filter)
            .animation(.smooth, value: visible.map(\.id))
            .refreshable { reload += 1 }
            .navigationTitle("nav.links.applications")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button { form = .new } label: {
                        // Title next to the symbol: a toolbar Label alone renders icon-only.
                        HStack(spacing: 4) {
                            Image(systemName: "plus")
                            Text("dashboard.candidaturas.addOffer")
                        }
                        .ttFont(.subheadlineBold)
                    }
                    .accessibilityIdentifier("applications.add")
                }
            }
            .sheet(item: $form) { target in
                ApplicationFormView(job: target.job(in: all))
            }
            .confirmationDialog(
                "tools.jobTracker.fields.status",
                isPresented: Binding(get: { changingStatus != nil }, set: { if !$0 { changingStatus = nil } }),
                titleVisibility: .visible,
                presenting: changingStatus
            ) { job in
                ForEach(JobStatus.pipeline.filter { $0 != job.status.normalized }, id: \.self) { status in
                    Button { setStatus(job, status) } label: { Text(status.labelKey) }
                }
                Button("common.dialog.cancel", role: .cancel) {}
            } message: { job in
                Text(verbatim: job.roleAtCompany)
            }
            .confirmationDialog(
                "tools.jobTracker.confirmDelete",
                isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                titleVisibility: .visible,
                presenting: deleting
            ) { job in
                Button("tools.jobTracker.deleteJob", role: .destructive) { remove(job) }
                    .accessibilityIdentifier("applications.confirmDelete")
                Button("common.dialog.cancel", role: .cancel) {}
            } message: { job in
                Text(verbatim: job.roleAtCompany)
            }
            .sensoryFeedback(.success, trigger: feedback)
        }
        .task(id: reload) { await jobs.run(app.backend.jobApplications()) }
        #if DEBUG
        .onChange(of: jobs.hasLoaded) { _, loaded in
            if loaded, UITestRoute.current == .applicationForm, let first = all.first { form = .edit(first.id) }
        }
        #endif
    }

    private var filterChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                chip("tools.jobTracker.tabs.all", selected: filter == nil) { filter = nil }
                ForEach(JobStatus.pipeline, id: \.self) { status in
                    chip(status.tabKey, selected: filter == status) { filter = status }
                        .accessibilityIdentifier("filter.\(status.rawValue)")
                }
            }
            .padding(.vertical, 2)
        }
        // The first chip lines up with the cards; the others scroll out to the screen edge.
        .scrollClipDisabled()
        // One tick when the filter changes (not one per chip that flips).
        .sensoryFeedback(.selection, trigger: filter)
        .accessibilityLabel(Text("tools.jobTracker.filterTitle"))
    }

    private func setStatus(_ job: JobApplication, _ status: JobStatus) {
        guard status != job.status.normalized else { return }
        Task {
            do {
                try await app.backend.updateJobApplicationStatus(job.id, status: status, appliedAt: nil, offerOutcome: nil)
                failureKey = nil
                feedback += 1
                if status == .rejected || status == .closed { await InterviewReminders.disable(job.id) }
            } catch {
                failureKey = "tools.jobTracker.statusError"
            }
        }
    }

    private func remove(_ job: JobApplication) {
        Task {
            do {
                try await app.backend.removeJobApplication(job.id)
                failureKey = nil
                await InterviewReminders.disable(job.id)
            } catch {
                failureKey = "tools.jobTracker.deleteError"
            }
        }
    }

    private func chip(_ key: LocalizedStringKey, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(key)
                .ttFont(.subheadlineBold)
                .padding(.horizontal, 14)
                .frame(minHeight: Theme.controlHeight)
                .foregroundStyle(selected ? Theme.accentForeground : Theme.foreground)
                .background(selected ? Theme.accent : Theme.muted, in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

private enum FormTarget: Identifiable {
    case new
    case edit(JobApplicationID)

    var id: String {
        switch self {
        case .new: "new"
        case .edit(let id): id.rawValue
        }
    }

    func job(in jobs: [JobApplication]) -> JobApplication? {
        guard case .edit(let id) = self else { return nil }
        return jobs.first { $0.id == id }
    }
}

extension JobStatus {
    /// Filter label (`tools.jobTracker.tabs.*`).
    var tabKey: LocalizedStringKey { LocalizedStringKey("tools.jobTracker.tabs." + normalized.rawValue) }
    /// Status label (`tools.jobTracker.status.*`).
    var labelKey: LocalizedStringKey { LocalizedStringKey("tools.jobTracker.status." + normalized.rawValue) }

    /// Colour only for the statuses that mean good or bad news.
    var tone: Color {
        switch normalized {
        case .interviewing, .offer: Theme.success
        case .rejected: Theme.destructive
        default: Theme.mutedForeground
        }
    }
}

private struct ApplicationRow: View {
    let job: JobApplication
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                // Large text: the status moves under the role so neither is squeezed.
                VStack(alignment: .leading, spacing: 6) {
                    details
                    status
                }
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    details
                    Spacer(minLength: 8)
                    status
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 4)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var status: some View {
        Text(job.status.labelKey).ttFont(.subheadline).foregroundStyle(job.status.tone)
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: job.role).ttFont(.headline).foregroundStyle(Theme.foreground)
            Text(verbatim: job.company).ttFont(.subheadline).foregroundStyle(Theme.foreground)
            if let location = job.location, !location.isEmpty {
                Text(verbatim: location).ttFont(.caption).foregroundStyle(Theme.mutedForeground)
            }
            if let interview = job.interviewAt, interview.convexDate > Date() {
                let date = interview.convexDate.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).hour().minute())
                Text("app.applications.interviewDate \(date)").ttFont(.caption).foregroundStyle(Theme.foreground)
            }
        }
    }
}

/// No applications yet (add one), or none in the chosen status (show them all).
private struct EmptyApplications: View {
    let filtered: Bool
    let onAdd: () -> Void
    let onShowAll: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if filtered {
                Text("app.applications.emptyFilter.title").ttFont(.headline)
                Button("app.applications.emptyFilter.showAll", action: onShowAll)
                    .buttonStyle(.outline)
                    .accessibilityIdentifier("applications.empty.showAll")
            } else {
                Text("tools.jobTracker.empty.title").ttFont(.headline)
                // The web's text names Cover Letter, which the app does not offer.
                Text("app.applications.empty.desc").ttFont(.subheadline).foregroundStyle(Theme.mutedForeground)
                // Same words as the toolbar button.
                Button("dashboard.candidaturas.addOffer", action: onAdd)
                    .buttonStyle(.primary)
                    .accessibilityIdentifier("applications.empty.add")
            }
        }
        .card()
    }
}

#Preview {
    ApplicationsView().environment(AppEnvironment.mock(signedIn: true))
}
