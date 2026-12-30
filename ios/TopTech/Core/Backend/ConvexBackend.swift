import Combine
import ConvexMobile
import Foundation

/// Convex function paths ("module:function"), one place to grep when the server changes.
enum ConvexFunction {
    static let currentUser = "users:currentUser"
    static let updateProfile = "users:updateProfile"
    static let generateProfileImageUploadUrl = "users:generateProfileImageUploadUrl"
    static let updateProfileImage = "users:updateProfileImage"
    static let getProfileImageUrl = "users:getProfileImageUrl"
    static let settingsGetAll = "settings:getAll"
    static let settingsSet = "settings:set"
    static let getMyEntitlements = "billing:getMyEntitlements"
    static let getMyActivity = "dashboard:getMyActivity"
    static let getMyProgress = "milestones:getMyProgress"
    static let getNextAction = "jobSearch:getNextAction"
    static let dismissNextAction = "jobSearch:dismissNextAction"
    static let getOnboardingStatus = "onboarding:getOnboardingStatus"
    static let getMyJobs = "jobApplications:getMyJobs"
    static let createJob = "jobApplications:create"
    static let updateJob = "jobApplications:update"
    static let updateJobStatus = "jobApplications:updateStatus"
    static let removeJob = "jobApplications:remove"
    static let cvGenerateUploadUrl = "cvRoasts:generateUploadUrl"
    static let cvGetMyRecent = "cvRoasts:getMyRecent"
    static let cvGetById = "cvRoasts:getById"
    static let cvAttachSourceFile = "cvRoasts:attachSourceFile"
    static let aiJobGetStatus = "aiJobs:getStatus"
    static let voiceGetMyQuota = "voiceInterviews:getMyQuota"
    static let voiceGetSession = "voiceInterviews:getSession"
    static let voiceGetMyPendingAnalysis = "voiceInterviews:getMyPendingAnalysis"
    static let voiceHeartbeat = "voiceInterviews:heartbeat"
    static let voiceEnd = "voiceInterviews:end"
    static let voiceGetInterviewContext = "voiceInterviews:getInterviewContext"
    static let mockInterviewsGetMyRecent = "mockInterviews:getMyRecent"
    static let mockInterviewsGetById = "mockInterviews:getById"
    static let authSignIn = "auth:signIn"
    static let authSignOut = "auth:signOut"
}

/// Live `Backend` over ConvexMobile. Authentication comes from `AuthSession`
/// through `ConvexAuthBridge`; every query re-runs when the session changes.
final class ConvexBackend: Backend {
    private let client: ConvexClientWithAuth<AuthTokens>
    private let uploader: StorageUploader
    private(set) var isAuthenticated = false

    init(config: AppConfig, auth: ConvexAuthClient, urlSession: URLSession = .shared) {
        client = ConvexClientWithAuth(deploymentUrl: config.convexURL.absoluteString, authProvider: ConvexAuthBridge(auth: auth))
        uploader = StorageUploader(session: urlSession)
    }

    /// Returns once ConvexMobile sends queries with the new identity (or none).
    func authenticationChanged(signedIn: Bool) async {
        if signedIn {
            switch await client.login() {
            case .success:
                isAuthenticated = true
            case .failure(let error):
                isAuthenticated = false
                print("[ConvexBackend] login failed: \(error)")
            }
        } else {
            isAuthenticated = false
            await client.logout()
        }
    }

    // MARK: users

    func currentUser() -> AsyncThrowingStream<CurrentUser?, Error> {
        subscribe(ConvexFunction.currentUser)
    }

    func updateProfile(_ update: ProfileUpdate) async throws {
        var args = ConvexArgs()
        args["name"] = update.name
        args["phone"] = update.phone
        args["currentSalary"] = update.currentSalary
        let _: SuccessResult = try await mutation(ConvexFunction.updateProfile, args)
    }

    func profileImageURL() -> AsyncThrowingStream<URL?, Error> {
        let strings: AsyncThrowingStream<String?, Error> = subscribe(ConvexFunction.getProfileImageUrl)
        return strings.mapValues { $0.flatMap(URL.init(string:)) }
    }

    func uploadProfileImage(_ data: Data, contentType: String) async throws {
        let uploadURL: String = try await mutation(ConvexFunction.generateProfileImageUploadUrl)
        let storageId = try await uploader.upload(data, contentType: contentType, to: uploadURL)
        var args = ConvexArgs()
        args["storageId"] = storageId
        let _: SuccessResult = try await mutation(ConvexFunction.updateProfileImage, args)
    }

    // MARK: settings

    func settings() -> AsyncThrowingStream<[String: JSONValue], Error> {
        subscribe(ConvexFunction.settingsGetAll)
    }

    func setSetting(key: String, value: JSONValue) async throws {
        var args = ConvexArgs()
        args["key"] = key
        args["value"] = value
        try await voidMutation(ConvexFunction.settingsSet, args)
    }

    // MARK: billing / dashboard / milestones

    func entitlements() -> AsyncThrowingStream<Entitlements, Error> {
        subscribe(ConvexFunction.getMyEntitlements)
    }

    func activity() -> AsyncThrowingStream<Activity, Error> {
        subscribe(ConvexFunction.getMyActivity)
    }

    func milestoneProgress() -> AsyncThrowingStream<MilestoneProgress, Error> {
        subscribe(ConvexFunction.getMyProgress)
    }

    // MARK: jobSearch / onboarding

    func nextAction() -> AsyncThrowingStream<NextAction?, Error> {
        subscribe(ConvexFunction.getNextAction)
    }

    func dismissNextAction(key: String) async throws {
        var args = ConvexArgs()
        args["key"] = key
        try await voidMutation(ConvexFunction.dismissNextAction, args)
    }

    func onboardingStatus() -> AsyncThrowingStream<OnboardingStatus?, Error> {
        subscribe(ConvexFunction.getOnboardingStatus)
    }

    // MARK: jobApplications

    func jobApplications() -> AsyncThrowingStream<[JobApplication], Error> {
        subscribe(ConvexFunction.getMyJobs)
    }

    func createJobApplication(_ application: NewJobApplication) async throws -> JobApplicationID {
        try await mutation(ConvexFunction.createJob, application.convexArgs)
    }

    func updateJobApplication(_ id: JobApplicationID, _ patch: JobApplicationPatch) async throws {
        try await voidMutation(ConvexFunction.updateJob, patch.convexArgs(id: id))
    }

    func updateJobApplicationStatus(_ id: JobApplicationID, status: JobStatus, appliedAt: Date?, offerOutcome: String?) async throws {
        var args = ConvexArgs()
        args["id"] = id
        args["status"] = status
        args["appliedAt"] = appliedAt?.convexMillis
        args["offerOutcome"] = offerOutcome
        try await voidMutation(ConvexFunction.updateJobStatus, args)
    }

    func removeJobApplication(_ id: JobApplicationID) async throws {
        var args = ConvexArgs()
        args["id"] = id
        try await voidMutation(ConvexFunction.removeJob, args)
    }

    // MARK: cvRoasts

    func recentCVRoasts() -> AsyncThrowingStream<[CVRoastSummary], Error> {
        subscribe(ConvexFunction.cvGetMyRecent)
    }

    func cvRoast(_ id: CVRoastID) -> AsyncThrowingStream<CVRoast?, Error> {
        var args = ConvexArgs()
        args["id"] = id
        return subscribe(ConvexFunction.cvGetById, args)
    }

    func uploadCVFile(_ data: Data, contentType: String) async throws -> StorageID {
        let uploadURL: String = try await mutation(ConvexFunction.cvGenerateUploadUrl)
        return try await uploader.upload(data, contentType: contentType, to: uploadURL)
    }

    func attachCVSourceFile(roast: CVRoastID, file: StorageID) async throws {
        var args = ConvexArgs()
        args["id"] = roast
        args["cvFileId"] = file
        try await voidMutation(ConvexFunction.cvAttachSourceFile, args)
    }

    // MARK: aiJobs

    func aiJobStatus(_ id: AIJobID) -> AsyncThrowingStream<AIJobStatus?, Error> {
        var args = ConvexArgs()
        args["jobId"] = id
        return subscribe(ConvexFunction.aiJobGetStatus, args)
    }

    // MARK: voiceInterviews

    func voiceQuota() -> AsyncThrowingStream<VoiceQuota?, Error> {
        subscribe(ConvexFunction.voiceGetMyQuota)
    }

    func voiceSession(_ id: VoiceSessionID) -> AsyncThrowingStream<VoiceSession?, Error> {
        var args = ConvexArgs()
        args["sessionId"] = id
        return subscribe(ConvexFunction.voiceGetSession, args)
    }

    func pendingVoiceAnalysis() -> AsyncThrowingStream<PendingVoiceAnalysis?, Error> {
        subscribe(ConvexFunction.voiceGetMyPendingAnalysis)
    }

    func voiceHeartbeat(_ id: VoiceSessionID) async throws -> Bool {
        var args = ConvexArgs()
        args["sessionId"] = id
        let result: VoiceHeartbeat = try await mutation(ConvexFunction.voiceHeartbeat, args)
        return result.live
    }

    func endVoiceInterview(
        _ id: VoiceSessionID,
        reason: VoiceEndReason,
        transcript: [TranscriptTurn],
        textFallbackUsed: Bool,
        usage: VoiceUsage?
    ) async throws -> Double {
        var args = ConvexArgs()
        args["sessionId"] = id
        args["reason"] = reason
        args["transcript"] = transcript.map { $0 as ConvexEncodable? }
        args["textFallbackUsed"] = textFallbackUsed ? true : nil
        args["usage"] = usage
        let result: VoiceEndResult = try await mutation(ConvexFunction.voiceEnd, args)
        return result.usedSeconds
    }

    func interviewContext(jobApplication: JobApplicationID?) -> AsyncThrowingStream<InterviewContext?, Error> {
        var args = ConvexArgs()
        args["jobApplicationId"] = jobApplication
        return subscribe(ConvexFunction.voiceGetInterviewContext, args)
    }

    // MARK: mockInterviews

    func recentMockInterviews() -> AsyncThrowingStream<[MockInterviewSummary], Error> {
        subscribe(ConvexFunction.mockInterviewsGetMyRecent)
    }

    func mockInterview(_ id: MockInterviewID) -> AsyncThrowingStream<MockInterviewRecord?, Error> {
        var args = ConvexArgs()
        args["id"] = id
        return subscribe(ConvexFunction.mockInterviewsGetById, args)
    }

    // MARK: Plumbing

    private func subscribe<T: Decodable>(_ name: String, _ args: ConvexArgs = ConvexArgs()) -> AsyncThrowingStream<T, Error> {
        let publisher = client.subscribe(to: name, with: args.values, yielding: T.self)
        return AsyncThrowingStream { continuation in
            let cancellable = publisher.sink(
                receiveCompletion: { completion in
                    if case .failure(let error) = completion {
                        continuation.finish(throwing: BackendError(error))
                    } else {
                        continuation.finish()
                    }
                },
                receiveValue: { continuation.yield($0) }
            )
            continuation.onTermination = { _ in cancellable.cancel() }
        }
    }

    private func mutation<T: Decodable>(_ name: String, _ args: ConvexArgs = ConvexArgs()) async throws -> T {
        do {
            return try await client.mutation(name, with: args.values)
        } catch {
            throw BackendError(error)
        }
    }

    private func voidMutation(_ name: String, _ args: ConvexArgs) async throws {
        do {
            try await client.mutation(name, with: args.values)
        } catch {
            throw BackendError(error)
        }
    }
}

extension BackendError {
    /// Maps ConvexMobile's `ClientError` (and anything else) to `BackendError`.
    init(_ error: Error) {
        if let error = error as? BackendError {
            self = error
            return
        }
        guard let clientError = error as? ClientError else {
            self = (error as? URLError).map { .network(message: $0.localizedDescription) }
                ?? .internalError(message: String(describing: error))
            return
        }
        switch clientError {
        case .ConvexError(let data):
            let payload = (try? JSONDecoder().decode(JSONValue.self, from: Data(data.utf8))) ?? .string(data)
            // `requireAuthenticatedUser` throws `ConvexError('Not authenticated')` (convex/lib/authHelpers.ts).
            if payload.stringValue?.caseInsensitiveCompare("Not authenticated") == .orderedSame {
                self = .notAuthenticated
                return
            }
            self = .convex(data: payload, message: payload.stringValue ?? data)
        case .ServerError(let message):
            self = message.localizedCaseInsensitiveContains("not authenticated") ? .notAuthenticated : .server(message: message)
        case .InternalError(let message):
            self = .internalError(message: message)
        }
    }
}

extension JSONValue: ConvexEncodable {
    func convexEncode() throws -> String {
        String(decoding: try JSONEncoder().encode(self), as: UTF8.self)
    }
}

/// POSTs a file to a Convex Storage upload URL and returns the new storage id.
struct StorageUploader {
    let session: URLSession

    func upload(_ data: Data, contentType: String, to uploadURL: String) async throws -> StorageID {
        guard let url = URL(string: uploadURL) else { throw BackendError.internalError(message: "Bad upload URL") }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        let (body, response) = try await session.upload(for: request, from: data)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw BackendError.server(message: "Upload failed")
        }
        return try JSONDecoder().decode(StorageUploadResult.self, from: body).storageId
    }
}

extension AsyncThrowingStream where Failure == Error {
    /// Transforms every element of the stream.
    func mapValues<T>(_ transform: @escaping (Element) -> T) -> AsyncThrowingStream<T, Error> {
        AsyncThrowingStream<T, Error> { continuation in
            let task = Task {
                do {
                    for try await element in self { continuation.yield(transform(element)) }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
