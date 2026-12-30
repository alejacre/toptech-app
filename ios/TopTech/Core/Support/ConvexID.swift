import ConvexMobile
import Foundation

/// A Convex document id (`v.id('<table>')`), typed by table so a job id cannot
/// be passed where an application id is expected. Encodes as the plain string.
struct ConvexID<Table>: Hashable, Codable, Sendable, CustomStringConvertible, ExpressibleByStringLiteral {
    let rawValue: String

    init(_ rawValue: String) { self.rawValue = rawValue }
    init(stringLiteral value: String) { rawValue = value }

    init(from decoder: Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(String.self)
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    var description: String { rawValue }
}

extension ConvexID: ConvexEncodable {
    func convexEncode() throws -> String { try rawValue.convexEncode() }
}

/// Phantom table types for `ConvexID`.
enum Table {
    enum Users {}
    enum Storage {}
    enum JobApplications {}
    enum CVRoasts {}
    enum AIJobs {}
    enum VoiceInterviewSessions {}
    enum MockInterviews {}
    enum ResumeDocuments {}
    enum MilestoneTemplates {}
    enum UserMilestones {}
    enum Organizations {}
    enum Cohorts {}
    enum NetworkingContacts {}
}

typealias UserID = ConvexID<Table.Users>
typealias StorageID = ConvexID<Table.Storage>
typealias JobApplicationID = ConvexID<Table.JobApplications>
typealias CVRoastID = ConvexID<Table.CVRoasts>
typealias AIJobID = ConvexID<Table.AIJobs>
typealias VoiceSessionID = ConvexID<Table.VoiceInterviewSessions>

/// Convex stores times as `Date.now()` milliseconds in a `v.number()`.
extension Double {
    var convexDate: Date { Date(timeIntervalSince1970: self / 1000) }
}

extension Date {
    var convexMillis: Double { (timeIntervalSince1970 * 1000).rounded() }
}
