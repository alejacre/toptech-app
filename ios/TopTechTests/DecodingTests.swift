import XCTest
@testable import TopTech

/// The models decode what Convex returns: plain JSON numbers as doubles (`1.0`),
/// omitted optional fields, `null` for unlimited, `{"$float": ...}` for Infinity.
final class DecodingTests: XCTestCase {
    func testSignedOutEntitlementsFromConvexDev() throws {
        let plan = try decodeFixture(Entitlements.self, "entitlements-signed-out")
        XCTAssertFalse(plan.isAuthenticated)
        XCTAssertEqual(plan.planFamily, .free)
        XCTAssertEqual(plan.remaining(.cvRoast), .count(1))
        XCTAssertTrue(plan.isLocked(.linkedin))
        XCTAssertTrue(plan.isLocked(.coverLetter))
        XCTAssertFalse(plan.isLocked(.mockInterview))
        XCTAssertEqual(plan.featureLimit.count, 1)
    }

    func testPaidEntitlementsWithUnlimitedAndInfinity() throws {
        let plan = try decodeFixture(Entitlements.self, "entitlements-elite")
        XCTAssertEqual(plan.planFamily, .elite)
        XCTAssertEqual(plan.remaining(.mockInterview), .unlimited)
        XCTAssertEqual(plan.remaining(.cvRoast), .count(58))
        XCTAssertTrue(plan.isLocked(.coverLetter))
        let infinite = try XCTUnwrap(plan.perFeatureLimits?["mockInterview"])
        XCTAssertFalse(infinite.isFinite)
        XCTAssertNil(infinite.count)
    }

    func testCurrentUser() throws {
        let user = try XCTUnwrap(decodeFixture(CurrentUser?.self, "current-user"))
        XCTAssertEqual(user.id, "k17abc123users")
        XCTAssertEqual(user.displayName, "Ana")
        XCTAssertNil(user.phone)
        XCTAssertNil(try JSONDecoder().decode(CurrentUser?.self, from: Data("null".utf8)))
    }

    func testActivity() throws {
        let empty = try decodeFixture(Activity.self, "activity-signed-out")
        XCTAssertEqual(empty, .empty)
        let activity = try decodeFixture(Activity.self, "activity")
        XCTAssertEqual(activity.salaryAnalyses.first?.baseRange?.median, 50000)
        XCTAssertNil(activity.generatedResumes.first?.targetRole)
        XCTAssertEqual(activity.jobApplications.first?.status, .interviewing)
    }

    func testMilestones() throws {
        let progress = try decodeFixture(MilestoneProgress.self, "milestones")
        XCTAssertEqual(progress.milestones.count, 2)
        XCTAssertTrue(progress.milestones[0].isResolved)
        XCTAssertEqual(progress.milestones[1].cohortName, "Otoño 2026")
        XCTAssertNil(progress.milestones[1].source)
        XCTAssertEqual(progress.progressPercent, 50)
    }

    func testJobApplicationsFoldLegacyAndUnknownStatuses() throws {
        let jobs = try decodeFixture([JobApplication].self, "job-applications")
        XCTAssertEqual(jobs.count, 4)
        XCTAssertEqual(jobs[0].contact?.name, "Marta")
        XCTAssertEqual(jobs[0].statusHistory?.count, 3)
        XCTAssertEqual(jobs[0].interviewDates?.count, 2)
        XCTAssertEqual(jobs[1].status.normalized, .saved) // wishlist
        XCTAssertEqual(jobs[2].status.normalized, .interviewing) // interview
        XCTAssertEqual(jobs[3].status, .saved) // unknown "archived"
    }

    func testCVRoasts() throws {
        let recent = try decodeFixture([CVRoastSummary].self, "cv-roast-recent")
        XCTAssertEqual(recent.map(\.id), ["k57roast1", "k57roast2"])
        XCTAssertNil(recent[1].title)
        let roast = try XCTUnwrap(decodeFixture(CVRoast?.self, "cv-roast"))
        XCTAssertEqual(roast.analysis.overallScore, 64)
        XCTAssertEqual(roast.analysis.quickWins[1].title, nil)
        XCTAssertEqual(roast.analysis.methodologyScores?.professionalism, 80)
        XCTAssertEqual(roast.cvFileId, "kg2storage1")
    }

    func testAIJobStatus() throws {
        let done = try decodeFixture(AIJobStatus.self, "ai-job-status")
        XCTAssertEqual(done.status, .completed)
        XCTAssertEqual(done.resultId, "k57roast1")
        XCTAssertEqual(done.result?["overallScore"]?.numberValue, 64)
        let failed = try decodeFixture(AIJobStatus.self, "ai-job-status-failed")
        XCTAssertTrue(failed.isFinished)
        XCTAssertEqual(failed.error, "AI_REFUSED")
    }

    func testVoiceInterview() throws {
        let quota = try decodeFixture(VoiceQuota.self, "voice-quota")
        XCTAssertEqual(quota.remainingMinutes, 45)
        let unlimited = try JSONDecoder().decode(VoiceQuota.self, from: Data(#"{"unlimited":true,"limitSeconds":null,"usedSeconds":120.0,"remainingSeconds":36000.0,"window":"unlimited"}"#.utf8))
        XCTAssertNil(unlimited.limitSeconds)
        XCTAssertEqual(quota.trial, false)
        XCTAssertNil(unlimited.trial, "older deployments do not send it")
        let session = try decodeFixture(VoiceSession.self, "voice-session")
        XCTAssertEqual(session.transcript?[1].typed, true)
        XCTAssertEqual(session.endReason, .user)
        XCTAssertEqual(session.cvSource?.kind, "roast")
        let pending = try decodeFixture(PendingVoiceAnalysis.self, "voice-pending-analysis")
        XCTAssertNil(pending.analysisJobId)
        let start = try decodeFixture(VoiceSessionStart.self, "voice-session-start")
        XCTAssertEqual(start.plannedSeconds, 840)
    }

    func testSettings() throws {
        let settings = try decodeFixture([String: JSONValue].self, "settings")
        XCTAssertEqual(settings["rateLimit.default.maxRequests"], .number(15))
        XCTAssertEqual(settings["cleanup.purgeUnreferencedUploads"], .bool(false))
        XCTAssertEqual(settings["hero.stat1.label"]?.stringValue, "📊 CVs analizados")
    }

    func testConvexNumberDecodesInt64() throws {
        // {"$integer": base64(little-endian int64 7)}
        let number = try JSONDecoder().decode(ConvexNumber.self, from: Data(#"{"$integer":"BwAAAAAAAAA="}"#.utf8))
        XCTAssertEqual(number.value, 7)
    }
}
