import ConvexMobile
import Foundation

/// Everything the app reads from and writes to Convex.
///
/// - `ConvexBackend` is the live implementation (ConvexMobile, authenticated with
///   the Convex Auth JWT from `AuthSession`).
/// - `MockBackend` is in memory with sample data; previews, unit tests and the
///   `-UITestMockBackend` launch argument use it.
///
/// Queries are live: each call returns a stream that yields the current value and
/// then every change, until the consuming task is cancelled (see `LiveQuery`).
/// Function names and arg shapes mirror app/convex/*.ts; keep them in sync.
@MainActor
protocol Backend: AnyObject {
    // MARK: Session
    /// Called by `AuthSession` whenever the user signs in or out; returns once the
    /// connection uses the new identity.
    func authenticationChanged(signedIn: Bool) async
    /// True once the connection runs queries as the signed-in user. Before that a
    /// query sees no user (`aiJobs.getStatus` answers null for any job).
    var isAuthenticated: Bool { get }

    // MARK: users
    func currentUser() -> AsyncThrowingStream<CurrentUser?, Error>
    func updateProfile(_ update: ProfileUpdate) async throws
    func profileImageURL() -> AsyncThrowingStream<URL?, Error>
    /// Uploads `data` (a JPEG/PNG of at most 5 MB) and makes it the profile image.
    func uploadProfileImage(_ data: Data, contentType: String) async throws

    // MARK: settings (admin only on the server)
    func settings() -> AsyncThrowingStream<[String: JSONValue], Error>
    func setSetting(key: String, value: JSONValue) async throws

    // MARK: billing
    func entitlements() -> AsyncThrowingStream<Entitlements, Error>

    // MARK: dashboard / milestones
    func activity() -> AsyncThrowingStream<Activity, Error>
    func milestoneProgress() -> AsyncThrowingStream<MilestoneProgress, Error>

    // MARK: jobSearch / onboarding
    func nextAction() -> AsyncThrowingStream<NextAction?, Error>
    /// "Ya lo hice": hides the action shown now (`key`); the next one takes its place.
    func dismissNextAction(key: String) async throws
    func onboardingStatus() -> AsyncThrowingStream<OnboardingStatus?, Error>

    // MARK: jobApplications
    func jobApplications() -> AsyncThrowingStream<[JobApplication], Error>
    @discardableResult
    func createJobApplication(_ application: NewJobApplication) async throws -> JobApplicationID
    func updateJobApplication(_ id: JobApplicationID, _ patch: JobApplicationPatch) async throws
    func updateJobApplicationStatus(_ id: JobApplicationID, status: JobStatus, appliedAt: Date?, offerOutcome: String?) async throws
    func removeJobApplication(_ id: JobApplicationID) async throws

    // MARK: cvRoasts
    func recentCVRoasts() -> AsyncThrowingStream<[CVRoastSummary], Error>
    func cvRoast(_ id: CVRoastID) -> AsyncThrowingStream<CVRoast?, Error>
    /// Uploads the original CV (PDF or DOCX) to Convex Storage and returns its id
    /// (`cvRoasts.generateUploadUrl` + POST).
    func uploadCVFile(_ data: Data, contentType: String) async throws -> StorageID
    func attachCVSourceFile(roast: CVRoastID, file: StorageID) async throws

    // MARK: aiJobs
    func aiJobStatus(_ id: AIJobID) -> AsyncThrowingStream<AIJobStatus?, Error>

    // MARK: voiceInterviews
    func voiceQuota() -> AsyncThrowingStream<VoiceQuota?, Error>
    func voiceSession(_ id: VoiceSessionID) -> AsyncThrowingStream<VoiceSession?, Error>
    func pendingVoiceAnalysis() -> AsyncThrowingStream<PendingVoiceAnalysis?, Error>
    /// Every 20 s during a live call; false once the server ended it.
    func voiceHeartbeat(_ id: VoiceSessionID) async throws -> Bool
    /// Ends the call, saves the transcript and returns the seconds billed.
    func endVoiceInterview(
        _ id: VoiceSessionID,
        reason: VoiceEndReason,
        transcript: [TranscriptTurn],
        textFallbackUsed: Bool,
        usage: VoiceUsage?
    ) async throws -> Double
    /// `voiceInterviews.getInterviewContext`: candidaturas and CVs the interviewer can read.
    func interviewContext(jobApplication: JobApplicationID?) -> AsyncThrowingStream<InterviewContext?, Error>

    // MARK: mockInterviews
    func recentMockInterviews() -> AsyncThrowingStream<[MockInterviewSummary], Error>
    func mockInterview(_ id: MockInterviewID) -> AsyncThrowingStream<MockInterviewRecord?, Error>
}

/// A failed Convex call, with the `ConvexError` data the server attached.
enum BackendError: Error, Equatable, LocalizedError {
    /// A `ConvexError` thrown by a function: `data` is its payload
    /// (a string like `"Upload limit reached"` or an object like `{"code":"NO_MINUTES"}`).
    case convex(data: JSONValue, message: String)
    /// Any other server error (redacted to "Server Error" in production).
    case server(message: String)
    case notAuthenticated
    case network(message: String)
    case internalError(message: String)

    /// The machine code of a `ConvexError`: the string payload or its `code` field.
    var code: String? {
        guard case .convex(let data, _) = self else { return nil }
        return data.stringValue ?? data["code"]?.stringValue
    }

    var errorDescription: String? {
        switch self {
        case .convex(_, let message), .server(let message), .network(let message), .internalError(let message): message
        case .notAuthenticated: "Not authenticated"
        }
    }
}

/// Builds Convex args, dropping nil values: Convex rejects `null` for `v.optional()`.
///
/// Numbers must be `Double`. ConvexMobile encodes `Int` as a Convex int64
/// (`{"$integer": ...}`), which every `v.number()` validator rejects.
struct ConvexArgs {
    private(set) var values: [String: ConvexEncodable?] = [:]

    init() {}

    subscript(key: String) -> ConvexEncodable? {
        get { values[key] ?? nil }
        set {
            if let newValue {
                values[key] = newValue
            } else {
                values.removeValue(forKey: key)
            }
        }
    }

    var keys: [String] { values.keys.sorted() }
}
