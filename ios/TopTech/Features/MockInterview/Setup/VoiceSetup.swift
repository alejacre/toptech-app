import Foundation

/// The CV the interviewer reads (`cv` of the session route).
enum CVChoice: Hashable, Sendable {
    case noCV
    case resume(String)
    case roast(String)

    init?(kind: String, id: String?) {
        switch (kind, id) {
        case ("resume", let id?): self = .resume(id)
        case ("roast", let id?): self = .roast(id)
        case ("none", _): self = .noCV
        default: return nil
        }
    }

    var request: VoiceSessionRequest.CV {
        switch self {
        case .noCV: .init(kind: "none", id: nil)
        case .resume(let id): .init(kind: "resume", id: id)
        case .roast(let id): .init(kind: "roast", id: id)
        }
    }

    func matches(_ option: InterviewContext.CVOption) -> Bool {
        switch self {
        case .noCV: false
        case .resume(let id): option.kind == "resume" && option.id == id
        case .roast(let id): option.kind == "roast" && option.id == id
        }
    }
}

/// What one call is started with (the web's `VoiceCallConfig`).
struct VoiceCallConfig: Equatable, Sendable {
    var company: InterviewCompany
    var companyName: String?
    var role: String
    var seniority: VoiceSessionRequest.Seniority?
    var interviewType: VoiceSessionRequest.InterviewType
    var durationMinutes: Int
    var language: AppLanguage
    var jobApplicationId: JobApplicationID?
    var cv: CVChoice?
    var liveFeedback: Bool

    /// The body of `POST /api/mock-interview/voice/session` for this call.
    func request(sdp: String) -> VoiceSessionRequest {
        VoiceSessionRequest(
            sdp: sdp,
            company: company,
            companyName: company == .general ? companyName : nil,
            role: role,
            seniority: seniority,
            interviewType: interviewType,
            durationMinutes: durationMinutes,
            language: language.rawValue,
            jobApplicationId: jobApplicationId,
            cv: cv?.request,
            liveFeedback: liveFeedback
        )
    }
}

/// One chip of the company picker (general practice only: a candidatura brings its company).
enum CompanyChip: Hashable {
    /// A named interviewer, or `.general` ("Otra empresa").
    case company(InterviewCompany)
    /// Shows the rest of the named interviewers.
    case more
}

/// The setup form (voice-interview-setup.tsx + lib/setup-defaults.ts).
struct VoiceSetupValues: Equatable {
    static let roleMax = 120
    static let companyNameMax = 80
    static let lengths = [10, 15, 20]
    static let defaultLength = 15

    var company: InterviewCompany?
    var companyName = ""
    var role = ""
    var seniority: VoiceSessionRequest.Seniority?
    var interviewType = VoiceSessionRequest.InterviewType.mixed
    var durationMinutes = VoiceSetupValues.defaultLength
    var language = AppLanguage.current
    /// The candidatura the interview is for; nil = general practice.
    var applicationId: JobApplicationID?
    /// The CV the interviewer reads; nil = the suggested one.
    var cv: CVChoice?
    var liveFeedback = false

    var trimmedRole: String { role.trimmingCharacters(in: .whitespacesAndNewlines) }
    var roleMissing: Bool { trimmedRole.count < 2 }
    /// The first thing the call still needs before it can start, as the web asks for it.
    var missingWho: WhoField? {
        if company == nil { return .company }
        return roleMissing ? .role : nil
    }
    var whoMissing: Bool { missingWho != nil }

    /// Fields of "who" a late prefill must not overwrite once the user edits them.
    enum WhoField: Hashable, CaseIterable { case application, company, role }

    /// A live update of the context. What it no longer lists leaves the form; the suggested
    /// candidatura fills it once (`prefilled`), so a later one never replaces the job on screen.
    mutating func follow(_ context: InterviewContext, keeping edited: Set<WhoField>, prefilled: inout Bool) {
        if applicationId != nil { prefilled = true }
        dropMissingApplication(context)
        dropMissingCv(context)
        guard !prefilled else { return }
        prefill(from: context, keeping: edited)
        prefilled = context.defaultApplicationId != nil
    }

    /// The candidatura Convex suggests, when the context lists it, into the fields the
    /// user has not edited. With a company of their own it is not attached: Marina would
    /// read the offer of a company that is not the one on screen.
    mutating func prefill(from context: InterviewContext, keeping edited: Set<WhoField>) {
        guard let id = context.defaultApplicationId, let application = context.applications.first(where: { $0.id == id }) else { return }
        var filled = self
        filled.apply(application)
        if edited.isDisjoint(with: [.application, .company]) { applicationId = filled.applicationId }
        if !edited.contains(.company) {
            company = filled.company
            companyName = filled.companyName
        }
        if !edited.contains(.role) { role = filled.role }
    }

    /// A candidatura that is no longer in the live context (deleted, rejected) stops being
    /// the interview's, so what the form shows is what the call sends.
    mutating func dropMissingApplication(_ context: InterviewContext) {
        guard let id = applicationId, !context.applications.contains(where: { $0.id == id }) else { return }
        clearApplication()
    }

    /// A chosen CV that is gone gives way to the suggested one.
    mutating func dropMissingCv(_ context: InterviewContext) {
        guard let cv, cv != .noCV, !context.cvOptions.contains(where: { CVChoice(kind: $0.kind, id: $0.id) == cv }) else { return }
        self.cv = nil
    }

    /// Company and role of a chosen candidatura.
    mutating func apply(_ application: InterviewContext.Application) {
        applicationId = application.id
        let matched = Self.matchCompany(application.company)
        let name = String(application.company.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.companyNameMax))
        company = matched ?? .general
        companyName = matched == nil ? name : ""
        role = String(application.role.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.roleMax))
    }

    /// What the call sends: the CV the form shows (the explicit choice, else the suggested one).
    func cvChoice(_ context: InterviewContext?) -> CVChoice? {
        guard let context else { return cv }
        guard let resolved = Self.resolveCv(context, applicationId: applicationId, choice: cv),
              let choice = CVChoice(kind: resolved.kind, id: resolved.id) else { return .noCV }
        return choice
    }

    func config(_ context: InterviewContext?) -> VoiceCallConfig? {
        guard let company, !roleMissing else { return nil }
        let name = company == .general ? companyName.trimmingCharacters(in: .whitespacesAndNewlines) : ""
        return VoiceCallConfig(
            company: company,
            companyName: name.isEmpty ? nil : String(name.prefix(Self.companyNameMax)),
            role: String(trimmedRole.prefix(Self.roleMax)),
            seniority: seniority,
            interviewType: interviewType,
            durationMinutes: durationMinutes,
            language: language,
            jobApplicationId: applicationId,
            cv: cvChoice(context),
            liveFeedback: liveFeedback
        )
    }

    // MARK: Company chips

    /// Chips shown before "Más": the first named interviewers, then "Otra empresa".
    static let collapsedChipCount = 6

    /// The company picker's chips; collapsed, the list stops at `collapsedChipCount`
    /// plus "Más", always keeping the current choice visible.
    func companyChips(expanded: Bool) -> [CompanyChip] {
        let named = Self.namedCompanies.map(CompanyChip.company)
        let other = CompanyChip.company(.general)
        guard !expanded, named.count > Self.collapsedChipCount else { return named + [other] }

        var visible = Array(named.prefix(Self.collapsedChipCount - 1))
        if let chosen = named.first(where: isSelected), !visible.contains(chosen) {
            visible.append(chosen)
        }
        return visible + [other, .more]
    }

    func isSelected(_ chip: CompanyChip) -> Bool {
        switch chip {
        case .company(let option): company == option
        case .more: false
        }
    }

    mutating func choose(_ chip: CompanyChip) {
        guard case .company(let picked) = chip else { return }
        company = picked
        // A company of the user's own never goes with the offer of another one.
        applicationId = nil
        // "Otra empresa" asks for the name; a named interviewer needs none.
        companyName = ""
    }

    /// General practice: company and role stay as they were, now the user's to edit.
    mutating func clearApplication() {
        applicationId = nil
    }

    // MARK: Summary

    /// What the closed "how" row says, in order. The free trial has no length to pick:
    /// each call takes what is left of its minutes.
    func howSummary(trial: Bool) -> [HowDetail] {
        var details: [HowDetail] = [.interviewType(interviewType)]
        if !trial { details.append(.length(durationMinutes)) }
        details.append(.language(language))
        if let seniority { details.append(.level(seniority)) }
        if liveFeedback { details.append(.liveTips) }
        return details
    }

    // MARK: Rules shared with the web

    /// Companies with their own interviewer context, in display order (`NAMED_COMPANIES`).
    static let namedCompanies: [InterviewCompany] = [
        .amazon, .apple, .aws, .google, .meta, .microsoft, .salesforce, .netflix, .linkedin, .bcg, .ibm, .loreal, .revolut, .uber,
    ]

    /// The named company an application's company refers to: "Amazon Web Services"
    /// is AWS, "L'Oréal España" is L'Oréal; whole words only ("Metadata Labs" is not Meta).
    static func matchCompany(_ name: String?) -> InterviewCompany? {
        guard let name else { return nil }
        let folded = name.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en")).lowercased()
        let words = folded.split { !($0.isASCII && ($0.isLetter || $0.isNumber)) }.map(String.init)
        guard !words.isEmpty else { return nil }
        let phrase = " \(words.joined(separator: " ")) "
        if phrase.contains(" amazon web services ") { return .aws }
        if phrase.contains(" boston consulting group ") { return .bcg }
        var tokens = Set(words)
        for index in words.indices.dropFirst() { tokens.insert(words[index - 1] + words[index]) }
        return namedCompanies.first { tokens.contains($0.rawValue) }
    }

    /// The CV the call will use: the explicit choice, else one tailored to the
    /// candidatura, else the server's suggestion. Nil = no CV.
    static func resolveCv(_ context: InterviewContext, applicationId: JobApplicationID?, choice: CVChoice?) -> InterviewContext.CVOption? {
        if let choice {
            return context.cvOptions.first { choice.matches($0) }
        }
        if let applicationId, let tailored = context.cvOptions.first(where: { $0.kind == "resume" && $0.tailoredFor == applicationId.rawValue }) {
            return tailored
        }
        guard let suggested = context.defaultCv else { return nil }
        return context.cvOptions.first { $0.kind == suggested.kind && $0.id == suggested.id }
    }
}

/// One detail of the closed "how" row.
enum HowDetail: Hashable {
    case interviewType(VoiceSessionRequest.InterviewType)
    case length(Int)
    case language(AppLanguage)
    case level(VoiceSessionRequest.Seniority)
    case liveTips
}

/// Which parts of the setup show their fields instead of their summary.
struct VoiceSetupSections: Equatable {
    private(set) var editingWho = false
    var howOpen = false

    /// "Who" opens by itself while the company or the role is missing.
    func whoOpen(_ values: VoiceSetupValues) -> Bool { editingWho || values.whoMissing }

    mutating func openWho() { editingWho = true }

    /// The user is working in an open "who": filling the last gap must not close it.
    mutating func holdWho(_ values: VoiceSetupValues) {
        if whoOpen(values) { editingWho = true }
    }

    /// "Listo": closes only when nothing is missing.
    mutating func finishWho(_ values: VoiceSetupValues) { editingWho = values.whoMissing }
}

/// What the minutes left allow (setup-defaults.ts `quotaState`).
enum VoiceQuotaState: Equatable {
    case unlimited
    /// Under a minute left: no real interview fits.
    case exhausted
    /// `capMinutes` is set when the chosen length is longer than what is left.
    case available(remainingMinutes: Int, capMinutes: Int?)

    static let minStartSeconds: Double = 60

    init(_ quota: VoiceQuota, durationMinutes: Int) {
        guard !quota.unlimited, let remaining = quota.remainingSeconds else {
            self = .unlimited
            return
        }
        guard remaining >= Self.minStartSeconds else {
            self = .exhausted
            return
        }
        let minutes = Int((remaining / 60).rounded(.down))
        self = .available(remainingMinutes: minutes, capMinutes: remaining < Double(durationMinutes * 60) ? minutes : nil)
    }
}
