import Foundation

/// In-memory `Backend` with sample data (the prototype's), for previews, unit
/// tests and the `-UITestMockBackend` launch argument. Mutations update the
/// live queries, like Convex does.
@MainActor
final class MockBackend: Backend {
    private(set) var user: CurrentUser?
    private(set) var applications: [JobApplication]
    private(set) var plan: Entitlements
    private var activityValue: Activity
    private var roasts: [CVRoast]
    private var settingsValue: [String: JSONValue] = ["coaching.bookingUrl": .string("")]

    private(set) var hasProfile = true
    private(set) var dismissedActions: Set<String> = []
    private(set) var profileImage: URL?

    private var watchers: [UUID: () -> Void] = [:]
    private var nextId = 1

    init(signedInUser: CurrentUser? = MockData.user, applications: [JobApplication] = MockData.applications, plan: Entitlements = MockData.proPlan) {
        user = signedInUser
        self.applications = applications
        self.plan = plan
        activityValue = MockData.activity
        roasts = [MockData.roast]
    }

    func authenticationChanged(signedIn: Bool) async {
        user = signedIn ? (user ?? MockData.user) : nil
        notify()
    }

    var isAuthenticated: Bool { user != nil }

    // MARK: Queries

    func currentUser() -> AsyncThrowingStream<CurrentUser?, Error> { live { $0.user } }
    func profileImageURL() -> AsyncThrowingStream<URL?, Error> { live { $0.profileImage } }
    func settings() -> AsyncThrowingStream<[String: JSONValue], Error> { live { $0.settingsValue } }
    func entitlements() -> AsyncThrowingStream<Entitlements, Error> { live { $0.plan } }

    func activity() -> AsyncThrowingStream<Activity, Error> {
        live { backend in
            let jobs = backend.applications.map {
                Activity.JobApplicationItem(id: $0._id, company: $0.company, role: $0.role, status: $0.status, createdAt: $0.createdAt)
            }
            let current = backend.activityValue
            return Activity(
                cvRoasts: current.cvRoasts, salaryAnalyses: current.salaryAnalyses, linkedinReviews: current.linkedinReviews,
                mockInterviews: current.mockInterviews, coverLetters: current.coverLetters, generatedResumes: current.generatedResumes,
                resumeDocuments: current.resumeDocuments, jobApplications: jobs, selfMaps: current.selfMaps
            )
        }
    }

    func milestoneProgress() -> AsyncThrowingStream<MilestoneProgress, Error> { live { _ in MockData.milestones } }
    func jobApplications() -> AsyncThrowingStream<[JobApplication], Error> { live { $0.applications } }
    func nextAction() -> AsyncThrowingStream<NextAction?, Error> { live { $0.user == nil ? nil : $0.computedNextAction() } }
    func onboardingStatus() -> AsyncThrowingStream<OnboardingStatus?, Error> {
        live { $0.user == nil ? nil : OnboardingStatus(hasProfile: $0.hasProfile, skippedOnboarding: false) }
    }

    func recentCVRoasts() -> AsyncThrowingStream<[CVRoastSummary], Error> {
        live { backend in
            backend.roasts.map {
                CVRoastSummary(id: $0._id, brutalityLevel: $0.brutalityLevel, verdict: String($0.analysis.sixSecondVerdict.prefix(100)), title: $0.title, createdAt: $0.createdAt)
            }
        }
    }

    func cvRoast(_ id: CVRoastID) -> AsyncThrowingStream<CVRoast?, Error> {
        #if DEBUG
        if LaunchOptions.failsDetailQueries { return Self.failing() }
        #endif
        return live { $0.roasts.first { $0._id == id } }
    }
    /// How long a mock AI job stays `processing` after its first status read
    /// (`-UITestMockBackend` shows the analysing screen; unit tests and previews finish at once).
    var simulatedJobSeconds: TimeInterval = LaunchOptions.usesMockBackend ? 4 : 0
    private var jobStarts: [AIJobID: Date] = [:]

    func aiJobStatus(_ id: AIJobID) -> AsyncThrowingStream<AIJobStatus?, Error> {
        let started = jobStarts[id] ?? Date()
        jobStarts[id] = started
        let remaining = simulatedJobSeconds - Date().timeIntervalSince(started)
        guard remaining > 0 else {
            jobStarts[id] = nil
            return live { _ in MockData.completedJob }
        }
        // Live like Convex: `processing` now, `completed` once the simulated time is up.
        return AsyncThrowingStream { continuation in
            continuation.yield(MockData.runningJob)
            let task = Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: UInt64(remaining * 1_000_000_000))
                guard !Task.isCancelled else { return }
                self?.jobStarts[id] = nil
                continuation.yield(MockData.completedJob)
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    func voiceQuota() -> AsyncThrowingStream<VoiceQuota?, Error> { live { _ in MockData.voiceQuota } }
    func voiceSession(_ id: VoiceSessionID) -> AsyncThrowingStream<VoiceSession?, Error> { live { _ in nil } }
    func pendingVoiceAnalysis() -> AsyncThrowingStream<PendingVoiceAnalysis?, Error> { live { _ in nil } }
    func interviewContext(jobApplication: JobApplicationID?) -> AsyncThrowingStream<InterviewContext?, Error> {
        #if DEBUG
        if LaunchOptions.hasNoApplications { return live { _ in MockData.interviewContext([]) } }
        #endif
        return live { MockData.interviewContext($0.applications) }
    }
    func recentMockInterviews() -> AsyncThrowingStream<[MockInterviewSummary], Error> { live { _ in MockData.recentMockInterviews } }
    func mockInterview(_ id: MockInterviewID) -> AsyncThrowingStream<MockInterviewRecord?, Error> {
        #if DEBUG
        if LaunchOptions.failsDetailQueries { return Self.failing() }
        #endif
        return live { _ in id == MockData.voiceInterviewId ? MockData.voiceInterview : nil }
    }

    // MARK: Mutations

    func updateProfile(_ update: ProfileUpdate) async throws {
        guard let current = user else { throw BackendError.notAuthenticated }
        user = CurrentUser(
            _id: current._id, _creationTime: current._creationTime, email: current.email, name: update.name ?? current.name,
            image: current.image, phone: update.phone ?? current.phone, currentSalary: update.currentSalary ?? current.currentSalary,
            profileImageId: current.profileImageId, isAdmin: current.isAdmin, isTester: current.isTester,
            testerActivatedAt: current.testerActivatedAt, skippedOnboarding: current.skippedOnboarding, createdAt: current.createdAt
        )
        notify()
    }

    /// Keeps the picked photo in a temporary file so the live query shows it.
    func uploadProfileImage(_ data: Data, contentType: String) async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("mock-profile-\(UUID().uuidString).jpg")
        try data.write(to: url)
        profileImage = url
        notify()
    }

    func dismissNextAction(key: String) async throws {
        guard computedNextAction().key == key else { return }
        dismissedActions.insert(key)
        notify()
    }

    func setSetting(key: String, value: JSONValue) async throws {
        settingsValue[key] = value
        notify()
    }

    func createJobApplication(_ application: NewJobApplication) async throws -> JobApplicationID {
        let id = JobApplicationID("mock-job-\(nextId)")
        nextId += 1
        let now = Date().convexMillis
        applications.insert(
            MockData.application(
                id: id, company: application.company, role: application.role, status: application.status.normalized,
                location: application.location, updatedAt: now, url: application.url, salaryMin: application.salaryMin,
                salaryMax: application.salaryMax, workMode: application.workMode, notes: application.notes,
                appliedAt: application.appliedAt?.convexMillis ?? (application.status.normalized == .applied ? now : nil),
                interviewDates: application.interviewAt.map { [$0.convexMillis] }
            ),
            at: 0
        )
        notify()
        return id
    }

    /// Errors the next `updateJobApplication` calls throw, for tests.
    var updateFailures: [Error] = []

    func updateJobApplication(_ id: JobApplicationID, _ patch: JobApplicationPatch) async throws {
        if !updateFailures.isEmpty { throw updateFailures.removeFirst() }
        guard let index = applications.firstIndex(where: { $0._id == id }) else { throw BackendError.server(message: "Not found") }
        let job = applications[index]
        let cleared = Set(patch.clear ?? [])
        func keep<T>(_ new: T?, _ old: T?, _ field: String) -> T? { cleared.contains(field) ? nil : (new ?? old) }
        var status = patch.status?.normalized ?? job.status
        let dates = patch.interviewDates.map { $0.map(\.convexMillis) } ?? job.interviewDates
        // Like interviewDatesPatch: a first interview moves an open application to interviewing.
        if patch.interviewDates?.isEmpty == false, [.saved, .preparing, .applied].contains(status) { status = .interviewing }
        applications[index] = MockData.application(
            id: id, company: patch.company ?? job.company, role: patch.role ?? job.role, status: status,
            location: keep(patch.location, job.location, "location"), updatedAt: Date().convexMillis,
            url: keep(patch.url, job.url, "url"), salaryMin: keep(patch.salaryMin, job.salaryMin, "salaryMin"),
            salaryMax: keep(patch.salaryMax, job.salaryMax, "salaryMax"), workMode: keep(patch.workMode, job.workMode, "workMode"),
            notes: keep(patch.notes, job.notes, "notes"), appliedAt: keep(patch.appliedAt?.convexMillis, job.appliedAt, "appliedAt"),
            interviewDates: dates?.isEmpty == true ? nil : dates, createdAt: job.createdAt
        )
        notify()
    }

    func updateJobApplicationStatus(_ id: JobApplicationID, status: JobStatus, appliedAt: Date?, offerOutcome: String?) async throws {
        let job = applications.first { $0._id == id }
        let sentAt = appliedAt ?? (status.normalized == .applied && job?.appliedAt == nil ? Date() : nil)
        try await updateJobApplication(id, JobApplicationPatch(status: status, appliedAt: sentAt))
    }

    func removeJobApplication(_ id: JobApplicationID) async throws {
        applications.removeAll { $0._id == id }
        notify()
    }

    /// Content types of the CV files uploaded, and the (roast, file) pairs attached, for tests.
    private(set) var uploadedCVTypes: [String] = []
    private(set) var attachedCVFiles: [(roast: CVRoastID, file: StorageID)] = []

    func uploadCVFile(_ data: Data, contentType: String) async throws -> StorageID {
        uploadedCVTypes.append(contentType)
        return StorageID("mock-storage-\(data.count)")
    }

    func attachCVSourceFile(roast: CVRoastID, file: StorageID) async throws {
        attachedCVFiles.append((roast, file))
    }
    func voiceHeartbeat(_ id: VoiceSessionID) async throws -> Bool { true }

    /// Transcripts saved by `endVoiceInterview`, latest last.
    private(set) var endedVoiceTranscripts: [[TranscriptTurn]] = []

    func endVoiceInterview(_ id: VoiceSessionID, reason: VoiceEndReason, transcript: [TranscriptTurn], textFallbackUsed: Bool, usage: VoiceUsage?) async throws -> Double {
        endedVoiceTranscripts.append(transcript)
        return 60
    }

    // MARK: Next action

    /// A short version of convex/lib/nextAction.ts `rankNextActions` over the sample data.
    private func computedNextAction() -> NextAction {
        let now = Date().convexMillis
        let day = MockData.day
        func job(_ application: JobApplication) -> NextAction.Job {
            NextAction.Job(id: application._id, company: application.company, role: application.role)
        }
        let none = NextAction.Params(score: nil, days: nil, date: nil)
        var ranked: [NextAction] = []
        if !hasProfile {
            ranked.append(NextAction(key: "profile", kind: "profile", href: "/onboarding", job: nil, params: none, minutes: 3))
        }
        for application in applications.sorted(by: { ($0.interviewAt ?? 0) < ($1.interviewAt ?? 0) }) {
            guard let at = application.interviewAt, at >= now, at - now <= 7 * day, application.status != .closed else { continue }
            ranked.append(NextAction(
                key: "interviewPrep:\(application._id)", kind: "interviewPrep", href: "/mock-interview?jobId=\(application._id)",
                job: job(application), params: .init(score: nil, days: ((at - now) / day).rounded(), date: at), minutes: 15
            ))
        }
        if roasts.isEmpty {
            ranked.append(NextAction(key: "cvRoast", kind: "cvRoast", href: "/cv-roast", job: nil, params: none, minutes: 2))
        }
        if applications.isEmpty {
            ranked.append(NextAction(key: "addApplication", kind: "addApplication", href: "/applications?new=1", job: nil, params: none, minutes: 2))
        }
        if let active = applications.filter({ [.saved, .preparing].contains($0.status.normalized) }).max(by: { $0.updatedAt < $1.updatedAt }) {
            let score = roasts.first.map { $0.analysis.overallScore }
            ranked.append(NextAction(
                key: "tailorCv:\(active._id)", kind: "tailorCv", href: "/resume-builder?jobId=\(active._id)", job: job(active),
                params: .init(score: score, days: nil, date: nil), minutes: 3
            ))
            ranked.append(NextAction(
                key: "markApplied:\(active._id)", kind: "markApplied", href: "/applications?job=\(active._id)", job: job(active),
                params: none, minutes: 1
            ))
        }
        let fallback = NextAction(key: "anotherApplication", kind: "anotherApplication", href: "/applications?new=1", job: nil, params: none, minutes: 2)
        return ranked.first { !dismissedActions.contains($0.key) } ?? fallback
    }

    // MARK: Live queries

    /// A query that fails at once like a dropped connection (`-UITestFailDetails`).
    private static func failing<T>() -> AsyncThrowingStream<T, Error> {
        AsyncThrowingStream { $0.finish(throwing: URLError(.networkConnectionLost)) }
    }

    /// A stream that yields `read(self)` now and after every mutation.
    private func live<T>(_ read: @escaping (MockBackend) -> T) -> AsyncThrowingStream<T, Error> {
        AsyncThrowingStream { continuation in
            let id = UUID()
            continuation.yield(read(self))
            watchers[id] = { [weak self] in
                guard let self else { return }
                continuation.yield(read(self))
            }
            continuation.onTermination = { [weak self] _ in
                Task { @MainActor in self?.watchers[id] = nil }
            }
        }
    }

    private func notify() {
        for watcher in watchers.values { watcher() }
    }
}
