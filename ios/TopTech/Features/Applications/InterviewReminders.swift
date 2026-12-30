import Foundation
import UserNotifications

/// Optional local reminder before an application's interviews, on this device
/// only. Permission is asked the first time the user turns one on.
@MainActor
enum InterviewReminders {
    private static let defaultsKey = "interviewReminders.enabledJobs"
    /// Like the web's practice reminder, 48 h before; 1 h before when that has passed.
    nonisolated static let leadTime: TimeInterval = 48 * 60 * 60
    nonisolated static let lateLeadTime: TimeInterval = 60 * 60

    static func isEnabled(_ id: JobApplicationID, defaults: UserDefaults = .standard) -> Bool {
        enabledIDs(defaults).contains(id.rawValue)
    }

    /// When to remind about an interview at `interview`, or nil when it is too close or past.
    nonisolated static func fireDate(for interview: Date, now: Date = Date()) -> Date? {
        let early = interview.addingTimeInterval(-leadTime)
        if early > now { return early }
        let late = interview.addingTimeInterval(-lateLeadTime)
        return late > now ? late : nil
    }

    /// Whether a reminder for these interviews would ever show.
    nonisolated static func canRemind(_ interviews: [Date], now: Date = Date()) -> Bool {
        interviews.contains { fireDate(for: $0, now: now) != nil }
    }

    /// Turns the reminder on (asking permission if needed) and schedules every
    /// upcoming interview. Returns false when notifications are not allowed.
    static func enable(for job: ReminderJob, center: UNUserNotificationCenter = .current()) async -> Bool {
        guard await requestPermission(center: center) else { return false }
        var ids = enabledIDs(.standard)
        ids.insert(job.id.rawValue)
        UserDefaults.standard.set(Array(ids), forKey: defaultsKey)
        await schedule(job, center: center)
        return true
    }

    /// Asks for notification permission the first time; true when reminders can show.
    static func requestPermission(center: UNUserNotificationCenter = .current()) async -> Bool {
        let settings = await center.notificationSettings()
        if settings.authorizationStatus == .notDetermined {
            return (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
        }
        return [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus)
    }

    static func disable(_ id: JobApplicationID, center: UNUserNotificationCenter = .current()) async {
        var ids = enabledIDs(.standard)
        ids.remove(id.rawValue)
        UserDefaults.standard.set(Array(ids), forKey: defaultsKey)
        await removePending(id, center: center)
    }

    /// Re-schedules after the dates change; does nothing when the reminder is off.
    static func refresh(_ job: ReminderJob, center: UNUserNotificationCenter = .current()) async {
        guard isEnabled(job.id) else { return }
        await schedule(job, center: center)
    }

    private static func schedule(_ job: ReminderJob, center: UNUserNotificationCenter) async {
        await removePending(job.id, center: center)
        for interview in job.interviews {
            guard let fire = fireDate(for: interview) else { continue }
            let content = UNMutableNotificationContent()
            content.title = JobApplication.roleAtCompany(role: job.role, company: job.company)
            content.body = String(localized: "app.applications.reminder.body")
            content.sound = .default
            let components = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: fire)
            let request = UNNotificationRequest(
                identifier: identifier(job.id, interview),
                content: content,
                trigger: UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
            )
            try? await center.add(request)
        }
    }

    /// Sign out: forgets every reminder and removes their scheduled and shown notifications.
    static func removeAll(defaults: UserDefaults = .standard, center: UNUserNotificationCenter = .current()) async {
        defaults.removeObject(forKey: defaultsKey)
        let pending = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(identifierPrefix) }
        center.removePendingNotificationRequests(withIdentifiers: pending)
        let shown = await center.deliveredNotifications().map(\.request.identifier).filter { $0.hasPrefix(identifierPrefix) }
        center.removeDeliveredNotifications(withIdentifiers: shown)
    }

    private static let identifierPrefix = "interview."

    private static func removePending(_ id: JobApplicationID, center: UNUserNotificationCenter) async {
        let prefix = "\(identifierPrefix)\(id.rawValue)."
        let pending = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(prefix) }
        center.removePendingNotificationRequests(withIdentifiers: pending)
    }

    static func identifier(_ id: JobApplicationID, _ interview: Date) -> String {
        "\(identifierPrefix)\(id.rawValue).\(Int(interview.convexMillis))"
    }

    private static func enabledIDs(_ defaults: UserDefaults) -> Set<String> {
        Set(defaults.stringArray(forKey: defaultsKey) ?? [])
    }
}

/// What a reminder needs to know about an application.
struct ReminderJob: Equatable {
    let id: JobApplicationID
    let company: String
    let role: String
    let interviews: [Date]
}
