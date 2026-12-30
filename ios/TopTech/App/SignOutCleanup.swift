import Foundation

/// What a signed-in user leaves on this device, cleared on every sign out and after
/// deleting the account (`AuthSession.onSignedOut`), so the next person to sign in
/// on the phone never sees it.
@MainActor
enum SignOutCleanup {
    static func run(
        roasts: PendingRoastStore = .standard,
        defaults: UserDefaults = .standard,
        temporaryFolder: URL = FileManager.default.temporaryDirectory,
        urlCache: URLCache = .shared
    ) async {
        // The running CV Roast job and the CV file kept to attach after it.
        roasts.clear()
        // Interview reminders: the list and their notifications.
        await InterviewReminders.removeAll(defaults: defaults)
        // Exported roast PDFs, DOCX previews and other scratch files.
        let files = (try? FileManager.default.contentsOfDirectory(at: temporaryFolder, includingPropertiesForKeys: nil)) ?? []
        for file in files { try? FileManager.default.removeItem(at: file) }
        // Profile photos and other responses cached by URLSession.
        urlCache.removeAllCachedResponses()
    }
}
