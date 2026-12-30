import Foundation
import Observation

/// CV Roast end to end, like the web page:
/// file → text + page image on device → `POST /api/roast-cv` (Bearer) → poll
/// `aiJobs.getStatus` → the roast row (`resultId`) → upload the original file
/// (`generateUploadUrl`) and `attachSourceFile` → result.
///
/// A started job is saved (`PendingRoastStore`), so leaving the screen, sending the
/// app to the background or relaunching it resumes the wait instead of losing it.
/// The saved job belongs to the user who started it: another account never resumes it.
@MainActor
@Observable
final class CVRoastFlow {
    enum Stage: Equatable {
        case form
        /// Reading the file and starting the job.
        case submitting
        case analyzing(PendingRoast)
        case result(CVRoastID)
        /// The web's "beta error" screen: an unexpected failure, with retry.
        case failed(CVRoastFailure)
    }

    private(set) var stage: Stage
    /// The server's state of the running job (`pending` → queued, `processing` → analysing).
    private(set) var jobState: AIJobStatus.State?
    /// A problem shown on the form (file refused, plan limit, rate limit…).
    private(set) var notice: CVRoastFailure?

    private(set) var file: PickedCV?
    var options = CVRoastOptions()
    var consent = false

    private let store: PendingRoastStore
    /// The signed-in user (`AuthSession.userId`), owner of the jobs this flow saves.
    private(set) var userId: String?
    /// Seam for tests: how long to wait between `/api/roast-cv` retries.
    var retryDelay: (Int) async throws -> Void = { attempt in
        try await Task.sleep(nanoseconds: UInt64(attempt + 1) * 1_000_000_000)
    }
    var makePoller: (AIJobID, Backend) -> AIJobPoller = { jobId, backend in
        AIJobPoller(fetch: AIJobPoller.reading(jobId, from: backend), isAuthenticated: { backend.isAuthenticated })
    }

    init(store: PendingRoastStore = .standard) {
        self.store = store
        stage = .form
    }

    /// Picks up the job `userId` left running (never another account's). Call when the screen appears.
    func restore(for userId: String?) {
        self.userId = userId
        guard stage == .form, let pending = store.load(for: userId) else { return }
        stage = .analyzing(pending)
    }

    var canSubmit: Bool { file != nil && consent && stage == .form }

    var isWorking: Bool {
        switch stage {
        case .submitting, .analyzing: true
        default: false
        }
    }

    // MARK: Form

    func select(_ cv: PickedCV) {
        file = cv
        notice = nil
    }

    func refuse(_ error: CVDocumentError) {
        notice = CVRoastFailure(error)
    }

    func clearFile() {
        file = nil
    }

    func show(_ id: CVRoastID) {
        stage = .result(id)
    }

    #if DEBUG
    /// `-UITestRoute cvRoastError`: the error screen without a failing job.
    func showFailureForUITests(_ failure: CVRoastFailure) {
        stage = .failed(failure)
    }
    #endif

    /// Back to an empty form ("Analizar otro").
    func reset() {
        store.clear()
        file = nil
        options = CVRoastOptions()
        consent = false
        notice = nil
        jobState = nil
        stage = .form
    }

    /// From the error screen back to the form, keeping the file and options.
    func backToForm() {
        notice = nil
        stage = .form
    }

    // MARK: Run

    func submit(backend: Backend, webAPI: WebAPIClient) async {
        guard let file, stage == .form else { return }
        stage = .submitting
        notice = nil
        jobState = .pending
        do {
            let prepared = try await CVDocumentReader.prepare(file)
            let request = CVRoastRequest(prepared: prepared, options: options)
            let started = try await startJob(request, webAPI: webAPI)
            guard let jobId = started.jobId else { throw WebAPIError.invalidResponse }
            let pending = PendingRoast(
                jobId: jobId,
                userId: userId,
                startedAt: Date().timeIntervalSince1970,
                sourceFile: file.keepsSourceFile ? store.saveSource(file.data, kind: file.kind) : nil,
                sourceContentType: file.keepsSourceFile ? file.contentType : nil
            )
            store.save(pending)
            stage = .analyzing(pending)
        } catch {
            fail(CVRoastFailure(error))
        }
    }

    /// Follows the saved job until it settles. The view runs it in a `.task` keyed by the
    /// job and the scene phase, so it stops in the background and restarts on return.
    func follow(backend: Backend) async {
        guard case .analyzing(let pending) = stage else { return }
        let poller = makePoller(pending.jobId, backend)
        do {
            let status = try await poller.wait(startedAt: Date(timeIntervalSince1970: pending.startedAt)) { [weak self] state in
                self?.jobState = state
            }
            guard let resultId = status.resultId else { throw WebAPIError.invalidResponse }
            let roastId = CVRoastID(resultId)
            await attachSource(of: pending, to: roastId, backend: backend)
            store.clear()
            jobState = nil
            stage = .result(roastId)
        } catch is CancellationError {
            // Left the screen or went to the background: the saved job resumes later.
        } catch {
            store.clear()
            fail(CVRoastFailure(error))
        }
    }

    /// Like the web, the original file is linked only after a successful analysis;
    /// a failed upload never hides the result.
    private func attachSource(of pending: PendingRoast, to roast: CVRoastID, backend: Backend) async {
        guard let path = pending.sourceFile, let type = pending.sourceContentType,
              let data = store.source(at: path) else { return }
        if let fileId = try? await backend.uploadCVFile(data, contentType: type) {
            try? await backend.attachCVSourceFile(roast: roast, file: fileId)
        }
    }

    /// `fetchWithRetry`: two more tries on 502/503/504 and network errors.
    private func startJob(_ request: CVRoastRequest, webAPI: WebAPIClient) async throws -> AIJobStart {
        var attempt = 0
        while true {
            do {
                return try await webAPI.roastCV(request)
            } catch let error as WebAPIError where attempt < 2 && error.isRetryable {
                try await retryDelay(attempt)
                attempt += 1
            }
        }
    }

    private func fail(_ failure: CVRoastFailure) {
        jobState = nil
        if failure.showsOnForm {
            notice = failure
            stage = .form
        } else {
            stage = .failed(failure)
        }
    }
}

/// What went wrong, as the user reads it. Each case names its copy.
enum CVRoastFailure: Equatable {
    case fileType, fileTooLarge, unreadable, scanned
    /// 403 `plan_limit`: neutral wording, no price, no way to buy (App Store).
    case planLimit
    case rateLimited
    case sessionExpired
    case offline
    /// `CV_TOO_LONG`.
    case cvTooLong
    /// 413: the CV (its page image) is too big to send.
    case requestTooLarge
    /// `AI_DISABLED`: the AI tools are paused.
    case aiDisabled
    case timedOut
    /// Anything else: the web's beta error screen.
    case generic

    init(_ error: Error) {
        switch error {
        case let error as CVDocumentError: self.init(error)
        case let error as AIJobWaitError:
            switch error {
            case .failed(let code) where code == "CV_TOO_LONG": self = .cvTooLong
            case .failed(let code) where code == "AI_DISABLED": self = .aiDisabled
            case .timedOut: self = .timedOut
            default: self = .generic
            }
        case let error as WebAPIError:
            switch error {
            case .planLimit: self = .planLimit
            case .rateLimited: self = .rateLimited
            case .unauthorized: self = .sessionExpired
            case .network: self = .offline
            // Vercel refuses bodies over 4.5 MB with 413 before the route runs.
            case .server(let status, _) where status == 413: self = .requestTooLarge
            default: self = .generic
            }
        default: self = .generic
        }
    }

    init(_ error: CVDocumentError) {
        switch error {
        case .unsupportedType: self = .fileType
        case .tooLarge: self = .fileTooLarge
        case .unreadable: self = .unreadable
        case .scannedWithoutImage: self = .scanned
        }
    }

    /// Problems the user fixes on the form; the rest get the error screen.
    var showsOnForm: Bool { self != .generic && self != .timedOut }
}

extension WebAPIError {
    /// Worth sending again: the gateway or the network failed, not the request.
    var isRetryable: Bool {
        switch self {
        case .unavailable, .network: true
        case .server(let status, _): status == 504
        default: false
        }
    }
}

/// A started roast job, saved until it settles.
struct PendingRoast: Codable, Equatable {
    let jobId: AIJobID
    /// Who started it; nil in jobs saved before accounts were told apart (never resumed).
    let userId: String?
    /// Seconds since 1970, when `/api/roast-cv` answered.
    let startedAt: TimeInterval
    /// File name of the original CV in the app's support folder, to attach after the analysis.
    let sourceFile: String?
    let sourceContentType: String?
}

/// Keeps the running job in `UserDefaults` and its original file on disk.
struct PendingRoastStore {
    let defaults: UserDefaults
    let folder: URL
    static let key = "cvRoast.pendingJob"

    static let standard = PendingRoastStore(
        defaults: .standard,
        folder: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("CVRoast", isDirectory: true)
    )

    func load() -> PendingRoast? {
        defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(PendingRoast.self, from: $0) }
    }

    /// The job `userId` saved. Another account's job (and its file) is deleted instead.
    func load(for userId: String?) -> PendingRoast? {
        guard let pending = load() else { return nil }
        guard let userId, pending.userId == userId else {
            clear()
            return nil
        }
        return pending
    }

    func save(_ pending: PendingRoast) {
        defaults.set(try? JSONEncoder().encode(pending), forKey: Self.key)
    }

    func clear() {
        defaults.removeObject(forKey: Self.key)
        try? FileManager.default.removeItem(at: folder)
    }

    /// Writes the original file and returns its name.
    func saveSource(_ data: Data, kind: PickedCV.Kind) -> String? {
        let name = "pending." + (kind == .docx ? "docx" : "pdf")
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: folder.appendingPathComponent(name), options: [.atomic, .completeFileProtection])
            return name
        } catch {
            return nil
        }
    }

    func source(at name: String) -> Data? {
        try? Data(contentsOf: folder.appendingPathComponent(name))
    }
}
