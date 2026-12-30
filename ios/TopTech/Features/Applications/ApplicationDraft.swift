import Foundation
import SwiftUI

/// Work modes `jobApplications` accepts (convex/lib/jobApplicationValidation.ts
/// `ALLOWED_WORK_MODES`; `on-site` is the onboarding form's spelling of `onsite`).
enum WorkMode: String, CaseIterable, Identifiable {
    case remote, hybrid, onsite

    var id: String { rawValue }

    init?(serverValue: String?) {
        guard let serverValue else { return nil }
        self.init(rawValue: serverValue == "on-site" ? "onsite" : serverValue)
    }

    var labelKey: LocalizedStringKey {
        switch self {
        case .remote: "jobSearch.dailyOffers.workMode.remote"
        case .hybrid: "jobSearch.dailyOffers.workMode.hybrid"
        case .onsite: "jobSearch.dailyOffers.workMode.onsite"
        }
    }
}

/// The add / edit form's state, validated like the server and turned into the
/// `create` args or the smallest `update` patch.
struct ApplicationDraft: Equatable {
    /// `JOB_APPLICATION_TEXT_LIMITS`.
    enum Limit {
        static let company = 120
        static let role = 160
        static let location = 240
        static let url = 2_048
        static let notes = 10_000
    }

    /// The web's messages for each problem (`tools.jobTracker.createError.*`).
    enum Problem: Equatable {
        case invalidURL, invalidSalary, salaryRange

        var messageKey: String {
            switch self {
            case .invalidURL: "tools.jobTracker.createError.invalidUrl"
            case .invalidSalary: "tools.jobTracker.createError.invalidSalary"
            case .salaryRange: "tools.jobTracker.createError.salaryRange"
            }
        }
    }

    var company = ""
    var role = ""
    var status: JobStatus = .saved
    var url = ""
    var location = ""
    var workMode: WorkMode?
    var salaryMin = ""
    var salaryMax = ""
    var notes = ""
    var hasAppliedAt = false
    var appliedAt = Date()
    var interviewDates: [Date] = []

    init() {}

    init(job: JobApplication) {
        company = job.company
        role = job.role
        status = job.status.normalized
        url = job.url ?? ""
        location = job.location ?? ""
        workMode = WorkMode(serverValue: job.workMode)
        salaryMin = job.salaryMin.map(Self.format) ?? ""
        salaryMax = job.salaryMax.map(Self.format) ?? ""
        notes = job.notes ?? ""
        hasAppliedAt = job.appliedAt != nil
        appliedAt = job.appliedAt?.convexDate ?? Date()
        interviewDates = (job.interviewDates ?? job.interviewAt.map { [$0] } ?? []).sorted().map(\.convexDate)
    }

    // MARK: Validation

    var hasRequiredFields: Bool { !trimmed(company).isEmpty && !trimmed(role).isEmpty }

    /// The first problem the server would reject, or nil.
    var problem: Problem? {
        let link = trimmed(url)
        if !link.isEmpty && !Self.isWebURL(link) { return .invalidURL }
        let minimum = Self.amount(salaryMin), maximum = Self.amount(salaryMax)
        if (!trimmed(salaryMin).isEmpty && minimum == nil) || (!trimmed(salaryMax).isEmpty && maximum == nil) { return .invalidSalary }
        if let minimum, let maximum, minimum > maximum { return .salaryRange }
        return nil
    }

    var canSave: Bool { hasRequiredFields && problem == nil }

    /// Upcoming interview the reminder is for.
    func nextInterview(after now: Date = Date()) -> Date? { interviewDates.filter { $0 > now }.min() }

    // MARK: Server args

    var newApplication: NewJobApplication {
        var application = NewJobApplication(company: trimmed(company), role: trimmed(role), status: status)
        application.url = nonEmpty(url)
        application.location = nonEmpty(location)
        application.workMode = workMode?.rawValue
        application.salaryMin = Self.amount(salaryMin)
        application.salaryMax = Self.amount(salaryMax)
        application.notes = nonEmpty(notes)
        application.appliedAt = hasAppliedAt ? appliedAt : nil
        application.interviewAt = interviewDates.sorted().first
        return application
    }

    /// Only what changed; emptied optional fields go in `clear` (a field cannot be
    /// set and cleared in one call). Nil when nothing changed.
    func patch(from job: JobApplication) -> JobApplicationPatch? {
        var patch = JobApplicationPatch()
        var clear: [String] = []
        var changed = false

        func text(_ value: String, _ old: String?, _ field: String, set: (inout JobApplicationPatch, String) -> Void) {
            let new = nonEmpty(value)
            guard new != old else { return }
            changed = true
            if let new { set(&patch, new) } else { clear.append(field) }
        }
        func number(_ value: Double?, _ old: Double?, _ field: String, set: (inout JobApplicationPatch, Double) -> Void) {
            guard value != old else { return }
            changed = true
            if let value { set(&patch, value) } else { clear.append(field) }
        }

        if trimmed(company) != job.company { patch.company = trimmed(company); changed = true }
        if trimmed(role) != job.role { patch.role = trimmed(role); changed = true }
        if status != job.status.normalized { patch.status = status; changed = true }
        text(url, job.url, "url") { $0.url = $1 }
        text(location, job.location, "location") { $0.location = $1 }
        text(workMode?.rawValue ?? "", WorkMode(serverValue: job.workMode)?.rawValue, "workMode") { $0.workMode = $1 }
        text(notes, job.notes, "notes") { $0.notes = $1 }
        number(Self.amount(salaryMin), job.salaryMin, "salaryMin") { $0.salaryMin = $1 }
        number(Self.amount(salaryMax), job.salaryMax, "salaryMax") { $0.salaryMax = $1 }
        number(hasAppliedAt ? appliedAt.convexMillis : nil, job.appliedAt, "appliedAt") { $0.appliedAt = $1.convexDate }

        let oldDates = (job.interviewDates ?? job.interviewAt.map { [$0] } ?? []).sorted()
        let newDates = interviewDates.map(\.convexMillis).sorted()
        if newDates != oldDates {
            patch.interviewDates = newDates.map(\.convexDate)
            changed = true
        }
        patch.clear = clear.isEmpty ? nil : clear
        return changed ? patch : nil
    }

    /// What `update` must send after `create` (which took `created`) so the row
    /// matches this draft: the interview dates past the first, which `create` cannot
    /// take, and anything edited since a failed attempt. Nil when the row already matches.
    func followUpPatch(after created: ApplicationDraft) -> JobApplicationPatch? {
        var patch = JobApplicationPatch()
        var clear: [String] = []
        var changed = false

        func text(_ value: String, _ old: String, _ field: String, set: (inout JobApplicationPatch, String) -> Void) {
            let new = nonEmpty(value)
            guard new != nonEmpty(old) else { return }
            changed = true
            if let new { set(&patch, new) } else { clear.append(field) }
        }
        func number(_ value: Double?, _ old: Double?, _ field: String, set: (inout JobApplicationPatch, Double) -> Void) {
            guard value != old else { return }
            changed = true
            if let value { set(&patch, value) } else { clear.append(field) }
        }

        if trimmed(company) != trimmed(created.company) { patch.company = trimmed(company); changed = true }
        if trimmed(role) != trimmed(created.role) { patch.role = trimmed(role); changed = true }
        if status != created.status { patch.status = status; changed = true }
        text(url, created.url, "url") { $0.url = $1 }
        text(location, created.location, "location") { $0.location = $1 }
        text(workMode?.rawValue ?? "", created.workMode?.rawValue ?? "", "workMode") { $0.workMode = $1 }
        text(notes, created.notes, "notes") { $0.notes = $1 }
        number(Self.amount(salaryMin), Self.amount(created.salaryMin), "salaryMin") { $0.salaryMin = $1 }
        number(Self.amount(salaryMax), Self.amount(created.salaryMax), "salaryMax") { $0.salaryMax = $1 }
        number(hasAppliedAt ? appliedAt.convexMillis : nil, created.hasAppliedAt ? created.appliedAt.convexMillis : nil, "appliedAt") {
            $0.appliedAt = $1.convexDate
        }

        // `create` stores only the first interview (`interviewAt`).
        let stored = created.interviewDates.map(\.convexMillis).min().map { [$0] } ?? []
        let wanted = interviewDates.map(\.convexMillis).sorted()
        if wanted != stored {
            patch.interviewDates = wanted.map(\.convexDate)
            changed = true
        }
        patch.clear = clear.isEmpty ? nil : clear
        return changed ? patch : nil
    }

    // MARK: Helpers

    private func trimmed(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }
    private func nonEmpty(_ value: String) -> String? { trimmed(value).isEmpty ? nil : trimmed(value) }

    /// A whole amount in euros: digits, with optional thousands dots or spaces.
    static func amount(_ text: String) -> Double? {
        let digits = text.replacingOccurrences(of: ".", with: "").replacingOccurrences(of: " ", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !digits.isEmpty, digits.allSatisfy(\.isNumber), let value = Double(digits) else { return nil }
        return value
    }

    static func format(_ amount: Double) -> String { String(Int(amount)) }

    /// `normalizeUrl`: http or https with a host, no credentials.
    static func isWebURL(_ text: String) -> Bool {
        guard let components = URLComponents(string: text), let scheme = components.scheme?.lowercased(),
              ["http", "https"].contains(scheme), let host = components.host, !host.isEmpty else { return false }
        return components.user == nil && components.password == nil
    }

    /// The web's message for a server-side validation error
    /// (`{ code: "INVALID_JOB_APPLICATION", field, reason }`), else the generic one.
    static func messageKey(for error: Error) -> String {
        guard case .convex(let data, _)? = error as? BackendError,
              data["code"]?.stringValue == "INVALID_JOB_APPLICATION" else { return "tools.jobTracker.saveError" }
        let field = data["field"]?.stringValue, reason = data["reason"]?.stringValue
        if field == "url" && reason == "INVALID_URL" { return Problem.invalidURL.messageKey }
        if field == "salaryRange" { return Problem.salaryRange.messageKey }
        if field == "salaryMin" || field == "salaryMax" { return Problem.invalidSalary.messageKey }
        return "tools.jobTracker.tracking.error"
    }
}

/// Saves a new application: `create` once, then `update` for what `create` cannot
/// take. When the update fails, the created id is kept, so saving again only
/// retries the update instead of creating a duplicate.
@MainActor
final class NewApplicationSave {
    private var created: (id: JobApplicationID, draft: ApplicationDraft)?

    func save(_ draft: ApplicationDraft, backend: Backend) async throws -> JobApplicationID {
        let row: (id: JobApplicationID, draft: ApplicationDraft)
        if let created {
            row = created
        } else {
            row = (try await backend.createJobApplication(draft.newApplication), draft)
            created = row
        }
        if let patch = draft.followUpPatch(after: row.draft) {
            try await backend.updateJobApplication(row.id, patch)
            created = (row.id, draft)
        }
        return row.id
    }
}
