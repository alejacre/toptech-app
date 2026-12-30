import XCTest

/// Walks CV Roast on the mock backend: pick a CV (`-UITestSampleCV` stands in for the
/// Files picker), options, consent, the analysing wait, the result (light and dark),
/// a saved roast from the history, the result in dark mode and the form at a large text size. Screenshots go
/// to the `screenshots` artifact next to the main walk's.
final class CVRoastUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func testRoastFlow() throws {
        launch()
        openCVRoast()

        app.buttons["cvRoast.upload"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["cvRoast.file"].waitForExistence(timeout: 5))
        app.buttons["cvRoast.brutality.savage"].tap()
        let role = app.textFields["cvRoast.targetRole"]
        role.tap()
        role.typeText("Frontend Engineer\n")
        settle()
        snapshot("10-cv-roast-input")

        reveal(app.descendants(matching: .any).matching(identifier: "cvRoast.consent").firstMatch).tap() // a toggle (`.isToggle`), not a plain button
        let submit = reveal(app.buttons["cvRoast.submit"])
        XCTAssertTrue(submit.isEnabled)
        submit.tap()

        XCTAssertTrue(app.descendants(matching: .any)["cvRoast.analyzing"].waitForExistence(timeout: 10))
        sleep(2) // elapsed time ticks, status reads "Analizando"
        snapshot("11-cv-roast-analyzing")

        XCTAssertTrue(app.descendants(matching: .any)["cvRoast.result"].waitForExistence(timeout: 30))
        settle()
        snapshot("12-cv-roast-result")
        app.swipeUp()
        settle()
        snapshot("13-cv-roast-result-blocks")

        // Back to the form, then a saved roast from the history.
        app.buttons["cvRoast.analyzeAnother"].tap()
        let row = reveal(app.buttons["cvRoast.history.row"].firstMatch)
        row.tap()
        XCTAssertTrue(app.descendants(matching: .any)["cvRoast.result"].waitForExistence(timeout: 5))
        settle()
        snapshot("15-cv-roast-history")
    }

    func testResultInDarkMode() throws {
        launch(extra: ["-UITestDarkMode"])
        openCVRoast()
        app.buttons["cvRoast.upload"].tap()
        reveal(app.descendants(matching: .any).matching(identifier: "cvRoast.consent").firstMatch).tap() // a toggle (`.isToggle`), not a plain button
        reveal(app.buttons["cvRoast.submit"]).tap()
        XCTAssertTrue(app.descendants(matching: .any)["cvRoast.result"].waitForExistence(timeout: 30))
        settle()
        snapshot("14-cv-roast-result-dark")
    }

    func testFormAtLargeTextSize() throws {
        launch(extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
        openCVRoast()
        app.buttons["cvRoast.upload"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["cvRoast.file"].waitForExistence(timeout: 5))
        settle()
        snapshot("16-cv-roast-large-text")
    }

    // MARK: Steps

    private func launch(extra: [String] = []) {
        app = XCUIApplication()
        app.launchArguments = ["-UITestMockBackend", "-UITestSampleCV", "-AppleLanguages", "(es)", "-AppleLocale", "es_ES"] + extra
        app.launch()
    }

    /// Mock sign-up (code `123456`), then Tools → CV Roast.
    private func openCVRoast() {
        let email = app.textFields["login.email"]
        XCTAssertTrue(email.waitForExistence(timeout: 15))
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
        app.enterVerificationCode("123456")

        let tabBar = app.tabBars.firstMatch
        XCTAssertTrue(tabBar.waitForExistence(timeout: 10))
        tabBar.buttons.element(boundBy: 1).tap()
        let tool = app.buttons["tool.cvRoast"]
        XCTAssertTrue(tool.waitForExistence(timeout: 5))
        tool.tap()
        XCTAssertTrue(app.buttons["cvRoast.upload"].waitForExistence(timeout: 5))
    }

    /// Scrolls until `element` can be tapped.
    @discardableResult
    private func reveal(_ element: XCUIElement) -> XCUIElement {
        for _ in 0..<6 where !(element.exists && element.isHittable) {
            app.swipeUp()
        }
        XCTAssertTrue(element.isHittable, "\(element) not reachable")
        return element
    }

    private func settle() {
        Thread.sleep(forTimeInterval: 1.2)
    }

    private func snapshot(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let folder = ProcessInfo.processInfo.environment["SCREENSHOT_DIR"], !folder.isEmpty {
            let url = URL(fileURLWithPath: folder).appendingPathComponent("\(name).png")
            try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
            try? screenshot.pngRepresentation.write(to: url)
        }
    }
}
