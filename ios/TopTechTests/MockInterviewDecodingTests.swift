import XCTest
@testable import TopTech

/// `mockInterviews.getMyRecent`, `mockInterviews.getById` and
/// `voiceInterviews.getInterviewContext`, decoded from their real shapes.
final class MockInterviewDecodingTests: XCTestCase {
    func testRecentInterviews() throws {
        let recent = try decodeFixture([MockInterviewSummary].self, "mock-interviews-recent")
        XCTAssertEqual(recent.map(\.id), ["km1voice", "km0legacy"])
        XCTAssertEqual(recent[0].format, "voice")
        XCTAssertNil(recent[1].format)
        XCTAssertEqual(recent[1].score, 61)
    }

    func testAVoiceInterviewAndItsReport() throws {
        let interview = try decodeFixture(MockInterviewRecord.self, "mock-interview-voice")
        XCTAssertTrue(interview.isVoice)
        XCTAssertEqual(interview.transcript?.last?.typed, true)
        XCTAssertEqual(interview.coachTips?.first?.text, "Cierra con el impacto.")
        let analysis = try XCTUnwrap(VoiceAnalysis(interview.analysis))
        XCTAssertEqual(analysis.overallScore, 74)
        XCTAssertEqual(analysis.weakestAnswer?.improved, "Soy ingeniera y subí la conversión un 12 %.")
        XCTAssertEqual(analysis.nextSteps.first?.tool, .resume)
        XCTAssertEqual(analysis.deliveryNotes, "Ritmo tranquilo.")
    }

    func testInterviewContext() throws {
        let context = try decodeFixture(InterviewContext.self, "interview-context")
        XCTAssertEqual(context.defaultApplicationId, "kd7job")
        XCTAssertNil(context.cvOptions[1].tailoredFor)
        var values = VoiceSetupValues()
        values.apply(context.applications[0])
        XCTAssertEqual(values.company, .aws)
        XCTAssertEqual(values.companyName, "")
        XCTAssertEqual(VoiceSetupValues.resolveCv(context, applicationId: values.applicationId, choice: nil)?.id, "kr1")
    }
}
