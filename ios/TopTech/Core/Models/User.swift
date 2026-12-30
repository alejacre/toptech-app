import Foundation

/// `users.currentUser` (convex/users.ts, `currentUserValidator`). Null when signed out.
struct CurrentUser: Decodable, Equatable, Sendable {
    let _id: UserID
    let _creationTime: Double
    let email: String?
    let name: String?
    let image: String?
    let phone: String?
    let currentSalary: Double?
    let profileImageId: StorageID?
    let isAdmin: Bool?
    let isTester: Bool?
    let testerActivatedAt: Double?
    let skippedOnboarding: Bool?
    let createdAt: Double?

    var id: UserID { _id }

    /// First name for greetings, falling back to the email's local part.
    var displayName: String {
        if let name, !name.trimmingCharacters(in: .whitespaces).isEmpty {
            return name.split(separator: " ").first.map(String.init) ?? name
        }
        return email?.split(separator: "@").first.map(String.init) ?? ""
    }

    var memberSince: Date { (createdAt ?? _creationTime).convexDate }
}

/// Args of `users.updateProfile`; nil fields are left unchanged.
struct ProfileUpdate: Equatable, Sendable {
    var name: String?
    var phone: String?
    var currentSalary: Double?
}

/// `users.updateProfile` / `users.updateProfileImage` return `{ success: true }`.
struct SuccessResult: Decodable, Equatable, Sendable {
    let success: Bool
}

/// The Convex Storage upload response (`POST <uploadUrl>`).
struct StorageUploadResult: Decodable, Equatable, Sendable {
    let storageId: StorageID
}
