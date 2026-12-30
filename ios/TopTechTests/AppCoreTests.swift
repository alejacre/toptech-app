import ConvexMobile
import CoreText
import UIKit
import XCTest
@testable import TopTech

/// Args reach Convex as its validators expect.
final class ConvexArgsTests: XCTestCase {
    private func encoded(_ args: ConvexArgs) throws -> [String: Any] {
        let json = try args.values.convexEncode()
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
    }

    func testCreateArgsOmitNilsAndSendPlainNumbers() throws {
        var job = NewJobApplication(company: "Glovo", role: "Staff Engineer")
        job.salaryMin = 60000
        job.appliedAt = Date(timeIntervalSince1970: 1_760_000_000)
        job.contact = .init(name: "Marta", role: nil, linkedinUrl: nil)

        let json = try encoded(job.convexArgs)

        XCTAssertEqual(Set(json.keys), ["company", "role", "status", "salaryMin", "appliedAt", "contact"])
        XCTAssertEqual(json["status"] as? String, "saved")
        XCTAssertEqual(json["salaryMin"] as? Double, 60000, "a v.number(), never {\"$integer\": …}")
        XCTAssertEqual(json["appliedAt"] as? Double, 1_760_000_000_000)
        XCTAssertEqual((json["contact"] as? [String: Any])?.keys.sorted(), ["name"])
    }

    func testPatchArgs() throws {
        let patch = JobApplicationPatch(status: .interviewing, interviewDates: [Date(timeIntervalSince1970: 1)], clear: ["url"])
        let json = try encoded(patch.convexArgs(id: "k77job1"))
        XCTAssertEqual(json["id"] as? String, "k77job1")
        XCTAssertEqual(json["interviewDates"] as? [Double], [1000])
        XCTAssertEqual(json["clear"] as? [String], ["url"])
        XCTAssertNil(json["company"])
    }

    func testTranscriptArgs() throws {
        var args = ConvexArgs()
        args["transcript"] = [TranscriptTurn(speaker: .candidate, text: "Hola", typed: true), TranscriptTurn(speaker: .interviewer, text: "¿Qué tal?")]
            .map { $0 as ConvexEncodable? }
        let turns = try XCTUnwrap(encoded(args)["transcript"] as? [[String: Any]])
        XCTAssertEqual(turns[0]["speaker"] as? String, "candidate")
        XCTAssertEqual(turns[0]["typed"] as? Bool, true)
        XCTAssertNil(turns[1]["typed"])
    }

    func testBackendErrorCodes() {
        XCTAssertEqual(BackendError(ClientError.ConvexError(data: #"{"code":"NO_MINUTES"}"#)).code, "NO_MINUTES")
        XCTAssertEqual(BackendError(ClientError.ConvexError(data: #""Upload limit reached""#)).code, "Upload limit reached")
        XCTAssertEqual(BackendError(ClientError.ServerError(msg: "Not authenticated")), .notAuthenticated)
        XCTAssertEqual(BackendError(ClientError.ConvexError(data: #""Not authenticated""#)), .notAuthenticated)
    }
}

final class AppConfigTests: XCTestCase {
    func testOnlyAConfiguredURLCounts() {
        let key = "TopTechConvexURL"
        XCTAssertNil(AppConfig.configuredURL(key, in: [:]))
        XCTAssertNil(AppConfig.configuredURL(key, in: [key: ""]))
        XCTAssertNil(AppConfig.configuredURL(key, in: [key: "$(TOPTECH_CONVEX_URL)"]), "an unexpanded build setting")
        XCTAssertNil(AppConfig.configuredURL(key, in: [key: "happy-animal-123"]))
        XCTAssertEqual(AppConfig.configuredURL(key, in: [key: "https://happy-animal-123.convex.cloud"])?.host, "happy-animal-123.convex.cloud")
    }
}

/// App Store privacy manifest.
final class PrivacyManifestTests: XCTestCase {
    func testTheAppShipsItsPrivacyManifest() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "PrivacyInfo", withExtension: "xcprivacy"), "PrivacyInfo.xcprivacy is not in the app bundle")
        let manifest = try XCTUnwrap(PropertyListSerialization.propertyList(from: Data(contentsOf: url), format: nil) as? [String: Any])
        XCTAssertEqual(manifest["NSPrivacyTracking"] as? Bool, false)
        let apis = (manifest["NSPrivacyAccessedAPITypes"] as? [[String: Any]] ?? []).reduce(into: [String: [String]]()) {
            $0[$1["NSPrivacyAccessedAPIType"] as? String ?? ""] = $1["NSPrivacyAccessedAPITypeReasons"] as? [String]
        }
        XCTAssertEqual(apis["NSPrivacyAccessedAPICategoryUserDefaults"], ["CA92.1"])
        XCTAssertEqual(apis["NSPrivacyAccessedAPICategoryFileTimestamp"], ["C617.1"])
        let collected = (manifest["NSPrivacyCollectedDataTypes"] as? [[String: Any]] ?? [])
        let types = Set(collected.compactMap { $0["NSPrivacyCollectedDataType"] as? String })
        for type in ["EmailAddress", "Name", "PhoneNumber", "PhotosorVideos", "AudioData", "OtherUserContent"] {
            XCTAssertTrue(types.contains("NSPrivacyCollectedDataType\(type)"), type)
        }
        XCTAssertTrue(collected.allSatisfy { $0["NSPrivacyCollectedDataTypeTracking"] as? Bool == false && $0["NSPrivacyCollectedDataTypeLinked"] as? Bool == true })
    }
}

final class DesignSystemTests: XCTestCase {
    func testBundledFontsAreRegistered() {
        for name in ["Aspekta-400", "Aspekta-700", "Aspekta-800", "TopTechMacrons-Regular", "TopTechMacrons-Bold", "TopTechMacrons-ExtraBold"] {
            XCTAssertNotNil(UIFont(name: name, size: 17), "\(name) is not registered (UIAppFonts)")
        }
    }

    /// Aspekta has no Ō/Ē: the cascade must draw them with TopTech Macrons, not the system font.
    func testWordmarkMacronsUseTheMacronFont() {
        let font = Typography.uiFont(size: 30, weight: .extraBold)
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: "TŌPTĒCH", attributes: [.font: font]))
        let runs = CTLineGetGlyphRuns(line) as? [CTRun] ?? []
        let fonts = runs.compactMap { run -> String? in
            let attributes = CTRunGetAttributes(run) as NSDictionary
            guard let runFont = attributes[kCTFontAttributeName as String] else { return nil }
            return CTFontCopyPostScriptName(runFont as! CTFont) as String
        }
        XCTAssertTrue(fonts.contains("Aspekta-800"), "fonts: \(fonts)")
        XCTAssertTrue(fonts.contains("TopTechMacrons-ExtraBold"), "fonts: \(fonts)")
        XCTAssertFalse(fonts.contains { $0.hasPrefix(".SF") || $0.contains("Helvetica") }, "fonts: \(fonts)")
    }

    func testBrandColours() {
        let accent = UIColor(Theme.accent).resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
        var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        accent.getRed(&r, green: &g, blue: &b, alpha: &a)
        XCTAssertEqual(Int((r * 255).rounded()), 0x5A)
        XCTAssertEqual(Int((g * 255).rounded()), 0xBB)
        XCTAssertEqual(Int((b * 255).rounded()), 0xBD)

        let background = UIColor(Theme.background).resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
        background.getRed(&r, green: &g, blue: &b, alpha: &a)
        XCTAssertEqual(Int((r * 255).rounded()), 0xFB)
        XCTAssertEqual(Int((b * 255).rounded()), 0xF8)

        XCTAssertEqual(Theme.scoreTone(70), Theme.success)
        XCTAssertEqual(Theme.scoreTone(69), Theme.warning)
        XCTAssertEqual(Theme.scoreTone(49), Theme.destructive)
    }
}

final class LocalizationTests: XCTestCase {
    private func bundle(_ language: String) throws -> Bundle {
        let path = try XCTUnwrap(Bundle.main.path(forResource: language, ofType: "lproj"), "no \(language).lproj")
        return try XCTUnwrap(Bundle(path: path))
    }

    func testEveryLanguageShipsTheWebWording() throws {
        let expected = ["es": "Inicia sesión", "en": "Log in", "fr": "Connexion", "it": "Accedi"]
        for (language, _) in expected {
            let value = try bundle(language).localizedString(forKey: "auth.login.title", value: "MISSING", table: nil)
            XCTAssertNotEqual(value, "MISSING", language)
            XCTAssertNotEqual(value, "auth.login.title", language)
        }
        XCTAssertEqual(try bundle("es").localizedString(forKey: "auth.login.title", value: nil, table: nil), "Inicia sesión")
        XCTAssertEqual(try bundle("es").localizedString(forKey: "app.tabs.home", value: nil, table: nil), "Inicio")
    }

    func testPlurals() throws {
        let format = try bundle("es").localizedString(forKey: "shell.plan.remaining %lld", value: nil, table: nil)
        XCTAssertEqual(String.localizedStringWithFormat(format, 1), "1 uso restante")
        XCTAssertEqual(String.localizedStringWithFormat(format, 3), "3 usos restantes")
    }

    func testPositionalArguments() throws {
        let format = try bundle("en").localizedString(forKey: "dashboard.journey.progress %lld %lld", value: nil, table: nil)
        XCTAssertEqual(String(format: format, 2, 9), "2 of 9 completed")
    }

    func testDefaultLanguageIsSpanish() {
        XCTAssertEqual(Bundle.main.developmentLocalization, "es")
    }
}

@MainActor
final class MockBackendTests: XCTestCase {
    func testMutationsUpdateLiveQueries() async throws {
        let backend = MockBackend(applications: [])
        var iterator = backend.jobApplications().makeAsyncIterator()
        let initial = try await iterator.next()
        XCTAssertEqual(initial?.count, 0)

        let id = try await backend.createJobApplication(NewJobApplication(company: "Glovo", role: "Staff Engineer"))
        let afterCreate = try await iterator.next()
        XCTAssertEqual(afterCreate?.first?.id, id)

        try await backend.updateJobApplicationStatus(id, status: .applied, appliedAt: nil, offerOutcome: nil)
        let afterUpdate = try await iterator.next()
        XCTAssertEqual(afterUpdate?.first?.status, .applied)

        try await backend.removeJobApplication(id)
        let afterRemove = try await iterator.next()
        XCTAssertEqual(afterRemove?.count, 0)
    }

    func testMockSessionSignsInWithTheCode() async throws {
        let environment = AppEnvironment.mock(signedIn: false)
        await environment.start()
        XCTAssertEqual(environment.session.state, .signedOut)
        let outcome = try await environment.session.signUp(name: "Ana", email: "ana@example.com", password: "secret-123")
        XCTAssertEqual(outcome, .needsVerification)
        try await environment.session.verifyEmail(email: "ana@example.com", code: MockAuthTransport.code)
        try await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertEqual(environment.session.state, .signedIn)
        let jwt = try await environment.session.accessToken(forceRefresh: false)
        XCTAssertNotNil(jwt)
    }

    func testWeakPasswordIsRejectedLocally() async {
        let environment = AppEnvironment.mock(signedIn: false)
        do {
            _ = try await environment.session.signUp(name: "Ana", email: "ana@example.com", password: "short")
            XCTFail("Expected weakPassword")
        } catch {
            XCTAssertEqual(error as? AuthError, .weakPassword)
        }
    }
}

final class JobStatusTests: XCTestCase {
    func testJobStatusPipeline() {
        XCTAssertEqual(JobStatus.saved.next, .preparing)
        XCTAssertEqual(JobStatus.interview.next, .offer)
        XCTAssertEqual(JobStatus.rejected.next, .rejected)
        XCTAssertEqual(JobStatus.wishlist.normalized, .saved)
    }
}
