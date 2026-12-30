import XCTest

/// The main flow at a watchable pace, for the `flow-video` CI artifact (CI records
/// the simulator around this test only): sign in with the code → Inicio →
/// Herramientas → CV Roast analysis and result → Mock Interview setup, call and
/// report → Candidaturas, add one → Perfil. Mock backend, no network.
final class FlowVideoTests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-UITestMockBackend", "-UITestSampleCV", "-AppleLanguages", "(es)", "-AppleLocale", "es_ES"]
        app.launch()
    }

    func testMainFlow() throws {
        // Sign in: account, then the emailed code.
        let email = app.textFields["login.email"]
        XCTAssertTrue(email.waitForExistence(timeout: 15))
        pause()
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
        pause()
        app.enterVerificationCode("123456")

        // Inicio
        let tabBar = app.tabBars.firstMatch
        XCTAssertTrue(tabBar.waitForExistence(timeout: 10))
        pause()
        app.swipeUp()
        pause()

        // Herramientas → CV Roast: pick, consent, analysis, result.
        tabBar.buttons.element(boundBy: 1).tap()
        let cvRoast = app.buttons["tool.cvRoast"]
        XCTAssertTrue(cvRoast.waitForExistence(timeout: 5))
        pause()
        cvRoast.tap()
        let upload = app.buttons["cvRoast.upload"]
        XCTAssertTrue(upload.waitForExistence(timeout: 5))
        upload.tap()
        XCTAssertTrue(app.descendants(matching: .any)["cvRoast.file"].waitForExistence(timeout: 5))
        pause()
        reveal(app.descendants(matching: .any).matching(identifier: "cvRoast.consent").firstMatch).tap()
        reveal(app.buttons["cvRoast.submit"]).tap()
        XCTAssertTrue(app.descendants(matching: .any)["cvRoast.analyzing"].waitForExistence(timeout: 10))
        pause()
        XCTAssertTrue(app.descendants(matching: .any)["cvRoast.result"].waitForExistence(timeout: 30))
        pause()
        app.swipeUp()
        pause()
        app.navigationBars.buttons.element(boundBy: 0).tap()

        // Mock Interview: setup, a typed answer in the call, hang up, report.
        let interview = app.buttons["tool.mockInterview"]
        XCTAssertTrue(interview.waitForExistence(timeout: 5))
        interview.tap()
        walkMockInterview()
        app.navigationBars.buttons.element(boundBy: 0).tap()

        // Candidaturas: add one.
        tabBar.buttons.element(boundBy: 2).tap()
        let add = app.buttons["applications.add"]
        XCTAssertTrue(add.waitForExistence(timeout: 5))
        pause()
        add.tap()
        let company = app.textFields["applications.company"]
        XCTAssertTrue(company.waitForExistence(timeout: 5))
        company.tap()
        company.typeText("Typeform")
        let role = app.textFields["applications.role"]
        role.tap()
        role.typeText("iOS Engineer")
        pause()
        app.buttons["applications.save"].tap()
        XCTAssertTrue(app.buttons["application.mock-job-1"].waitForExistence(timeout: 5))
        pause()

        // Perfil
        tabBar.buttons.element(boundBy: 3).tap()
        XCTAssertTrue(app.textFields["profile.name"].waitForExistence(timeout: 5))
        pause()
        app.swipeUp()
        pause()
    }

    private func walkMockInterview() {
        XCTAssertTrue(app.buttons["interview.who.change"].waitForExistence(timeout: 10))
        pause()
        let consent = app.descendants(matching: .any).matching(identifier: "interview.consent").firstMatch
        reveal(consent)
        consent.tap() // the shared LaunchConsent checkbox (`.isToggle`), as in CV Roast
        let start = app.buttons["interview.start"]
        reveal(start)
        start.tap()

        let typeToggle = app.buttons["interview.typeToggle"]
        XCTAssertTrue(typeToggle.waitForExistence(timeout: 10), "call screen")
        XCTAssertTrue(text(containing: "soy Marina").waitForExistence(timeout: 15), "first question")
        pause()
        typeToggle.tap()
        let field = app.descendants(matching: .any)["interview.typedField"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("Soy ingeniera frontend y he liderado el checkout de una app de movilidad.")
        app.buttons["interview.send"].tap()
        XCTAssertTrue(text(containing: "proyecto").waitForExistence(timeout: 15), "second question")
        pause()

        app.buttons["interview.endCall"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["interview.report"].firstMatch.waitForExistence(timeout: 20), "report")
        pause()
        app.swipeUp()
        pause()
    }

    /// Scrolls until `element` sits fully above the floating tab bar.
    @discardableResult
    private func reveal(_ element: XCUIElement) -> XCUIElement {
        let tabBar = app.tabBars.firstMatch
        for _ in 0..<10 {
            let limit = tabBar.exists ? tabBar.frame.minY : app.frame.maxY
            if element.exists, element.isHittable, element.frame.maxY < limit - 8 { break }
            app.swipeUp(velocity: .slow)
        }
        return element
    }

    private func text(containing value: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", value)).firstMatch
    }

    /// Time on each screen for the viewer.
    private func pause() {
        Thread.sleep(forTimeInterval: 1.5)
    }
}
