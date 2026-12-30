import Foundation

/// The choices of the CV Roast form (web `CvRoastWizard` + the `?jobId` application).
struct CVRoastOptions: Equatable {
    var brutality: CVRoastRequest.Brutality = .brutal
    var targetRole = ""
    /// The application the roast is for: it supplies company, job description and the link.
    var application: JobApplication?

    /// `cvRoastSchema` limits.
    static let targetRoleLimit = 200
    static let jobDescriptionLimit = 10_000
}

extension CVRoastRequest {
    /// Placeholder text the web sends for a CV read from its image.
    static let scannedPlaceholder = "[SCANNED_PDF]"
    static let contentLimit = 50_000

    /// The body the web page posts (`cv-roast-page-client.tsx` `handleSubmit`).
    init(prepared: PreparedCV, options: CVRoastOptions, locale: String = AppLanguage.current.rawValue) {
        let scanned = prepared.isScanned
        let role = String(options.targetRole.trimmingCharacters(in: .whitespacesAndNewlines).prefix(CVRoastOptions.targetRoleLimit))
        let company = options.application?.company.trimmingCharacters(in: .whitespacesAndNewlines)
        let description = options.application?.jobDescription?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.init(
            cvContent: scanned ? Self.scannedPlaceholder : String(prepared.text.prefix(Self.contentLimit)),
            brutalityLevel: options.brutality,
            targetRole: role.isEmpty ? nil : role,
            company: company?.isEmpty == false ? String(company!.prefix(CVRoastOptions.targetRoleLimit)) : nil,
            jobDescription: description?.isEmpty == false ? String(description!.prefix(CVRoastOptions.jobDescriptionLimit)) : nil,
            cvImage: prepared.image,
            isScannedPdf: scanned,
            locale: locale,
            jobApplicationId: options.application?._id
        )
    }
}

/// Why following an AI job stopped without a result.
enum AIJobWaitError: Error, Equatable {
    /// The job failed on the server; `code` is its `error` (`AI_JOB_ERRORS`: `CV_TOO_LONG`, `AI_DISABLED`…).
    case failed(code: String?)
    /// Still running after `timeout` (web `CLIENT_JOB_TIMEOUT_MS`, 10 min).
    case timedOut
    /// `getStatus` kept answering null to the signed-in user: the job is gone or not theirs.
    case notFound
}

/// Polls `aiJobs.getStatus` with backoff until the job settles.
///
/// Network or server errors in between are retried (the phone may be offline for a
/// moment, or just back from the background); only the deadline ends the wait.
@MainActor
struct AIJobPoller {
    /// Delay before poll `n` (0-based): `first × factor^n`, capped at `maximum`.
    struct Backoff: Equatable {
        var first: TimeInterval = 1.5
        var factor: Double = 1.5
        var maximum: TimeInterval = 10

        func delay(after attempt: Int) -> TimeInterval {
            min(maximum, first * pow(factor, Double(attempt)))
        }
    }

    var backoff = Backoff()
    /// Measured from when the job started, so a resumed wait keeps the same deadline.
    var timeout: TimeInterval = 10 * 60
    /// Consecutive null answers, once the connection is authenticated, before giving up.
    var maxMissing = 3
    var fetch: () async throws -> AIJobStatus?
    /// `Backend.isAuthenticated`: before the connection carries the user, `getStatus`
    /// answers null for every job, which says nothing about this one.
    var isAuthenticated: () -> Bool = { true }
    var sleep: (TimeInterval) async throws -> Void = { try await Task.sleep(nanoseconds: UInt64($0 * 1_000_000_000)) }
    var now: () -> Date = Date.init

    /// One read of `aiJobs.getStatus` through the backend's live query.
    static func reading(_ jobId: AIJobID, from backend: Backend) -> () async throws -> AIJobStatus? {
        { @MainActor in
            for try await status in backend.aiJobStatus(jobId) {
                return status
            }
            throw CancellationError()
        }
    }

    /// The completed job, or `AIJobWaitError`. `onUpdate` gets every pending / processing state.
    func wait(startedAt: Date, onUpdate: (AIJobStatus.State) -> Void = { _ in }) async throws -> AIJobStatus {
        var attempt = 0
        var missing = 0
        while true {
            try Task.checkCancellation()
            do {
                if let status = try await fetch() {
                    missing = 0
                    switch status.status {
                    case .completed: return status
                    case .failed: throw AIJobWaitError.failed(code: status.error)
                    case .pending, .processing: onUpdate(status.status)
                    }
                } else if isAuthenticated() {
                    missing += 1
                    if missing >= maxMissing { throw AIJobWaitError.notFound }
                }
            } catch let error as AIJobWaitError {
                throw error
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                // Transient: retry on the next tick.
            }
            if now().timeIntervalSince(startedAt) >= timeout { throw AIJobWaitError.timedOut }
            try await sleep(backoff.delay(after: attempt))
            attempt += 1
        }
    }
}
