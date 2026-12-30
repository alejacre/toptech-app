import ConvexMobile
import Foundation

/// Application status (convex/jobApplications.ts `statusValidator`). `wishlist` was
/// merged into `saved` and `interview` is the legacy spelling of `interviewing`;
/// the server still accepts and may still return both.
enum JobStatus: String, CaseIterable, Codable, Sendable, ConvexEncodable {
    case wishlist, saved, preparing, applied, interview, interviewing, offer, rejected, closed

    /// The statuses the tracker shows, in pipeline order (web `tools.jobTracker.tabs`).
    static let pipeline: [JobStatus] = [.saved, .preparing, .applied, .interviewing, .offer, .rejected, .closed]

    /// Folds the legacy values into the ones the UI shows.
    var normalized: JobStatus {
        switch self {
        case .wishlist: .saved
        case .interview: .interviewing
        default: self
        }
    }

    /// Next step of the happy path; terminal statuses stay.
    var next: JobStatus {
        switch normalized {
        case .saved: .preparing
        case .preparing: .applied
        case .applied: .interviewing
        case .interviewing: .offer
        default: normalized
        }
    }

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        // An unknown future status shows as saved rather than failing the whole list.
        self = JobStatus(rawValue: raw) ?? .saved
    }
}

/// A `jobApplications` document as `getMyJobs` / `getById` return it (convex/schema.ts).
struct JobApplication: Decodable, Equatable, Sendable, Identifiable {
    struct StatusChange: Decodable, Equatable, Sendable {
        let status: String
        let at: Double
    }

    struct Contact: Codable, Equatable, Sendable, ConvexEncodable {
        var name: String?
        var role: String?
        var linkedinUrl: String?
    }

    let _id: JobApplicationID
    let _creationTime: Double
    let userId: UserID
    let company: String
    let role: String
    let jobDescription: String?
    let url: String?
    let salaryMin: Double?
    let salaryMax: Double?
    let location: String?
    let workMode: String?
    let status: JobStatus
    let notes: String?
    let appliedAt: Double?
    let interviewAt: Double?
    let interviewDates: [Double]?
    let statusHistory: [StatusChange]?
    /// `pending`, `accepted`, `declined`.
    let offerOutcome: String?
    let referral: Bool?
    let channel: String?
    let referredBy: String?
    let referredByContactId: String?
    let contact: Contact?
    let lastInteractionAt: Double?
    let nextAction: String?
    let nextActionDueAt: Double?
    let closeReason: String?
    /// `me` or `company`.
    let closedBy: String?
    let followUpRemindedAt: Double?
    let followedUpAt: Double?
    let interviewRemindedFor: Double?
    let nextActionRemindedFor: Double?
    let thankYouRemindedFor: Double?
    let createdAt: Double
    let updatedAt: Double

    var id: JobApplicationID { _id }
    /// "Senior Engineer en Lumen Health".
    var roleAtCompany: String { Self.roleAtCompany(role: role, company: company) }

    static func roleAtCompany(role: String, company: String) -> String {
        String(localized: "app.applications.roleAtCompany \(role) \(company)")
    }
}

/// Args of `jobApplications.create`. Only `company`, `role` and `status` are required.
struct NewJobApplication: Equatable, Sendable {
    var company: String
    var role: String
    var status: JobStatus = .saved
    var jobDescription: String?
    var url: String?
    var salaryMin: Double?
    var salaryMax: Double?
    var location: String?
    var workMode: String?
    var notes: String?
    var appliedAt: Date?
    var interviewAt: Date?
    var referral: Bool?
    var channel: String?
    var referredBy: String?
    var contact: JobApplication.Contact?
    var nextAction: String?
    var nextActionDueAt: Date?

    var convexArgs: ConvexArgs {
        var args = ConvexArgs()
        args["company"] = company
        args["role"] = role
        args["status"] = status
        args["jobDescription"] = jobDescription
        args["url"] = url
        args["salaryMin"] = salaryMin
        args["salaryMax"] = salaryMax
        args["location"] = location
        args["workMode"] = workMode
        args["notes"] = notes
        args["appliedAt"] = appliedAt?.convexMillis
        args["interviewAt"] = interviewAt?.convexMillis
        args["referral"] = referral
        args["channel"] = channel
        args["referredBy"] = referredBy
        args["contact"] = contact
        args["nextAction"] = nextAction
        args["nextActionDueAt"] = nextActionDueAt?.convexMillis
        return args
    }
}

/// Args of `jobApplications.update`: nil leaves a field as is, `clear` removes optional fields.
struct JobApplicationPatch: Equatable, Sendable {
    var company: String?
    var role: String?
    var status: JobStatus?
    var jobDescription: String?
    var url: String?
    var salaryMin: Double?
    var salaryMax: Double?
    var location: String?
    var workMode: String?
    var notes: String?
    var appliedAt: Date?
    var referral: Bool?
    var offerOutcome: String?
    var nextAction: String?
    var nextActionDueAt: Date?
    var interviewDates: [Date]?
    /// Field names from `CLEARABLE_JOB_APPLICATION_FIELDS` (convex/lib/jobApplicationValidation.ts).
    var clear: [String]?

    func convexArgs(id: JobApplicationID) -> ConvexArgs {
        var args = ConvexArgs()
        args["id"] = id
        args["company"] = company
        args["role"] = role
        args["status"] = status
        args["jobDescription"] = jobDescription
        args["url"] = url
        args["salaryMin"] = salaryMin
        args["salaryMax"] = salaryMax
        args["location"] = location
        args["workMode"] = workMode
        args["notes"] = notes
        args["appliedAt"] = appliedAt?.convexMillis
        args["referral"] = referral
        args["offerOutcome"] = offerOutcome
        args["nextAction"] = nextAction
        args["nextActionDueAt"] = nextActionDueAt?.convexMillis
        args["interviewDates"] = interviewDates.map { dates in dates.map { $0.convexMillis as ConvexEncodable? } }
        args["clear"] = clear.map { fields in fields.map { $0 as ConvexEncodable? } }
        return args
    }
}
