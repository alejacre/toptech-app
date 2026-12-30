import XCTest

/// Walks every main screen on the mock backend (`-UITestMockBackend`, no network)
/// and attaches a screenshot of each. CI exports them to the `screenshots` artifact.
final class ScreenshotTests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-UITestMockBackend", "-AppleLanguages", "(es)", "-AppleLocale", "es_ES"]
        app.launch()
    }

    func testMainScreens() throws {
        // Login
        let email = app.textFields["login.email"]
        XCTAssertTrue(email.waitForExistence(timeout: 15))
        snapshot("01-login")

        // Password reset, and back
        app.buttons["login.forgot"].tap()
        XCTAssertTrue(app.textFields["reset.email"].waitForExistence(timeout: 5))
        settle()
        snapshot("01-reset-password")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(email.waitForExistence(timeout: 5))

        // Sign up → code entry
        app.buttons["login.modeToggle"].tap()
        let name = app.textFields["login.name"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        name.tap()
        name.typeText("Ana García")
        email.tap()
        email.typeText("ana@example.com")
        let password = app.secureTextFields["login.password"]
        password.tap()
        password.typeText("secret-123\n")

        XCTAssertTrue(app.textFields["code.field"].waitForExistence(timeout: 10))
        snapshot("02-code-entry")

        // Code → home
        app.enterVerificationCode("123456")
        let tabBar = app.tabBars.firstMatch
        XCTAssertTrue(tabBar.waitForExistence(timeout: 10))
        settle()
        snapshot("03-home")

        // Tools, CV Roast, Mock Interview
        tabBar.buttons.element(boundBy: 1).tap()
        let cvRoast = app.buttons["tool.cvRoast"]
        XCTAssertTrue(cvRoast.waitForExistence(timeout: 5))
        settle()
        snapshot("04-tools")

        cvRoast.tap()
        XCTAssertTrue(app.buttons["cvRoast.upload"].waitForExistence(timeout: 5))
        settle()
        snapshot("05-cv-roast")
        app.navigationBars.buttons.element(boundBy: 0).tap()

        let interview = app.buttons["tool.mockInterview"]
        if !interview.waitForExistence(timeout: 3) { app.swipeUp() }
        XCTAssertTrue(interview.waitForExistence(timeout: 5))
        interview.tap()
        walkMockInterview()
        app.navigationBars.buttons.element(boundBy: 0).tap()

        // Applications, Profile
        tabBar.buttons.element(boundBy: 2).tap()
        XCTAssertTrue(app.buttons["applications.add"].waitForExistence(timeout: 5))
        settle()
        snapshot("07-applications")

        tabBar.buttons.element(boundBy: 3).tap()
        XCTAssertTrue(app.navigationBars.firstMatch.waitForExistence(timeout: 5))
        settle()
        snapshot("08-profile")

        // Sign out returns to the login screen.
        let signOut = app.buttons["profile.signOut"]
        for _ in 0..<4 where !(signOut.exists && signOut.isHittable) {
            app.swipeUp()
        }
        signOut.tap()
        XCTAssertTrue(app.textFields["login.email"].waitForExistence(timeout: 10))
    }

    /// The two "Cambiar" of the Mock Interview setup: each opens its fields in place and
    /// closes with its "Listo", which "who" lacks while the role is missing.
    func testInterviewSetupSections() throws {
        openInterviewSetup()
        let changeWho = app.buttons["interview.who.change"]
        let changeHow = app.buttons["interview.how.change"]
        XCTAssertNotEqual(changeWho.label, changeHow.label, "VoiceOver tells them apart")

        // Who: the company comes from the candidatura, so it is not asked.
        changeWho.tap()
        let role = app.textFields["interview.role"]
        XCTAssertTrue(role.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["interview.application"].exists)
        XCTAssertFalse(app.buttons["interview.company.general"].exists, "company asked with a candidatura chosen")
        settle()
        snapshot("06a-interview-setup-who")

        // After the text, inside the field's padding (which takes no focus).
        role.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let current = (role.value as? String) ?? ""
        role.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count) + "\n")
        let done = app.buttons["interview.who.done"]
        XCTAssertTrue(role.waitForExistence(timeout: 2), "stays open without a role")
        XCTAssertFalse(done.exists, "no Listo while the role is missing")
        XCTAssertEqual(interviewSummary("missing").label, "Escribe el puesto para empezar.")
        role.tap()
        role.typeText("QA Lead")
        XCTAssertTrue(role.exists, "typing the missing role does not close it")
        role.typeText("\n")
        reveal(done)
        done.tap()
        XCTAssertTrue(changeWho.waitForExistence(timeout: 5), "closed")
        XCTAssertTrue(interviewSummary("who").label.contains("QA Lead"), interviewSummary("who").label)

        // How
        changeHow.tap()
        let tips = app.descendants(matching: .any).matching(identifier: "interview.liveFeedback").firstMatch
        XCTAssertTrue(tips.waitForExistence(timeout: 5))
        settle()
        snapshot("06a-interview-setup-how")
        reveal(tips)
        tips.tap()
        let howDone = app.buttons["interview.how.done"]
        reveal(howDone)
        howDone.tap()
        XCTAssertTrue(changeHow.waitForExistence(timeout: 5))
        XCTAssertTrue(interviewSummary("how").label.contains("Consejos en directo"), interviewSummary("how").label)
    }

    /// General practice: with no candidatura chosen, the company is asked.
    func testInterviewSetupGeneralPractice() throws {
        openInterviewSetup()
        app.buttons["interview.who.change"].tap()
        let application = app.buttons["interview.application"]
        XCTAssertTrue(application.waitForExistence(timeout: 5))
        application.tap()
        let noApplication = app.buttons["Ninguna, práctica general"].firstMatch
        XCTAssertTrue(noApplication.waitForExistence(timeout: 5))
        noApplication.tap()
        let google = app.buttons["interview.company.google"]
        XCTAssertTrue(google.waitForExistence(timeout: 5), "company asked")
        settle()
        snapshot("06a-interview-setup-general")
        google.tap()
        let done = app.buttons["interview.who.done"]
        reveal(done)
        done.tap()
        XCTAssertTrue(app.buttons["interview.who.change"].waitForExistence(timeout: 5))
        XCTAssertTrue(interviewSummary("who").label.contains("Google"), interviewSummary("who").label)
    }

    /// Without a candidatura "who" is open by itself, and a role alone says what is missing.
    func testInterviewSetupWithoutApplications() throws {
        openInterviewSetup(["-UITestNoApplications"], ready: app.textFields["interview.role"])
        let missing = interviewSummary("missing")
        XCTAssertEqual(missing.label, "Elige la empresa para empezar.")
        let role = app.textFields["interview.role"]
        role.tap()
        role.typeText("QA Lead\n")
        XCTAssertEqual(missing.label, "Elige la empresa para empezar.")
        XCTAssertFalse(app.buttons["interview.who.done"].exists)
        settle()
        snapshot("06a-interview-setup-empty")

        // "Otra empresa" without a name starts, and shows no company.
        app.buttons["interview.company.general"].tap()
        let done = app.buttons["interview.who.done"]
        XCTAssertTrue(done.waitForExistence(timeout: 5))
        XCTAssertFalse(missing.exists)
        reveal(done)
        done.tap()
        XCTAssertTrue(app.buttons["interview.who.change"].waitForExistence(timeout: 5))
        XCTAssertFalse(interviewSummary("who").label.contains("Otra empresa"), interviewSummary("who").label)
    }

    func testInterviewSetupLargeText() throws {
        openInterviewSetup(["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
        settle()
        snapshot("06a-interview-setup-large-text")
        app.buttons["interview.who.change"].tap()
        XCTAssertTrue(app.textFields["interview.role"].waitForExistence(timeout: 5))
        settle()
        snapshot("06a-interview-setup-who-large-text")
    }

    /// Launches straight into the Mock Interview setup, signed in.
    private func openInterviewSetup(_ arguments: [String] = [], ready: XCUIElement? = nil) {
        app.terminate()
        app.launchArguments += ["-UITestSignedIn", "-UITestRoute", "mockInterview"] + arguments
        app.launch()
        XCTAssertTrue((ready ?? app.buttons["interview.who.change"]).waitForExistence(timeout: 15), "setup on screen")
    }

    /// A text of the setup: the closed "who" or "how" row, or what is "missing".
    private func interviewSummary(_ part: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: "interview.\(part)").firstMatch
    }

    /// Mock Interview on the scripted interviewer: setup (prefilled from the
    /// latest candidatura) → call with a typed answer → hang up → report.
    private func walkMockInterview() {
        XCTAssertTrue(app.buttons["interview.who.change"].waitForExistence(timeout: 10), "setup ready with the candidatura's data")
        XCTAssertTrue(interviewSummary("who").label.contains("Cabify"), interviewSummary("who").label)
        XCTAssertFalse(app.textFields["interview.role"].exists, "the fields stay closed")
        settle()
        snapshot("06a-interview-setup")

        let consent = app.descendants(matching: .any).matching(identifier: "interview.consent").firstMatch
        reveal(consent)
        XCTAssertTrue(consent.exists, "consent checkbox")
        consent.tap() // the shared LaunchConsent checkbox (`.isToggle`), as in CV Roast
        XCTAssertTrue(app.buttons["interview.start"].isEnabled, "consent on")

        let start = app.buttons["interview.start"]
        reveal(start)
        XCTAssertTrue(start.isEnabled, "start enabled")
        start.tap()

        // Marina greets; answer in text.
        let typeToggle = app.buttons["interview.typeToggle"]
        XCTAssertTrue(typeToggle.waitForExistence(timeout: 10), "call screen")
        XCTAssertTrue(text(containing: "soy Marina").waitForExistence(timeout: 15), "first question")
        settle()
        snapshot("06b-interview-call-voice")
        typeToggle.tap()
        let field = app.descendants(matching: .any)["interview.typedField"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5), "typed answer field")
        field.tap()
        field.typeText("Soy ingeniera frontend y he liderado el checkout de una app de movilidad.")
        let send = app.buttons["interview.send"]
        if !send.isEnabled { snapshot("06x-typed-answer-not-sendable") }
        XCTAssertTrue(send.isEnabled, "typed answer ready to send")
        send.tap()
        let answered = text(containing: "liderado el checkout").waitForExistence(timeout: 5)
        let asked = text(containing: "proyecto").waitForExistence(timeout: 15)
        if !(answered && asked) { snapshot("06x-after-typed-answer") }
        XCTAssertTrue(answered, "typed answer in the captions")
        XCTAssertTrue(asked, "second question")
        sleep(2) // the second question finishes streaming
        snapshot("06b-interview-call")

        app.buttons["interview.endCall"].tap()
        let report = app.descendants(matching: .any)["interview.report"].firstMatch
        XCTAssertTrue(report.waitForExistence(timeout: 20), "report after the call")
        settle()
        snapshot("06c-interview-report")
        app.swipeUp()
        settle()
        snapshot("06c-interview-report-more")
    }

    /// Scrolls until `element` sits fully above the floating tab bar.
    private func reveal(_ element: XCUIElement) {
        let tabBar = app.tabBars.firstMatch
        for _ in 0..<10 {
            let limit = tabBar.exists ? tabBar.frame.minY : app.frame.maxY
            if element.exists, element.isHittable, element.frame.maxY < limit - 8 { return }
            app.swipeUp(velocity: .slow)
        }
    }

    private func text(containing value: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", value)).firstMatch
    }

    /// Lets animations (score rings, transitions) finish before a screenshot.
    private func settle() {
        Thread.sleep(forTimeInterval: 1.2)
    }

    private func snapshot(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        // Also written straight to disk when CI passes a folder (TEST_RUNNER_SCREENSHOT_DIR).
        if let folder = ProcessInfo.processInfo.environment["SCREENSHOT_DIR"], !folder.isEmpty {
            let url = URL(fileURLWithPath: folder).appendingPathComponent("\(name).png")
            try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
            try? screenshot.pngRepresentation.write(to: url)
        }
    }
}
