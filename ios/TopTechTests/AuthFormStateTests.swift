import XCTest
@testable import TopTech

/// Only the button that started an auth step shows progress; the others wait disabled.
@MainActor
final class AuthFormStateTests: XCTestCase {
    func testAppleSignInBusiesTheFormButNotThePasswordButton() async {
        let form = AuthFormState()
        let gate = AsyncGate()

        let step = Task { await form.run(.apple) { await gate.wait() } }
        await waitUntil { form.isSubmitting }

        XCTAssertTrue(form.isRunning(.apple))
        XCTAssertFalse(form.isRunning(.primary), "the email button keeps its title while Apple's prompt is open")

        await gate.open()
        await step.value
        XCTAssertFalse(form.isSubmitting)
        XCTAssertFalse(form.isRunning(.apple))
    }

    func testAStepWithoutAKindIsThePrimaryButtons() async {
        let form = AuthFormState()
        let gate = AsyncGate()

        let step = Task { await form.run { await gate.wait() } }
        await waitUntil { form.isSubmitting }

        XCTAssertTrue(form.isRunning(.primary))
        await gate.open()
        await step.value
        XCTAssertFalse(form.isRunning(.primary))
    }

    private func waitUntil(_ condition: () -> Bool) async {
        for _ in 0..<200 where !condition() {
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
    }
}

/// Holds an auth step open until the test lets it finish.
private actor AsyncGate {
    private var isOpen = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func wait() async {
        if isOpen { return }
        await withCheckedContinuation { waiters.append($0) }
    }

    func open() {
        isOpen = true
        waiters.forEach { $0.resume() }
        waiters = []
    }
}
