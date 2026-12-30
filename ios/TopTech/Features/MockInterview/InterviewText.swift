import SwiftUI

/// Catalog keys of Mock Interview values. Written out (no keys built at runtime)
/// so `scripts/sync-strings.py` finds every one.
enum InterviewText {
    static func company(_ company: InterviewCompany) -> LocalizedStringKey {
        switch company {
        case .amazon: "tools.mockInterview.companies.amazon.name"
        case .apple: "tools.mockInterview.companies.apple.name"
        case .aws: "tools.mockInterview.companies.aws.name"
        case .bcg: "tools.mockInterview.companies.bcg.name"
        case .general: "tools.mockInterview.companies.general.name"
        case .google: "tools.mockInterview.companies.google.name"
        case .ibm: "tools.mockInterview.companies.ibm.name"
        case .linkedin: "tools.mockInterview.companies.linkedin.name"
        case .loreal: "tools.mockInterview.companies.loreal.name"
        case .meta: "tools.mockInterview.companies.meta.name"
        case .microsoft: "tools.mockInterview.companies.microsoft.name"
        case .netflix: "tools.mockInterview.companies.netflix.name"
        case .revolut: "tools.mockInterview.companies.revolut.name"
        case .salesforce: "tools.mockInterview.companies.salesforce.name"
        case .uber: "tools.mockInterview.companies.uber.name"
        }
    }

    /// The company's display name as plain text (for "Entrevistadora en {company}").
    static func companyName(_ company: InterviewCompany) -> String {
        switch company {
        case .amazon: "Amazon"
        case .apple: "Apple"
        case .aws: "AWS"
        case .bcg: "BCG"
        case .general: ""
        case .google: "Google"
        case .ibm: "IBM"
        case .linkedin: "LinkedIn"
        case .loreal: "L'Oréal"
        case .meta: "Meta"
        case .microsoft: "Microsoft"
        case .netflix: "Netflix"
        case .revolut: "Revolut"
        case .salesforce: "Salesforce"
        case .uber: "Uber"
        }
    }

    static func typeLabel(_ type: VoiceSessionRequest.InterviewType) -> LocalizedStringKey {
        switch type {
        case .behavioral: "tools.mockInterview.interviewTypes.behavioral.label"
        case .technical: "tools.mockInterview.interviewTypes.technical.label"
        case .mixed: "tools.mockInterview.interviewTypes.mixed.label"
        }
    }

    static func typeDescription(_ type: VoiceSessionRequest.InterviewType) -> LocalizedStringKey {
        switch type {
        case .behavioral: "tools.mockInterview.interviewTypes.behavioral.description"
        case .technical: "tools.mockInterview.interviewTypes.technical.description"
        case .mixed: "tools.mockInterview.interviewTypes.mixed.description"
        }
    }

    static func reportType(_ raw: String?) -> LocalizedStringKey? {
        switch raw ?? "" {
        case "behavioral": "tools.mockInterview.voiceReport.types.behavioral"
        case "technical": "tools.mockInterview.voiceReport.types.technical"
        case "mixed": "tools.mockInterview.voiceReport.types.mixed"
        default: nil
        }
    }

    static func seniority(_ level: VoiceSessionRequest.Seniority) -> LocalizedStringKey {
        switch level {
        case .junior: "tools.mockInterview.seniority.junior.label"
        case .senior: "tools.mockInterview.seniority.senior.label"
        case .peopleManager: "tools.mockInterview.seniority.people-manager.label"
        case .ic: "tools.mockInterview.seniority.ic.label"
        }
    }

    static func error(_ code: CallErrorCode) -> LocalizedStringKey {
        switch code {
        case .noMinutes: "tools.mockInterview.call.errors.NO_MINUTES"
        case .rateLimited: "tools.mockInterview.call.errors.RATE_LIMITED"
        case .alreadyInCall: "tools.mockInterview.call.errors.ALREADY_IN_CALL"
        case .realtimeUnavailable: "tools.mockInterview.call.errors.REALTIME_UNAVAILABLE"
        case .unauthorized: "tools.mockInterview.call.errors.UNAUTHORIZED"
        case .planLimit: "app.plan.notIncluded"
        case .connectionFailed: "tools.mockInterview.call.errors.CONNECTION_FAILED"
        case .unknown: "tools.mockInterview.call.errors.UNKNOWN"
        }
    }
}

extension InterviewCompany {
    /// A display name for a stored company enum ("general" uses the typed name).
    static func label(for raw: String, typedName: String?) -> String? {
        if let typed = typedName?.trimmingCharacters(in: .whitespacesAndNewlines), !typed.isEmpty { return typed }
        guard let company = InterviewCompany(rawValue: raw), company != .general else { return nil }
        return InterviewText.companyName(company)
    }
}

/// Round call control with its label underneath, like a phone's call screen.
struct CallControlButton: View {
    let symbol: String
    let label: LocalizedStringKey
    var tone: Tone = .plain
    var isOn = false
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    enum Tone { case plain, danger }

    var body: some View {
        Button(action: action) {
            VStack(spacing: 6) {
                Image(systemName: symbol)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(foreground)
                    .contentTransition(.symbolEffect(.replace))
                    .scaledSquare(60)
                    .background(background, in: Circle())
                    .overlay(Circle().strokeBorder(tone == .danger ? .clear : Theme.border))
                    // The glyph grows with its circle; four controls still fit one row.
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                Text(label)
                    .ttFont(.captionBold)
                    .foregroundStyle(Theme.foreground)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .frame(minWidth: 64)
            .opacity(isEnabled ? 1 : 0.45)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }

    private var background: Color {
        switch tone {
        case .danger: Theme.destructive
        case .plain: isOn ? Theme.foreground : Theme.card
        }
    }

    private var foreground: Color {
        switch tone {
        case .danger: Theme.statusForeground
        case .plain: isOn ? Theme.background : Theme.foreground
        }
    }
}

/// A section heading of the report and setup (`font-display font-bold`).
struct InterviewSectionTitle: View {
    let key: LocalizedStringKey

    init(_ key: LocalizedStringKey) { self.key = key }

    var body: some View {
        Text(key)
            .ttFont(.title3)
            .foregroundStyle(Theme.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
    }
}
