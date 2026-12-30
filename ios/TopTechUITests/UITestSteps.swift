import XCTest

extension XCUIApplication {
    /// Types the emailed code on the number pad. After the sign-up form iOS may slide in
    /// its "Save password?" sheet (AutoFill, another process) a moment later; while it is
    /// up or on its way the code field takes no taps or `typeText`, so answer "Not now"
    /// and tap the keyboard's keys like a person does.
    func enterVerificationCode(_ digits: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(textFields["code.field"].waitForExistence(timeout: 10), "code screen", file: file, line: line)
        dismissSavePasswordPrompt(within: 3)
        for digit in digits {
            let key = keys[String(digit)]
            if !key.waitForExistence(timeout: 2) {
                dismissSavePasswordPrompt(within: 3)
                if !keys["1"].exists { textFields["code.field"].tap() }
            }
            XCTAssertTrue(key.waitForExistence(timeout: 5), "number pad key \(digit)", file: file, line: line)
            key.tap()
        }
    }

    /// Answers the system "Save password?" sheet with "Not now" if it shows within `seconds`.
    func dismissSavePasswordPrompt(within seconds: TimeInterval) {
        let notNow = buttons.matching(NSPredicate(format: "label IN %@", ["Ahora no", "Not Now"])).firstMatch
        if notNow.waitForExistence(timeout: seconds) { notNow.tap() }
    }
}
