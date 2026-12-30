import XCTest
@testable import TopTech

/// The journey, computed like app/src/lib/constants/journey-phases.ts.
final class JourneyTests: XCTestCase {
    private func activity(
        cvRoasts: Bool = false, salary: Bool = false, linkedin: Bool = false, interviews: Bool = false, letters: Bool = false,
        resumes: Bool = false, jobs: Bool = false, selfMaps: Bool = false
    ) -> Activity {
        Activity(
            cvRoasts: cvRoasts ? [.init(id: "r1", brutalityLevel: "brutal", verdict: "", createdAt: 1)] : [],
            salaryAnalyses: salary ? [.init(id: "s1", role: nil, location: nil, countryCode: nil, currencyCode: nil, payPeriod: nil, locale: nil, baseRange: nil, createdAt: 1)] : [],
            linkedinReviews: linkedin ? [.init(id: "l1", score: 70, verdict: "", createdAt: 1)] : [],
            mockInterviews: interviews ? [.init(id: "m1", company: nil, question: nil, score: nil, createdAt: 1)] : [],
            coverLetters: letters ? [.init(id: "c1", company: nil, role: nil, createdAt: 1)] : [],
            generatedResumes: [],
            resumeDocuments: resumes ? [.init(id: "d1", title: nil, updatedAt: nil, createdAt: 1)] : [],
            jobApplications: jobs ? [.init(id: "j1", company: "Glovo", role: "Staff", status: .saved, createdAt: 1)] : [],
            selfMaps: selfMaps ? [.init(id: "x1", createdAt: 1)] : []
        )
    }

    func testNewUserStartsWithTheProfile() {
        let journey = Journey(activity: .empty, hasProfile: false)
        XCTAssertEqual(journey.steps.map(\.kind.rawValue), [
            "selfMapping", "cvRoast", "resumeBuilder", "selfMap", "brandBoost", "firstApplication", "salary", "coverLetter", "mockInterview", "resources",
        ])
        XCTAssertEqual(journey.nextStep?.kind, .selfMapping)
        XCTAssertEqual(journey.completedCount, 0)
        XCTAssertEqual(journey.totalCount, 9, "Recursos never counts")
        XCTAssertEqual(journey.progressPercent, 0)
        XCTAssertEqual(journey.currentPhase, .prepare)
    }

    func testPrimaryOrderBeatsThePhaseOrder() {
        // Profile and CV Roast done: Brand Boost comes before Mi CV and Self Mapping.
        let journey = Journey(activity: activity(cvRoasts: true), hasProfile: true)
        XCTAssertEqual(journey.nextStep?.kind, .brandBoost)
        XCTAssertEqual(journey.steps.first { $0.kind == .resumeBuilder }?.status, .pending)
        XCTAssertEqual(journey.progressPercent, 22) // 2 of 9

        // The first application is the last primary step, even though it is in Actúa.
        let afterBrand = Journey(activity: activity(cvRoasts: true, linkedin: true), hasProfile: true)
        XCTAssertEqual(afterBrand.nextStep?.kind, .firstApplication)
        XCTAssertEqual(afterBrand.currentPhase, .execute)

        // Then the visual order: Mi CV is the first secondary step.
        let foundation = Journey(activity: activity(cvRoasts: true, linkedin: true, jobs: true), hasProfile: true)
        XCTAssertEqual(foundation.nextStep?.kind, .resumeBuilder)
        XCTAssertEqual(foundation.currentPhase, .prepare)
    }

    func testEverythingDone() throws {
        let fixture = try decodeFixture(Activity.self, "activity")
        let journey = Journey(activity: fixture, hasProfile: true)
        XCTAssertNil(journey.nextStep)
        XCTAssertEqual(journey.completedCount, 9)
        XCTAssertEqual(journey.progressPercent, 100)
        XCTAssertEqual(journey.currentPhase, .practice)
        XCTAssertEqual(journey.steps.last?.status, .pending)
        XCTAssertFalse(journey.steps.contains { $0.status == .current })
    }

    func testStepDestinations() {
        let journey = Journey(activity: .empty, hasProfile: false)
        let destinations = Dictionary(uniqueKeysWithValues: journey.steps.map { ($0.kind, $0.destination) })
        XCTAssertEqual(destinations[.selfMapping], .onboarding)
        XCTAssertEqual(destinations[.firstApplication], .newApplication)
        XCTAssertEqual(destinations[.cvRoast], .tool(.cvRoast))
        XCTAssertEqual(destinations[.selfMap], .tool(.selfMap))
        XCTAssertEqual(destinations[.resources], .tool(.resources))
    }

    func testOnlyStepsWithANativeScreenAreTappable() {
        let journey = Journey(activity: .empty, hasProfile: false)
        let openable = journey.steps.filter(\.destination.isOpenable).map(\.kind)
        XCTAssertEqual(openable, [.cvRoast, .firstApplication, .mockInterview], "the rest would open a placeholder")
    }

    func testProgramMilestonesOnly() throws {
        let progress = try decodeFixture(MilestoneProgress.self, "milestones")
        XCTAssertTrue(progress.hasProgramMilestones)
        let personal = MilestoneProgress(
            milestones: progress.milestones.filter { $0.scope == "personal" }, completedCount: 1, waivedCount: 0, resolvedCount: 1,
            totalCount: 1, requiredCount: 1, requiredResolvedCount: 1, overdueCount: 0, progressPercent: 100
        )
        XCTAssertFalse(personal.hasProgramMilestones)
        XCTAssertEqual(progress.milestones.first?.tool, .cvRoast)
    }
}

/// `jobSearch.getNextAction` and `onboarding.getOnboardingStatus`.
final class NextActionTests: XCTestCase {
    func testDecodesAndOpensTheRightTool() throws {
        let action = try decodeFixture(NextAction.self, "next-action")
        XCTAssertEqual(action.kindValue, .interviewPrep)
        XCTAssertEqual(action.job?.company, "Cabify")
        XCTAssertEqual(action.params.days, 3)
        XCTAssertNil(action.params.score)
        XCTAssertEqual(action.minutes, 15)
        XCTAssertEqual(action.destination, .tool(.mockInterview))
        XCTAssertTrue(action.isDismissible)

        let fallback = try decodeFixture(NextAction.self, "next-action-fallback")
        XCTAssertNil(fallback.job)
        XCTAssertEqual(fallback.destination, .newApplication)
        XCTAssertFalse(fallback.isDismissible, "the fallback has no Ya lo hice")
        XCTAssertNil(try JSONDecoder().decode(NextAction?.self, from: Data("null".utf8)))
    }

    func testEveryKindHasADestination() {
        let job = NextAction.Job(id: "k57job1", company: "Glovo", role: "Staff")
        for kind in NextAction.Kind.allCases {
            let action = NextAction(key: kind.rawValue, kind: kind.rawValue, href: "/", job: job, params: .init(score: nil, days: nil, date: nil), minutes: 2)
            XCTAssertNotNil(action.destination, kind.rawValue)
        }
        let markApplied = NextAction(key: "markApplied:k57job1", kind: "markApplied", href: "/applications?job=k57job1", job: job, params: .init(score: nil, days: nil, date: nil), minutes: 1)
        XCTAssertEqual(markApplied.destination, .application("k57job1"))
        let future = NextAction(key: "x", kind: "somethingNew", href: "/", job: nil, params: .init(score: nil, days: nil, date: nil), minutes: 1)
        XCTAssertNil(future.destination, "an unknown kind is hidden, not guessed")
    }

    func testOnboardingStatus() throws {
        XCTAssertEqual(try decodeFixture(OnboardingStatus.self, "onboarding-status"), OnboardingStatus(hasProfile: true, skippedOnboarding: false))
    }

    @MainActor
    func testMockDismissMovesToTheNextAction() async throws {
        let backend = MockBackend()
        var iterator = backend.nextAction().makeAsyncIterator()
        let initial = try await iterator.next() ?? nil
        let first = try XCTUnwrap(initial)
        XCTAssertEqual(first.kindValue, .interviewPrep)
        try await backend.dismissNextAction(key: first.key)
        let next = try await iterator.next() ?? nil
        let second = try XCTUnwrap(next)
        XCTAssertNotEqual(second.key, first.key)
    }
}

/// What Herramientas shows for each tool.
final class ApplicationSheetTests: XCTestCase {
    func testEditingNeverOpensTheEmptyFormBeforeItsApplicationIsIn() {
        let job = MockData.applications[0]
        let edit = ApplicationSheet.edit(job.id)

        XCTAssertEqual(edit.content(jobs: nil, failed: false), .loading)
        XCTAssertEqual(edit.content(jobs: nil, failed: true), .failed)
        XCTAssertEqual(edit.content(jobs: [], failed: false), .failed, "it was deleted elsewhere")
        XCTAssertEqual(edit.content(jobs: MockData.applications, failed: false), .form(job))
        XCTAssertEqual(edit.content(jobs: MockData.applications, failed: true), .form(job), "the last list is still good")
        XCTAssertEqual(ApplicationSheet.new.content(jobs: nil, failed: true), .form(nil))
    }
}

final class ToolAccessTests: XCTestCase {
    func testFreePlan() throws {
        let plan = try decodeFixture(Entitlements.self, "entitlements-signed-out")
        XCTAssertEqual(plan.access(Tool.cvRoast.feature), .remaining(1))
        XCTAssertEqual(plan.access(Tool.brandBoost.feature), .notIncluded, "limit 0 is not in the plan")
        XCTAssertEqual(plan.access(Tool.coverLetter.feature), .notIncluded)
        XCTAssertEqual(plan.access(Tool.mockInterview.feature), .remaining(5))
        XCTAssertEqual(plan.access(Tool.selfMap.feature), .remaining(1))
        XCTAssertEqual(plan.access(Tool.resources.feature), .unmetered)
    }

    func testPaidPlan() throws {
        let plan = try decodeFixture(Entitlements.self, "entitlements-elite")
        XCTAssertEqual(plan.access(.mockInterview), .unlimited)
        XCTAssertEqual(plan.access(.coverLetter), .exhausted, "included (60) but spent")
        XCTAssertEqual(plan.access(.cvRoast), .remaining(58))
    }

    func testToolsFollowTheWebSidebar() {
        XCTAssertEqual(Tool.allCases.filter { $0.phase == .prepare }, [.cvRoast, .resumeBuilder, .selfMap, .brandBoost])
        XCTAssertEqual(Tool.allCases.filter { $0.phase == .execute }, [.salary, .coverLetter])
        XCTAssertEqual(Tool.allCases.filter { $0.phase == .practice }, [.mockInterview, .resources])
        XCTAssertEqual(Tool.allCases.filter(\.hasNativeScreen), [.cvRoast, .mockInterview])
        XCTAssertEqual(Tool.available, [.cvRoast, .mockInterview], "Herramientas lists only working tools")
    }
}

/// The add / edit form.
final class ApplicationDraftTests: XCTestCase {
    @MainActor
    func testARetryAfterAFailedUpdateDoesNotCreateTheApplicationTwice() async throws {
        let backend = MockBackend(applications: [])
        backend.updateFailures = [BackendError.network(message: "offline")]
        let first = Date(timeIntervalSince1970: 1_800_000_000), second = first.addingTimeInterval(86_400)
        var draft = ApplicationDraft()
        draft.company = "Typeform"
        draft.role = "iOS Engineer"
        draft.interviewDates = [first, second]
        let save = NewApplicationSave()

        do {
            _ = try await save.save(draft, backend: backend)
            XCTFail("Expected the update to fail")
        } catch {}
        let id = try await save.save(draft, backend: backend)

        XCTAssertEqual(backend.applications.count, 1)
        XCTAssertEqual(backend.applications.first?.id, id)
        XCTAssertEqual(backend.applications.first?.interviewDates, [first.convexMillis, second.convexMillis])
    }

    func testFollowUpPatchAfterCreate() {
        var draft = ApplicationDraft()
        draft.company = "Typeform"
        draft.role = "iOS Engineer"
        draft.interviewDates = [Date(timeIntervalSince1970: 1_800_000_000)]
        XCTAssertNil(draft.followUpPatch(after: draft), "create already stored the only interview")

        var edited = draft
        edited.interviewDates.append(Date(timeIntervalSince1970: 1_800_086_400))
        edited.location = "Barcelona"
        let patch = edited.followUpPatch(after: draft)
        XCTAssertEqual(patch?.interviewDates?.count, 2)
        XCTAssertEqual(patch?.location, "Barcelona")
        XCTAssertNil(patch?.company)
    }

    func testValidationMatchesTheServer() {
        var draft = ApplicationDraft()
        XCTAssertFalse(draft.canSave)
        draft.company = "  Cabify "
        draft.role = "Frontend"
        XCTAssertTrue(draft.canSave)

        draft.url = "cabify.com/jobs"
        XCTAssertEqual(draft.problem, .invalidURL)
        draft.url = "https://user:pw@cabify.com"
        XCTAssertEqual(draft.problem, .invalidURL)
        draft.url = "https://cabify.com/jobs/1"
        XCTAssertNil(draft.problem)

        draft.salaryMin = "50.000"
        draft.salaryMax = "40000"
        XCTAssertEqual(draft.problem, .salaryRange)
        draft.salaryMax = "-1"
        XCTAssertEqual(draft.problem, .invalidSalary)
        draft.salaryMax = "60 000"
        XCTAssertNil(draft.problem)
        XCTAssertEqual(ApplicationDraft.amount("60 000"), 60000)
    }

    func testNewApplicationArgs() throws {
        var draft = ApplicationDraft()
        draft.company = " Cabify "
        draft.role = "Frontend"
        draft.status = .applied
        draft.workMode = .hybrid
        draft.salaryMin = "50000"
        let interview = Date(timeIntervalSince1970: 1_800_000_000)
        draft.interviewDates = [interview.addingTimeInterval(3600), interview]
        let args = draft.newApplication.convexArgs
        XCTAssertEqual(args.keys, ["company", "interviewAt", "role", "salaryMin", "status", "workMode"])
        XCTAssertEqual(args["company"] as? String, "Cabify")
        XCTAssertEqual(args["salaryMin"] as? Double, 50000)
        XCTAssertEqual(args["interviewAt"] as? Double, interview.convexMillis, "the earliest interview")
    }

    func testPatchHasOnlyChangesAndClearsEmptiedFields() throws {
        let job = MockData.applications[0] // Cabify, with url, salary, notes, two interviews
        var draft = ApplicationDraft(job: job)
        XCTAssertNil(draft.patch(from: job), "an untouched form saves nothing")

        draft.notes = "  "
        draft.salaryMax = ""
        draft.location = "Madrid (híbrido)"
        draft.status = .offer
        let patch = try XCTUnwrap(draft.patch(from: job))
        XCTAssertEqual(patch.location, "Madrid (híbrido)")
        XCTAssertEqual(patch.status, .offer)
        XCTAssertEqual(Set(patch.clear ?? []), ["notes", "salaryMax"])
        XCTAssertNil(patch.notes)
        XCTAssertNil(patch.company)
        XCTAssertNil(patch.interviewDates)

        draft = ApplicationDraft(job: job)
        draft.interviewDates.removeLast()
        XCTAssertEqual(try XCTUnwrap(draft.patch(from: job)).interviewDates?.count, 1)
    }

    func testServerValidationMessages() {
        let invalidURL = BackendError.convex(data: .object(["code": .string("INVALID_JOB_APPLICATION"), "field": .string("url"), "reason": .string("INVALID_URL")]), message: "")
        XCTAssertEqual(ApplicationDraft.messageKey(for: invalidURL), "tools.jobTracker.createError.invalidUrl")
        XCTAssertEqual(ApplicationDraft.messageKey(for: BackendError.network(message: "offline")), "tools.jobTracker.saveError")
    }

    func testReminderTimes() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let inThreeDays = now.addingTimeInterval(3 * 86_400)
        XCTAssertEqual(InterviewReminders.fireDate(for: inThreeDays, now: now), inThreeDays.addingTimeInterval(-48 * 3600))
        let inFiveHours = now.addingTimeInterval(5 * 3600)
        XCTAssertEqual(InterviewReminders.fireDate(for: inFiveHours, now: now), inFiveHours.addingTimeInterval(-3600))
        XCTAssertNil(InterviewReminders.fireDate(for: now.addingTimeInterval(1800), now: now))
    }

    func testTheReminderIsOfferedOnlyWhenItWouldShow() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let past = now.addingTimeInterval(-86_400), inHalfAnHour = now.addingTimeInterval(1800), inFiveHours = now.addingTimeInterval(5 * 3600)
        XCTAssertFalse(InterviewReminders.canRemind([], now: now))
        XCTAssertFalse(InterviewReminders.canRemind([past, inHalfAnHour], now: now))
        XCTAssertTrue(InterviewReminders.canRemind([past, inFiveHours], now: now))
        XCTAssertFalse(String(localized: "app.applications.reminder.toggle").contains("48"), "the reminder is not always 48 h before")
    }

    @MainActor
    func testAccountDeletionSendsOneRequestAtATimeAndShowsTheFailure() async {
        let api = SlowDeletionAPI()
        let deletion = AccountDeletion()
        let first = Task { await deletion.run(confirmation: " ELIMINAR ", webAPI: api) }
        while api.confirmations.isEmpty { await Task.yield() }
        XCTAssertTrue(deletion.isRunning)
        let second = await deletion.run(confirmation: "ELIMINAR", webAPI: api)
        XCTAssertFalse(second)
        XCTAssertEqual(api.confirmations, ["ELIMINAR"], "no second request while the first runs")

        api.finish(throwing: AccountDeletionError.billingUnavailable)
        let deleted = await first.value
        XCTAssertFalse(deleted)
        XCTAssertEqual(deletion.error, .billingUnavailable)
        XCTAssertFalse(deletion.isRunning, "can try again")

        let retry = Task { await deletion.run(confirmation: "ELIMINAR", webAPI: api) }
        while api.confirmations.count < 2 { await Task.yield() }
        XCTAssertNil(deletion.error)
        api.finish()
        let retried = await retry.value
        XCTAssertTrue(retried)
        XCTAssertTrue(deletion.isRunning, "stays locked until the sign out")
    }

    @MainActor
    func testMockKeepsEveryField() async throws {
        let backend = MockBackend(applications: [])
        var draft = ApplicationDraft()
        draft.company = "Typeform"
        draft.role = "iOS Engineer"
        draft.url = "https://typeform.com/careers"
        draft.workMode = .remote
        let id = try await backend.createJobApplication(draft.newApplication)
        var created = try XCTUnwrap(backend.applications.first)
        XCTAssertEqual(created.workMode, "remote")
        XCTAssertEqual(created.url, "https://typeform.com/careers")

        draft = ApplicationDraft(job: created)
        draft.url = ""
        try await backend.updateJobApplication(id, try XCTUnwrap(draft.patch(from: created)))
        created = try XCTUnwrap(backend.applications.first)
        XCTAssertNil(created.url)
        XCTAssertEqual(created.workMode, "remote")
    }
}

/// Account deletion over `/api/account/delete`.
@MainActor
final class AccountDeletionTests: XCTestCase {
    private final class Tokens: AccessTokenProvider {
        func accessToken(forceRefresh: Bool) async throws -> String? { "jwt" }
    }

    private let tokens = Tokens()

    override func tearDown() async throws {
        StubURLProtocol.reset()
    }

    func testConfirmationLikeTheWeb() {
        XCTAssertTrue(AccountDeletionError.confirmationMatches(" eliminar ", email: nil))
        XCTAssertTrue(AccountDeletionError.confirmationMatches("Ana@Example.com ", email: "ana@example.com"))
        XCTAssertFalse(AccountDeletionError.confirmationMatches("ana@example.co", email: "ana@example.com"))
        XCTAssertFalse(AccountDeletionError.confirmationMatches("", email: ""))
    }

    func testDeletesWithBearerAndMapsErrors() async throws {
        let api = LiveWebAPI(baseURL: URL(string: "https://www.toptech.es")!, tokens: tokens, session: StubURLProtocol.session())
        StubURLProtocol.handler = { _ in .init(status: 200, body: Data(#"{"success":true}"#.utf8)) }
        try await api.deleteAccount(confirmation: "ELIMINAR")
        let request = try XCTUnwrap(StubURLProtocol.requests.last)
        XCTAssertEqual(request.url?.path, "/api/account/delete")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer jwt")
        XCTAssertEqual(request.jsonBody?["confirmation"] as? String, "ELIMINAR")

        let cases: [(Int, String, AccountDeletionError)] = [
            (400, #"{"success":false,"code":"ACCOUNT_DELETE_CONFIRMATION_MISMATCH"}"#, .mismatch),
            (409, #"{"success":false,"code":"ACCOUNT_DELETE_ORGANIZATION_OWNER","organizations":["Bootcamp X"]}"#, .organizationOwner(["Bootcamp X"])),
            (502, #"{"success":false,"code":"ACCOUNT_DELETE_BILLING_UNAVAILABLE"}"#, .billingUnavailable),
            (500, #"{"success":false,"code":"ACCOUNT_DELETE_FAILED"}"#, .failed),
        ]
        for (status, body, expected) in cases {
            StubURLProtocol.handler = { _ in .init(status: status, body: Data(body.utf8)) }
            do {
                try await api.deleteAccount(confirmation: "ELIMINAR")
                XCTFail("expected \(expected)")
            } catch {
                XCTAssertEqual(error as? AccountDeletionError, expected)
            }
        }
    }
}

/// `deleteAccount` waits until the test finishes it.
@MainActor
private final class SlowDeletionAPI: WebAPIClient {
    private(set) var confirmations: [String] = []
    private var pending: CheckedContinuation<Void, Error>?

    func deleteAccount(confirmation: String) async throws {
        try await withCheckedThrowingContinuation { continuation in
            pending = continuation
            confirmations.append(confirmation)
        }
    }

    func finish(throwing error: Error? = nil) {
        let continuation = pending
        pending = nil
        if let error { continuation?.resume(throwing: error) } else { continuation?.resume() }
    }

    func roastCV(_ request: CVRoastRequest) async throws -> AIJobStart { throw WebAPIError.notFound }
    func startVoiceInterview(_ request: VoiceSessionRequest) async throws -> VoiceSessionStart { throw WebAPIError.notFound }
    func coachTip(_ request: VoiceCoachRequest) async throws -> AsyncThrowingStream<String, Error> { throw WebAPIError.notFound }
    func analyzeVoiceInterview(_ request: VoiceAnalyzeRequest) async throws -> AIJobStart { throw WebAPIError.notFound }
    func cvRoastPDF(_ request: CVRoastPDFRequest) async throws -> Data { throw WebAPIError.notFound }
}
