import XCTest
@testable import TopTech

/// Captions, the realtime protocol, the setup rules, request building, the
/// report normalization and the analysis flow of Mock Interview.
@MainActor
final class VoiceInterviewTests: XCTestCase {
    // MARK: Captions

    private func event(_ type: String, _ fields: [String: JSONValue] = [:]) -> JSONValue {
        var object = fields
        object["type"] = .string(type)
        return .object(object)
    }

    private func added(_ id: String, role: String, after previous: String? = nil, text: String? = nil) -> JSONValue {
        let content: [JSONValue] = text.map { [.object(["type": .string("input_text"), "text": .string($0)])] } ?? []
        var fields: [String: JSONValue] = ["item": .object(["id": .string(id), "type": .string("message"), "role": .string(role), "content": .array(content)])]
        if let previous { fields["previous_item_id"] = .string(previous) }
        return event("conversation.item.added", fields)
    }

    func testCaptionsFollowTheConversationOrderNotTheArrivalOrder() {
        var captions = Captions()
        captions.apply(added("a1", role: "assistant"))
        captions.apply(event("response.output_audio_transcript.delta", ["item_id": .string("a1"), "delta": .string("Cuéntame ")]))
        captions.apply(event("response.output_audio_transcript.delta", ["item_id": .string("a1"), "delta": .string("de ti")]))
        captions.apply(event("response.output_audio_transcript.done", ["item_id": .string("a1"), "transcript": .string("Cuéntame de ti.")]))
        captions.apply(added("u1", role: "user", after: "a1"))
        // The interviewer answers before the candidate's transcription arrives.
        captions.apply(added("a2", role: "assistant", after: "u1"))
        captions.apply(event("response.output_audio_transcript.done", ["item_id": .string("a2"), "transcript": .string("¿Y por qué aquí?")]))
        captions.apply(event("conversation.item.input_audio_transcription.completed", ["item_id": .string("u1"), "transcript": .string("Soy Ana.")]))

        XCTAssertEqual(captions.transcript.map(\.text), ["Cuéntame de ti.", "Soy Ana.", "¿Y por qué aquí?"])
        XCTAssertEqual(captions.transcript.map(\.speaker), [.interviewer, .candidate, .interviewer])
        XCTAssertEqual(captions.candidateTurnContext("u1"), CandidateTurnContext(question: "Cuéntame de ti.", answer: "Soy Ana.", turnIndex: 1))
        XCTAssertNil(captions.candidateTurnContext("a2"), "only candidate turns get coach tips")
    }

    func testATypedAnswerKeepsItsTextWhenTheServerEchoesIt() {
        var captions = Captions()
        captions.addTyped(id: "typed_1", text: "Lideré el checkout")
        captions.apply(added("typed_1", role: "user", text: "Lideré el checkout"))
        captions.apply(event("conversation.item.input_audio_transcription.completed", ["item_id": .string("typed_1"), "transcript": .string("otra cosa")]))

        XCTAssertEqual(captions.transcript, [TranscriptTurn(speaker: .candidate, text: "Lideré el checkout", typed: true)])
    }

    func testTheTranscriptDropsEmptyTurnsAndKeepsTheServerLimits() {
        var captions = Captions()
        captions.apply(added("a1", role: "assistant"))
        captions.apply(event("conversation.item.input_audio_transcription.completed", ["item_id": .string("u1"), "transcript": .string(String(repeating: "x", count: 5000))]))
        captions.apply(event("conversation.item.created", ["item": .object(["id": .string("s1"), "type": .string("message"), "role": .string("system")])]))

        XCTAssertEqual(captions.transcript.count, 1)
        XCTAssertEqual(captions.transcript.first?.text.count, 4000)
        XCTAssertTrue(captions.transcript.hasCandidateSpeech)
        XCTAssertFalse([TranscriptTurn(speaker: .interviewer, text: "Hola", typed: nil)].hasCandidateSpeech)
    }

    // MARK: Protocol

    func testTimeCuesScheduleTheLastQuestionNinetySecondsBeforeTheEnd() {
        XCTAssertEqual(RealtimeProtocol.scheduleTimeCues(plannedSeconds: 900), [
            .init(cue: .twoMinutesLeft, atSeconds: 810), .init(cue: .timeUp, atSeconds: 900),
        ])
        XCTAssertEqual(RealtimeProtocol.scheduleTimeCues(plannedSeconds: 120), [.init(cue: .timeUp, atSeconds: 120)])
        XCTAssertEqual(RealtimeProtocol.scheduleTimeCues(plannedSeconds: 0), [])
        let schedule = RealtimeProtocol.scheduleTimeCues(plannedSeconds: 900)
        XCTAssertEqual(RealtimeProtocol.dueTimeCues(schedule, elapsedSeconds: 905, sent: [.twoMinutesLeft]), [.timeUp])
    }

    func testServerHangUpReasonAndClock() {
        XCTAssertEqual(RealtimeProtocol.serverHangupReason(elapsedSeconds: 1015, reservedSeconds: 1020), .limit)
        XCTAssertEqual(RealtimeProtocol.serverHangupReason(elapsedSeconds: 300, reservedSeconds: 1020), .error)
        XCTAssertEqual(RealtimeProtocol.formatClock(905.7), "15:05")
        XCTAssertEqual(CallEndReason.limit.serverReason, .error)
        XCTAssertEqual(CallEndReason.interviewer.serverReason, .interviewer)
    }

    func testEndOfInterviewKnowsWhetherTheGoodbyeWasSpoken() {
        let call: JSONValue = .object(["type": .string("function_call"), "name": .string("end_interview"), "call_id": .string("c1")])
        let speech: JSONValue = .object(["type": .string("message"), "content": .array([.object(["type": .string("output_audio"), "transcript": .string("Gracias.")])])])
        XCTAssertEqual(RealtimeProtocol.endOfInterviewRequest(event("response.done", ["response": .object(["output": .array([speech, call])])])), .init(callId: "c1", spoke: true))
        XCTAssertEqual(RealtimeProtocol.endOfInterviewRequest(event("response.done", ["response": .object(["output": .array([call])])])), .init(callId: "c1", spoke: false))
        XCTAssertNil(RealtimeProtocol.endOfInterviewRequest(event("response.done", ["response": .object(["output": .array([speech])])])))
    }

    func testTheEventsTheClientSendsMatchTheWeb() throws {
        let opening = RealtimeProtocol.openingEvents(.en)
        XCTAssertEqual(opening.compactMap { $0["type"]?.stringValue }, ["conversation.item.create", "response.create"])
        XCTAssertTrue(jsonArray(opening[0]["item"]?["content"])?.first?["text"]?.stringValue?.hasPrefix("Start the interview now in English") == true)

        let typed = RealtimeProtocol.typedAnswerEvents("Hola", itemId: "typed_x")
        let json = try XCTUnwrap(String(data: JSONEncoder().encode(typed[0]), encoding: .utf8))
        XCTAssertTrue(json.contains(#""role":"user""#))
        XCTAssertTrue(json.contains(#""type":"input_text""#))

        let goodbye = RealtimeProtocol.goodbyeEvents(callId: "c1", language: .fr)
        XCTAssertEqual(goodbye.count, 3)
        XCTAssertTrue(jsonArray(goodbye[1]["item"]?["content"])?.first?["text"]?.stringValue?.contains("in French") == true)
    }

    // MARK: Setup

    func testApplicationCompaniesMatchTheNamedInterviewers() {
        XCTAssertEqual(VoiceSetupValues.matchCompany("Amazon Web Services"), .aws)
        XCTAssertEqual(VoiceSetupValues.matchCompany("L'Oréal España"), .loreal)
        XCTAssertEqual(VoiceSetupValues.matchCompany("Google LLC"), .google)
        XCTAssertEqual(VoiceSetupValues.matchCompany("Boston Consulting Group"), .bcg)
        XCTAssertNil(VoiceSetupValues.matchCompany("Metadata Labs"))
        XCTAssertNil(VoiceSetupValues.matchCompany("Glovo"))
    }

    private func applied(_ company: String) -> VoiceSetupValues {
        var values = VoiceSetupValues()
        values.apply(InterviewContext.Application(id: "kd7job", company: company, role: "Senior Frontend Engineer", status: "interviewing", updatedAt: 0, hasDescription: true))
        return values
    }

    func testTheCompanyComesFromTheApplication() {
        let own = applied("Cabify")
        XCTAssertEqual(own.company, .general)
        XCTAssertEqual(own.companyName, "Cabify")
        XCTAssertFalse(own.whoMissing, "ready to start")

        let named = applied("Google LLC")
        XCTAssertEqual(named.company, .google)
        XCTAssertEqual(named.companyName, "")
        XCTAssertFalse(named.whoMissing)
    }

    func testGeneralPracticeKeepsCompanyAndRoleToEdit() {
        var values = applied("Cabify")
        values.clearApplication()
        XCTAssertNil(values.applicationId)
        XCTAssertTrue(values.isSelected(.company(.general)))
        XCTAssertEqual(values.companyName, "Cabify")
        XCTAssertEqual(values.role, "Senior Frontend Engineer")
    }

    func testTheCollapsedListIsShortAndEndsWithOtherAndMore() {
        let values = VoiceSetupValues()
        let chips = values.companyChips(expanded: false)

        XCTAssertLessThanOrEqual(chips.count, VoiceSetupValues.collapsedChipCount + 1)
        XCTAssertEqual(Array(chips.suffix(2)), [.company(.general), .more])
        let expanded = values.companyChips(expanded: true)
        XCTAssertFalse(expanded.contains(.more))
        XCTAssertEqual(expanded, VoiceSetupValues.namedCompanies.map(CompanyChip.company) + [.company(.general)])
    }

    func testAHiddenSelectionStaysVisibleWhenCollapsed() {
        var values = VoiceSetupValues()
        values.company = .uber
        let chips = values.companyChips(expanded: false)

        XCTAssertTrue(chips.contains(.company(.uber)), "the chosen company never hides behind Más")
        XCTAssertEqual(chips.last, .more)
    }

    func testChoosingAChipSetsCompanyAndName() {
        var values = applied("Cabify")
        values.choose(.company(.general))
        XCTAssertEqual(values.company, .general)
        XCTAssertEqual(values.companyName, "", "'Otra empresa' asks for a name")

        values.companyName = "Cabify"
        values.choose(.company(.meta))
        XCTAssertEqual(values.company, .meta)
        XCTAssertEqual(values.companyName, "", "a named interviewer needs no typed name")
        XCTAssertTrue(values.isSelected(.company(.meta)))
        XCTAssertFalse(values.isSelected(.company(.general)))

        values.choose(.more)
        XCTAssertEqual(values.company, .meta, "Más only shows more companies")
    }

    func testWhoOpensByItselfWhileSomethingIsMissingAndClosesWithThePrefill() {
        let sections = VoiceSetupSections()
        XCTAssertTrue(sections.whoOpen(VoiceSetupValues()), "no company, no role")
        XCTAssertFalse(sections.whoOpen(applied("Cabify")), "the candidatura fills both")

        var noRole = VoiceSetupValues()
        noRole.company = .google
        XCTAssertTrue(sections.whoOpen(noRole))
    }

    func testWhoStaysOpenWhileTypingAndClosesOnlyWithDone() {
        var sections = VoiceSetupSections()
        var values = VoiceSetupValues()
        values.company = .google
        sections.holdWho(values)
        values.role = "QA"
        XCTAssertTrue(sections.whoOpen(values), "the last gap was just filled, the user is still typing")
        sections.finishWho(values)
        XCTAssertFalse(sections.whoOpen(values))

        sections.openWho()
        values.role = "Q"
        sections.finishWho(values)
        values.role = "QA Lead"
        XCTAssertTrue(sections.whoOpen(values), "it cannot close with the role missing")
    }

    func testWhatIsMissingAsksForTheCompanyFirst() {
        var values = VoiceSetupValues()
        XCTAssertEqual(values.missingWho, .company)
        values.role = "QA Lead"
        XCTAssertEqual(values.missingWho, .company, "a role alone does not start the call")
        values.company = .google
        XCTAssertNil(values.missingWho)
        values.role = " "
        XCTAssertEqual(values.missingWho, .role)
    }

    private func context(_ applications: [(id: JobApplicationID, company: String)], cvs: [InterviewContext.CVOption] = []) -> InterviewContext {
        InterviewContext(
            applications: applications.map { .init(id: $0.id, company: $0.company, role: "Product Engineer", status: "applied", updatedAt: 0, hasDescription: true) },
            defaultApplicationId: applications.first?.id, cvOptions: cvs, defaultCv: nil
        )
    }

    func testALatePrefillFillsWhoAfterEditingHow() {
        var values = VoiceSetupValues()
        values.interviewType = .technical
        values.durationMinutes = 20
        values.language = .fr
        values.prefill(from: context([("kd7job", "Glovo")]), keeping: [])

        XCTAssertEqual(values.applicationId, "kd7job")
        XCTAssertEqual(values.companyName, "Glovo")
        XCTAssertEqual(values.role, "Product Engineer")
        XCTAssertEqual(values.interviewType, .technical)
        XCTAssertEqual(values.durationMinutes, 20)
        XCTAssertEqual(values.language, .fr)
    }

    func testALatePrefillKeepsTheEditedFields() {
        var typedRole = VoiceSetupValues()
        typedRole.role = "QA Lead"
        typedRole.prefill(from: context([("kd7job", "Glovo")]), keeping: [.role])
        XCTAssertEqual(typedRole.role, "QA Lead")
        XCTAssertEqual(typedRole.companyName, "Glovo")
        XCTAssertEqual(typedRole.applicationId, "kd7job")

        var ownCompany = VoiceSetupValues()
        ownCompany.choose(.company(.google))
        ownCompany.prefill(from: context([("kd7job", "Glovo")]), keeping: [.company])
        XCTAssertEqual(ownCompany.company, .google)
        XCTAssertNil(ownCompany.applicationId, "another company's offer is not attached")
        XCTAssertEqual(ownCompany.role, "Product Engineer")

        var general = applied("Cabify")
        general.clearApplication()
        general.prefill(from: context([("kd7job", "Glovo")]), keeping: [.application, .company, .role])
        XCTAssertNil(general.applicationId, "general practice stays")
        XCTAssertEqual(general.companyName, "Cabify")
    }

    func testAnApplicationThatDisappearsIsNotSent() throws {
        var values = applied("Cabify")
        values.dropMissingApplication(context([("kd7job", "Cabify")]))
        XCTAssertEqual(values.applicationId, "kd7job", "still listed")

        let without = context([("other", "Glovo")], cvs: [.init(kind: "resume", id: "kr1", title: "CV", updatedAt: 0, tailoredFor: nil)])
        values.cv = .resume("deleted")
        values.dropMissingApplication(without)
        let config = try XCTUnwrap(values.config(without))
        XCTAssertNil(config.jobApplicationId)
        XCTAssertEqual(config.companyName, "Cabify", "company and role stay, as general practice")
        XCTAssertEqual(config.cv, .noCV, "a CV that is gone shows and sends as none")
    }

    func testALaterSuggestionNeverReplacesTheJobOnScreen() {
        var values = VoiceSetupValues()
        var prefilled = false
        values.follow(context([("kd7job", "Glovo")]), keeping: [], prefilled: &prefilled)
        XCTAssertEqual(values.applicationId, "kd7job")

        // A newer candidatura is suggested, then the first one is rejected.
        values.role = "QA Lead"
        values.follow(context([("new", "Cabify"), ("kd7job", "Glovo")]), keeping: [.role], prefilled: &prefilled)
        XCTAssertEqual(values.companyName, "Glovo")
        values.follow(context([("new", "Cabify")]), keeping: [.role], prefilled: &prefilled)
        XCTAssertNil(values.applicationId, "general practice, not another job")
        XCTAssertEqual(values.companyName, "Glovo")
    }

    func testChoosingACompanyDetachesTheOffer() {
        var values = applied("Glovo")
        values.choose(.company(.google))
        XCTAssertNil(values.applicationId)
    }

    func testAChosenCvThatIsGoneGivesWayToTheSuggestedOne() {
        var values = VoiceSetupValues()
        var prefilled = true
        values.cv = .resume("deleted")
        values.follow(context([], cvs: [.init(kind: "resume", id: "kr1", title: "CV", updatedAt: 0, tailoredFor: nil)]), keeping: [], prefilled: &prefilled)
        XCTAssertNil(values.cv)
        values.cv = .noCV
        values.follow(context([]), keeping: [], prefilled: &prefilled)
        XCTAssertEqual(values.cv, .noCV, "no CV on purpose stays")
    }

    func testTheNoCvTextsPointToAToolTheAppHas() {
        let company = "Glovo"
        for text in [String(localized: "app.interview.contextNoCv"), String(localized: "app.interview.contextOfferNoCv \(company)")] {
            XCTAssertTrue(text.contains("CV Roast"), text)
        }
    }

    func testEditingHowDoesNotOpenAClosedWho() {
        var sections = VoiceSetupSections()
        let values = applied("Cabify")
        sections.holdWho(values)
        XCTAssertFalse(sections.whoOpen(values))
    }

    func testTheHowSummary() {
        var values = applied("Cabify")
        values.language = .es
        XCTAssertEqual(values.howSummary(trial: false), [.interviewType(.mixed), .length(15), .language(.es)])
        XCTAssertEqual(values.howSummary(trial: true), [.interviewType(.mixed), .language(.es)], "no length on the free trial")

        values.seniority = .senior
        values.liveFeedback = true
        XCTAssertEqual(values.howSummary(trial: false), [.interviewType(.mixed), .length(15), .language(.es), .level(.senior), .liveTips])
    }

    func testQuotaStates() {
        func quota(_ remaining: Double?, unlimited: Bool = false) -> VoiceQuota {
            VoiceQuota(unlimited: unlimited, limitSeconds: 3600, usedSeconds: 0, remainingSeconds: remaining, window: "subscription")
        }
        XCTAssertEqual(VoiceQuotaState(quota(nil, unlimited: true), durationMinutes: 15), .unlimited)
        XCTAssertEqual(VoiceQuotaState(quota(59), durationMinutes: 10), .exhausted)
        XCTAssertEqual(VoiceQuotaState(quota(2700), durationMinutes: 15), .available(remainingMinutes: 45, capMinutes: nil))
        XCTAssertEqual(VoiceQuotaState(quota(500), durationMinutes: 15), .available(remainingMinutes: 8, capMinutes: 8))
    }

    func testTheSessionRequestCarriesTheSetup() throws {
        var values = VoiceSetupValues()
        values.apply(InterviewContext.Application(id: "kd7job", company: "Glovo", role: "  Product Engineer ", status: "applied", updatedAt: 0, hasDescription: true))
        values.durationMinutes = 20
        values.language = .it
        values.liveFeedback = true
        let context = InterviewContext(
            applications: [], defaultApplicationId: nil,
            cvOptions: [
                .init(kind: "resume", id: "kr1", title: "CV", updatedAt: 0, tailoredFor: nil),
                .init(kind: "resume", id: "kr2", title: "CV Glovo", updatedAt: 0, tailoredFor: "kd7job"),
            ],
            defaultCv: .init(kind: "resume", id: "kr1")
        )

        let config = try XCTUnwrap(values.config(context))
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(config.request(sdp: "v=0"))) as? [String: Any])

        XCTAssertEqual(body["company"] as? String, "general")
        XCTAssertEqual(body["companyName"] as? String, "Glovo")
        XCTAssertEqual(body["role"] as? String, "Product Engineer")
        XCTAssertEqual(body["durationMinutes"] as? Int, 20)
        XCTAssertEqual(body["language"] as? String, "it")
        XCTAssertEqual(body["jobApplicationId"] as? String, "kd7job")
        XCTAssertEqual(body["liveFeedback"] as? Bool, true)
        XCTAssertEqual(body["interviewType"] as? String, "mixed")
        XCTAssertEqual(body["cv"] as? [String: String], ["kind": "resume", "id": "kr2"], "the CV tailored to the candidatura")
        XCTAssertNil(body["seniority"], "nil fields are omitted, zod rejects null")

        values.company = .amazon
        values.cv = .noCV
        let named = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(XCTUnwrap(values.config(context)).request(sdp: "v=0"))) as? [String: Any])
        XCTAssertNil(named["companyName"], "only `general` sends a typed company")
        XCTAssertEqual(named["cv"] as? [String: String], ["kind": "none"])

        values.role = " P "
        XCTAssertNil(values.config(context), "a role needs two characters")
    }

    // MARK: Report

    func testTheReportKeepsWhatIsUsableAndDropsTheRest() throws {
        let raw = try JSONDecoder().decode(JSONValue.self, from: Data(#"""
        {"overallScore": 140, "verdict": " Bien ", "questions": [{"question": "Q1", "score": 61.6, "summary": "s", "missing": ["", "cifras"]}, {"question": "", "score": 10}],
         "strengths": ["a", 3], "gaps": [{"point": "p", "quote": "q"}, {"quote": "sin punto"}],
         "weakestAnswer": {"question": "Q1", "original": "o", "improved": "", "why": "w"},
         "nextSteps": [{"action": "CV", "tool": "resume"}, {"action": "Otra", "tool": "rocket"}]}
        """#.utf8))
        let analysis = try XCTUnwrap(VoiceAnalysis(raw))
        XCTAssertEqual(analysis.overallScore, 100)
        XCTAssertEqual(analysis.verdict, "Bien")
        XCTAssertEqual(analysis.questions, [.init(question: "Q1", score: 62, summary: "s", missing: ["cifras"])])
        XCTAssertEqual(analysis.strengths, ["a"])
        XCTAssertEqual(analysis.gaps, [.init(point: "p", quote: "q")])
        XCTAssertNil(analysis.weakestAnswer, "without the improved answer the section has no point")
        XCTAssertEqual(analysis.nextSteps.map(\.tool), [.resume, .noTool])
        XCTAssertNil(analysis.deliveryNotes)
        XCTAssertNil(VoiceAnalysis(.object(["strengths": .array([.string("x")])])))
    }

    // MARK: Analysis flow

    private func flow(_ webAPI: AnalyzeStub) -> MockInterviewFlow {
        let call = VoiceCallController(services: FakeVoiceServices(), makeTransport: { FakeTransport() }, scheduler: ManualScheduler(), microphone: GrantedMicrophoneAccess())
        return MockInterviewFlow(backend: MockBackend(), webAPI: webAPI, call: call)
    }

    func testAnAnalysisJobLeadsToItsReport() async {
        let subject = flow(AnalyzeStub(.success(AIJobStart(success: true, jobId: "mock-ai-job", resultId: nil))))
        await subject.requestAnalysis("kv1")
        XCTAssertEqual(subject.phase, .report(MockInterviewID(MockData.completedJob.resultId!)))
    }

    func testAnExistingReportOpensAtOnce() async {
        let stub = AnalyzeStub(.success(AIJobStart(success: true, jobId: nil, resultId: "km1")))
        let subject = flow(stub)
        await subject.requestAnalysis("kv1")
        XCTAssertEqual(subject.phase, .report("km1"))
        XCTAssertEqual(stub.requests.first?.sessionId, "kv1")
    }

    func testAnalysisProblemsHaveTheirOwnScreen() async {
        let noAnswers = flow(AnalyzeStub(.failure(WebAPIError.invalidRequest(message: "NO_ANSWERS"))))
        await noAnswers.requestAnalysis("kv1")
        XCTAssertEqual(noAnswers.phase, .end(.noAnswers))

        let failed = flow(AnalyzeStub(.failure(WebAPIError.server(status: 500, message: nil))))
        await failed.requestAnalysis("kv1")
        XCTAssertEqual(failed.phase, .end(.analysisFailed))
    }

    /// A flow over a fake call, as the screen sees it (`flow.phase` picks the view).
    private func screen(_ given: AnalyzeStub? = nil) -> (MockInterviewFlow, FakeVoiceServices, FakeTransport, ManualScheduler) {
        let stub = given ?? AnalyzeStub(.success(AIJobStart(success: true, jobId: nil, resultId: "km1")))
        let services = FakeVoiceServices()
        let transport = FakeTransport()
        let scheduler = ManualScheduler()
        let call = VoiceCallController(services: services, makeTransport: { transport }, scheduler: scheduler, microphone: GrantedMicrophoneAccess())
        return (MockInterviewFlow(backend: MockBackend(), webAPI: stub, call: call), services, transport, scheduler)
    }

    func testBackgroundingWhileConnectingReturnsTheScreenToTheSetup() async {
        let (flow, services, _, _) = screen()
        flow.start(.sample)
        await settle()
        XCTAssertEqual(flow.phase, .call)
        XCTAssertEqual(flow.call.status, .connecting)

        flow.call.didEnterBackground()
        await settle()

        XCTAssertEqual(flow.phase, .setup, "never a frozen call screen without bars")
        XCTAssertEqual(services.ends.map(\.reason), [.user], "the reservation is released")
    }

    func testAPhoneCallWhileConnectingReturnsTheScreenToTheSetup() async {
        let (flow, services, _, _) = screen()
        flow.start(.sample)
        await settle()

        flow.call.audioInterrupted()
        await settle()

        XCTAssertEqual(flow.phase, .setup)
        XCTAssertEqual(services.ends.count, 1)
    }

    func testAnUnsavedCallCanBeSavedAgainAndThenGetsItsReport() async {
        let stub = AnalyzeStub(.success(AIJobStart(success: true, jobId: nil, resultId: "km1")))
        let (flow, services, transport, scheduler) = screen(stub)
        services.endHangs = true
        flow.start(.sample)
        await settle()
        transport.emit("session.created")
        XCTAssertTrue(flow.call.sendTyped("Lideré el checkout."))
        flow.call.end()
        await settle()
        XCTAssertEqual(flow.phase, .call, "still ending while the save waits")
        for _ in 0..<VoiceCallController.endAttempts {
            scheduler.advance(by: VoiceCallController.endTimeoutSeconds)
            await settle()
        }
        XCTAssertEqual(flow.phase, .end(.notSaved))
        XCTAssertTrue(stub.requests.isEmpty)

        services.endHangs = false
        flow.retrySave()
        XCTAssertEqual(flow.phase, .end(.saving))
        await settle()

        XCTAssertEqual(flow.phase, .report("km1"))
        XCTAssertEqual(services.ends.last?.transcript, [TranscriptTurn(speaker: .candidate, text: "Lideré el checkout.", typed: true)])
        XCTAssertEqual(services.ends.last?.reason, .user)
        XCTAssertEqual(stub.requests.first?.sessionId, "kv1session")
    }

    func testARetriedSaveThatFailsAgainStaysOnNotSaved() async {
        let (flow, services, transport, scheduler) = screen()
        services.endFailures = 100
        flow.start(.sample)
        await settle()
        transport.emit("session.created")
        flow.call.sendTyped("Respuesta")
        flow.call.end()
        await settle()
        XCTAssertEqual(flow.phase, .end(.notSaved))

        flow.retrySave()
        await settle()
        XCTAssertEqual(flow.phase, .end(.notSaved))
        _ = scheduler
    }

    func testACallWithoutAnswersIsNotAnalyzed() async {
        let services = FakeVoiceServices()
        let transport = FakeTransport()
        let stub = AnalyzeStub(.success(AIJobStart(success: true, jobId: nil, resultId: "km1")))
        let call = VoiceCallController(services: services, makeTransport: { transport }, scheduler: ManualScheduler(), microphone: GrantedMicrophoneAccess())
        let subject = MockInterviewFlow(backend: MockBackend(), webAPI: stub, call: call)

        await call.start(.sample)
        transport.emit("session.created")
        call.end()
        await settle()

        XCTAssertEqual(subject.phase, .end(.noAnswers))
        XCTAssertTrue(stub.requests.isEmpty)
    }
}

/// A `WebAPIClient` whose analysis route answers with `result`.
@MainActor
private final class AnalyzeStub: WebAPIClient {
    let result: Result<AIJobStart, Error>
    private(set) var requests: [VoiceAnalyzeRequest] = []

    init(_ result: Result<AIJobStart, Error>) {
        self.result = result
    }

    func roastCV(_ request: CVRoastRequest) async throws -> AIJobStart { throw WebAPIError.notFound }
    func startVoiceInterview(_ request: VoiceSessionRequest) async throws -> VoiceSessionStart { throw WebAPIError.notFound }
    func coachTip(_ request: VoiceCoachRequest) async throws -> AsyncThrowingStream<String, Error> { throw WebAPIError.notFound }
    func cvRoastPDF(_ request: CVRoastPDFRequest) async throws -> Data { throw WebAPIError.notFound }

    func analyzeVoiceInterview(_ request: VoiceAnalyzeRequest) async throws -> AIJobStart {
        requests.append(request)
        return try result.get()
    }
}
