import Foundation

/// Plan feature keys (src/lib/constants/plan-limits.ts `FeatureKey`).
enum FeatureKey: String, CaseIterable, Codable, Sendable {
    case cvRoast, salary, linkedin, mockInterview, coverLetter, resumeBuilder, jobFit, selfMapping
}

/// `billing.getMyEntitlements` (convex/billing.ts `resolveCurrentEntitlements` /
/// `createUnauthenticatedEntitlements`). Plan codes and statuses stay strings so a
/// new plan on the server never breaks decoding.
///
/// App Store rule: the app shows what the plan includes, never prices or a way to buy.
struct Entitlements: Decodable, Equatable, Sendable {
    let isAuthenticated: Bool
    let planCode: String
    let status: String
    let modelTier: String
    let canUsePremium: Bool
    let featureLimit: ConvexNumber
    let usageWindow: String
    let subscriptionStartAt: Double?
    let perFeatureLimits: [String: ConvexNumber]?
    let expiresAt: Double?
    let cancelAtPeriodEnd: Bool?
    let currentPeriodEnd: Double?
    /// Uses left per feature; `null` means unlimited. Mock Interview counts minutes.
    let remainingByFeature: [String: Double?]
    let blocked: Bool?
    let blockedReason: String?

    enum Remaining: Equatable, Sendable {
        case unlimited
        case count(Int)
    }

    func remaining(_ feature: FeatureKey) -> Remaining {
        guard let entry = remainingByFeature[feature.rawValue] else { return .count(0) }
        guard let value = entry else { return .unlimited }
        return .count(max(0, Int(value.rounded(.down))))
    }

    /// True when the plan has no uses of `feature` left (or never had any).
    func isLocked(_ feature: FeatureKey) -> Bool {
        if blocked == true { return true }
        return remaining(feature) == .count(0)
    }

    /// The plan family the UI names (no prices).
    var planFamily: PlanFamily { PlanFamily(planCode: planCode) }

    enum PlanFamily: String, Sendable {
        case free, basic, pro, elite, followUp, other

        init(planCode: String) {
            if planCode == "free" {
                self = .free
            } else if planCode.hasPrefix("basic_") {
                self = .basic
            } else if planCode.hasPrefix("pro_") || planCode == "premium_3m_oneoff" {
                self = .pro
            } else if planCode.hasPrefix("elite_") {
                self = .elite
            } else if planCode.hasPrefix("followup_") {
                self = .followUp
            } else {
                self = .other
            }
        }
    }
}
