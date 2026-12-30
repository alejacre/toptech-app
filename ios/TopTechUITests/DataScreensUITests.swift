import XCTest

/// Inicio, Herramientas, Candidaturas and Perfil on the mock backend, signed in
/// as the sample user: the main actions and a screenshot of each state.
final class DataScreensUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-UITestMockBackend", "-UITestSignedIn", "-AppleLanguages", "(es)", "-AppleLocale", "es_ES"]
    }

    func testHomeAndTools() throws {
        app.launch()
        let title = app.staticTexts["home.nextAction.title"]
        XCTAssertTrue(app.buttons["home.nextAction"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.navigationBars["Hola, Ana"].exists || app.staticTexts["Hola, Ana"].exists, "greets with the first name")
        settle()
        snapshot("10-home-next-step")

        // "Ya lo hice" swaps in the next action.
        let firstLabel = title.label
        app.buttons["home.nextAction.done"].tap()
        let changed = NSPredicate { _, _ in title.exists && title.label != firstLabel }
        expectation(for: changed, evaluatedWith: nil)
        waitForExpectations(timeout: 5)

        // Journey: progress and phases; a step opens its tool only when the app has it.
        let cvRoastStep = app.buttons["journey.cvRoast"]
        scroll(to: cvRoastStep)
        settle()
        snapshot("11-home-journey")
        let salary = app.descendants(matching: .any)["journey.salary"]
        scroll(to: salary)
        XCTAssertTrue(salary.exists)
        XCTAssertFalse(app.buttons["journey.salary"].exists, "a tool without a native screen is not tappable")
        settle()
        snapshot("12-home-journey-later-steps")
        scroll(to: app.buttons["journey.mockInterview"])
        app.buttons["journey.mockInterview"].tap()
        XCTAssertTrue(app.navigationBars.buttons.element(boundBy: 0).waitForExistence(timeout: 5))
        app.navigationBars.buttons.element(boundBy: 0).tap()

        // Herramientas: only the tools that work in the app, with what the plan leaves.
        app.tabBars.buttons.element(boundBy: 1).tap()
        XCTAssertTrue(app.buttons["tool.cvRoast"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["tool.mockInterview"].exists)
        for hidden in ["resumeBuilder", "selfMap", "brandBoost", "salary", "coverLetter", "resources"] {
            XCTAssertFalse(app.buttons["tool.\(hidden)"].exists, hidden)
        }
        settle()
        snapshot("13-tools")
    }

    func testApplicationsAddChangeStatusEditDelete() throws {
        app.launch()
        let tabBar = app.tabBars.firstMatch
        XCTAssertTrue(tabBar.waitForExistence(timeout: 15))
        tabBar.buttons.element(boundBy: 2).tap()

        // Add
        app.buttons["applications.add"].tap()
        let company = app.textFields["applications.company"]
        XCTAssertTrue(company.waitForExistence(timeout: 5))
        company.tap()
        company.typeText("Typeform")
        let role = app.textFields["applications.role"]
        role.tap()
        role.typeText("iOS Engineer")
        settle()
        snapshot("14-application-new")
        app.buttons["applications.save"].tap()

        let row = app.buttons["application.mock-job-1"]
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertTrue(row.label.contains("Guardada"), row.label)
        settle()
        snapshot("15-applications")

        // Swipe right moves it to the next status.
        row.swipeRight()
        let advance = app.buttons["Avanzar"]
        if advance.waitForExistence(timeout: 2) && advance.isHittable { advance.tap() }
        let preparing = NSPredicate { _, _ in row.label.contains("Preparando") }
        expectation(for: preparing, evaluatedWith: nil)
        waitForExpectations(timeout: 5)

        // Filter by status.
        app.buttons["filter.preparing"].tap()
        XCTAssertTrue(row.waitForExistence(timeout: 3))
        XCTAssertFalse(app.buttons["application.mock-job-cabify"].exists)
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Todas'")).firstMatch.tap()

        // Edit
        row.tap()
        let location = app.textFields["Ubicación"]
        XCTAssertTrue(app.buttons["applications.save"].waitForExistence(timeout: 5))
        if location.exists {
            location.tap()
            location.typeText("Barcelona")
        }
        settle()
        snapshot("16-application-edit")
        app.buttons["applications.save"].tap()
        XCTAssertTrue(row.waitForExistence(timeout: 5))

        // Swipe left, delete, confirm.
        row.swipeLeft()
        let delete = app.buttons["Eliminar"].firstMatch
        XCTAssertTrue(delete.waitForExistence(timeout: 3))
        delete.tap()
        confirmDestructive("Eliminar")
        let gone = NSPredicate { _, _ in !row.exists }
        expectation(for: gone, evaluatedWith: nil)
        waitForExpectations(timeout: 5)
    }

    func testProfileEditAndAccountDeletion() throws {
        app.launch()
        let tabBar = app.tabBars.firstMatch
        XCTAssertTrue(tabBar.waitForExistence(timeout: 15))
        tabBar.buttons.element(boundBy: 3).tap()

        let name = app.textFields["profile.name"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Ana García"].exists)
        settle()
        snapshot("17-profile")

        name.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        let current = (name.value as? String) ?? ""
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count))
        name.typeText("Ana María García")
        let phone = app.textFields["profile.phone"]
        phone.tap()
        phone.typeText("600123456")
        app.buttons["profile.save"].tap()
        XCTAssertTrue(app.staticTexts["Ana María García"].waitForExistence(timeout: 5))
        settle()
        snapshot("18-profile-saved")

        // Account deletion: typed confirmation, then a last alert.
        let deleteAccount = app.buttons["profile.deleteAccount"]
        scroll(to: deleteAccount)
        deleteAccount.tap()
        let confirmation = app.textFields["deleteAccount.confirmation"]
        XCTAssertTrue(confirmation.waitForExistence(timeout: 5))
        let deleteConfirm = app.buttons["deleteAccount.confirm"]
        XCTAssertFalse(deleteConfirm.isEnabled)
        confirmation.tap()
        confirmation.typeText("ELIMINAR")
        settle()
        snapshot("19-delete-account")
        app.buttons["deleteAccount.confirm"].tap()
        XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 3))
        app.alerts.firstMatch.buttons["Eliminar definitivamente"].tap()
        // While it runs there is no way out, so a failure always finds the user here.
        let locked = NSPredicate { _, _ in !(tabBar.exists && tabBar.isHittable) && deleteConfirm.exists && !deleteConfirm.isEnabled }
        expectation(for: locked, evaluatedWith: nil)
        waitForExpectations(timeout: 6)
        XCTAssertTrue(app.textFields["login.email"].waitForExistence(timeout: 20), "deleting signs out")
    }

    func testDarkModeAndLargeText() throws {
        app.launchArguments += ["-UITestDarkMode", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"]
        app.launch()
        XCTAssertTrue(app.staticTexts["home.nextAction.title"].waitForExistence(timeout: 15))
        settle()
        snapshot("20-home-dark-large-text")
        app.tabBars.buttons.element(boundBy: 2).tap()
        XCTAssertTrue(app.buttons["applications.add"].waitForExistence(timeout: 5))
        settle()
        snapshot("21-applications-dark-large-text")
        app.tabBars.buttons.element(boundBy: 3).tap()
        settle()
        snapshot("22-profile-dark-large-text")
    }

    // MARK: Helpers

    /// The destructive button of a confirmation dialog, wherever iOS puts it.
    private func confirmDestructive(_ label: String) {
        for container in [app.sheets.firstMatch, app.alerts.firstMatch] where container.waitForExistence(timeout: 2) {
            let button = container.buttons[label].firstMatch
            if button.exists {
                button.tap()
                return
            }
        }
        let candidates = app.buttons.matching(identifier: label)
        let last = candidates.element(boundBy: max(0, candidates.count - 1))
        XCTAssertTrue(last.waitForExistence(timeout: 2))
        last.tap()
    }

    private func scroll(to element: XCUIElement) {
        for _ in 0..<6 where !(element.exists && element.isHittable) {
            app.swipeUp()
        }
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
