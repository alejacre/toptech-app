import SwiftUI
import UIKit

/// A roast from `cvRoasts.getById`, in the order of the web's `RoastResults`: score and
/// verdict, PDF, quick wins open, then ATS, CV sections, hard truths and the recruiter's
/// view as collapsible blocks. No closing summary: it repeated the figures above it.
struct RoastResultView: View {
    @Environment(AppEnvironment.self) private var app
    @State private var roast = LiveQuery<CVRoast?>()
    @State private var plan = LiveQuery<Entitlements>()
    @State private var reload = 0
    let id: CVRoastID
    /// A saved roast (history) rather than the one just made: it ends with "Nuevo análisis".
    var isHistoryView = true
    var onReset: (() -> Void)?

    var body: some View {
        ScrollView {
            Group {
                if let roast = roast.value ?? nil {
                    RoastResultContent(
                        roast: roast,
                        isHistoryView: isHistoryView,
                        canExportPDF: plan.value.map { $0.planFamily != .free && $0.blocked != true } ?? false,
                        onReset: onReset
                    )
                    .padding()
                } else if roast.error != nil {
                    LoadErrorView { reload += 1 }
                        .padding()
                } else if roast.hasLoaded {
                    ContentUnavailableView("app.cvRoast.notFound", systemImage: "doc.questionmark")
                        .padding(.top, 80)
                } else {
                    ProgressView().padding(.top, 80)
                }
            }
            .readableWidth()
        }
        .accessibilityIdentifier("cvRoast.result")
        #if DEBUG
        .uiTestScrollAnchor()
        #endif
        .task(id: "\(id.rawValue)#\(reload)") { await roast.run(app.backend.cvRoast(id)) }
        .task { await plan.run(app.backend.entitlements()) }
    }
}

private struct RoastResultContent: View {
    let roast: CVRoast
    let isHistoryView: Bool
    let canExportPDF: Bool
    let onReset: (() -> Void)?

    private var analysis: CVRoast.Analysis { roast.analysis }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            ScoreSection(analysis: analysis)

            if canExportPDF {
                PDFExportButton(roast: roast)
            }

            if !analysis.quickWins.isEmpty {
                ResultBlock(title: "tools.cvRoast.results.quickWins", collapsible: false) {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(Array(analysis.quickWins.enumerated()), id: \.offset) { index, win in
                            if index > 0 { Divider().overlay(Theme.border) }
                            QuickWinRow(win: win, expanded: index == 0)
                        }
                    }
                }
            }

            ResultBlock(title: "tools.cvRoast.results.atsAnalysis", initiallyOpen: true) {
                ATSSection(ats: analysis.atsScore)
            }

            if !analysis.sections.isEmpty {
                ResultBlock(title: "tools.cvRoast.results.cvSections", initiallyOpen: true) {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(Array(analysis.sections.enumerated()), id: \.offset) { index, section in
                            if index > 0 { Divider().overlay(Theme.border) }
                            SectionRow(section: section)
                        }
                    }
                }
            }

            if !analysis.hardTruths.isEmpty {
                ResultBlock(title: "tools.cvRoast.results.hardTruthsTitle") {
                    TextList(items: analysis.hardTruths)
                }
            }

            if !analysis.recruiterPerspective.isEmpty {
                ResultBlock(title: "tools.cvRoast.results.recruiterPerspectiveTitle") {
                    Text(Self.formatted(analysis.recruiterPerspective))
                        .ttFont(.subheadline)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            // A new roast already has "Analizar otro" in the navigation bar.
            if let onReset, isHistoryView {
                Button("tools.cvRoast.results.newAnalysis", action: onReset)
                    .buttonStyle(.outline)
                    .accessibilityIdentifier("cvRoast.reset")
            }
        }
    }

    /// `parseSimpleMarkdown`: bold and italics, line breaks kept.
    private static func formatted(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
            ?? AttributedString(text)
    }
}

// MARK: - Tones

private enum Tone {
    case success, warning, danger

    /// The web's `getScoreTone`: 70+ success, 50–69 warning, below 50 danger.
    init(score: Double) {
        switch score {
        case 70...: self = .success
        case 50..<70: self = .warning
        default: self = .danger
        }
    }

    var color: Color {
        switch self {
        case .success: Theme.success
        case .warning: Theme.warning
        case .danger: Theme.destructive
        }
    }
}

// MARK: - Score

private struct ScoreSection: View {
    let analysis: CVRoast.Analysis
    @State private var showsMethodology = false

    var body: some View {
        VStack(spacing: 14) {
            ScoreCircle(score: analysis.overallScore, size: 140)
            Group {
                if let percentileLabel {
                    Text(percentileLabel)
                } else {
                    Text(verbatim: analysis.percentile)
                }
            }
            .ttFont(.subheadline)
            .foregroundStyle(Theme.mutedForeground)
            Text(verbatim: analysis.sixSecondVerdict)
                .ttFont(.title3)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            if let scores = analysis.methodologyScores {
                Button("tools.cvRoast.results.viewScoreBreakdown") { showsMethodology = true }
                    .ttFont(.subheadlineBold)
                    .foregroundStyle(Theme.accentLink)
                    .frame(minHeight: Theme.controlHeight)
                    .sheet(isPresented: $showsMethodology) {
                        MethodologySheet(scores: scores)
                    }
            }
        }
        .frame(maxWidth: .infinity)
        .card()
    }

    /// Nil for a value outside the four bands (older roasts): shown as stored.
    private var percentileLabel: LocalizedStringKey? {
        switch analysis.percentile {
        case "very_competitive": "tools.cvRoast.results.percentileVeryCompetitive"
        case "competitive": "tools.cvRoast.results.percentileCompetitive"
        case "needs_improvement": "tools.cvRoast.results.percentileNeedsImprovement"
        case "needs_rework": "tools.cvRoast.results.percentileNeedsRework"
        default: nil
        }
    }
}

private struct MethodologySheet: View {
    let scores: CVRoast.Analysis.MethodologyScores
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                ScoreBar(label: "tools.cvRoast.results.atsCompatibility", score: scores.atsCompatibility, maximum: 30)
                ScoreBar(label: "tools.cvRoast.results.firstImpressionScore", score: scores.firstImpression, maximum: 25)
                ScoreBar(label: "tools.cvRoast.results.contentAndAchievements", score: scores.contentAchievements, maximum: 30)
                ScoreBar(label: "tools.cvRoast.results.professionalism", score: scores.professionalism, maximum: 15)
                Spacer()
            }
            .padding()
            .screenBackground()
            .navigationTitle("tools.cvRoast.results.scoringExplanation")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("common.aria.close") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

/// Labelled sub-score bar (web `ScoreBar`), coloured by its percentage.
private struct ScoreBar: View {
    let label: LocalizedStringKey
    let score: Double
    var maximum: Double = 100

    var body: some View {
        let fraction = maximum > 0 ? min(1, max(0, score / maximum)) : 0
        let tone = Tone(score: fraction * 100)
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(label).foregroundStyle(Theme.mutedForeground)
                Spacer()
                Text(verbatim: "\(Self.format(score))/\(Self.format(maximum))").foregroundStyle(tone.color).monospacedDigit()
            }
            .ttFont(.subheadline)
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.secondary)
                    Capsule().fill(tone.color).frame(width: proxy.size.width * fraction)
                }
            }
            .frame(height: 8)
            .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
    }

    static func format(_ value: Double) -> String {
        value.rounded() == value ? String(Int(value)) : value.formatted(.number.precision(.fractionLength(0...1)))
    }
}

// MARK: - Blocks

/// One block of the result page (web `ResultBlock`): a card with a heading, collapsible or not.
private struct ResultBlock<Content: View>: View {
    let title: LocalizedStringKey
    var collapsible = true
    @State private var open: Bool
    let content: Content

    init(title: LocalizedStringKey, collapsible: Bool = true, initiallyOpen: Bool = false, @ViewBuilder content: () -> Content) {
        self.title = title
        self.collapsible = collapsible
        _open = State(initialValue: initiallyOpen)
        self.content = content()
    }

    var body: some View {
        Group {
            if collapsible {
                DisclosureGroup(isExpanded: $open.animation(.smooth)) {
                    content.padding(.top, 14)
                } label: {
                    Text(title).ttFont(.title3).foregroundStyle(Theme.foreground)
                        .accessibilityAddTraits(.isHeader)
                }
                .tint(Theme.mutedForeground)
            } else {
                VStack(alignment: .leading, spacing: 14) {
                    Text(title).ttFont(.title3).accessibilityAddTraits(.isHeader)
                    content
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }
}

/// A row that opens to show its detail (web `ExpandableCard`, without its own border: it
/// sits inside a block's card).
private struct ExpandableRow<Header: View, Detail: View>: View {
    @State private var expanded: Bool
    let header: Header
    let detail: Detail

    init(expanded: Bool, @ViewBuilder header: () -> Header, @ViewBuilder detail: () -> Detail) {
        _expanded = State(initialValue: expanded)
        self.header = header()
        self.detail = detail()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button {
                withAnimation(.smooth) { expanded.toggle() }
            } label: {
                HStack(spacing: 10) {
                    header
                    Image(systemName: "chevron.down")
                        .font(.footnote.bold())
                        .foregroundStyle(Theme.mutedForeground)
                        .rotationEffect(.degrees(expanded ? 180 : 0))
                        .accessibilityHidden(true)
                }
                .frame(minHeight: Theme.controlHeight)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(Text(expanded ? LocalizedStringKey("app.cvRoast.expanded") : LocalizedStringKey("app.cvRoast.collapsed")))

            if expanded {
                detail.transition(.opacity)
            }
        }
        .padding(.bottom, expanded ? 12 : 0)
    }
}

private struct QuickWinRow: View {
    let win: CVRoast.Analysis.QuickWin
    let expanded: Bool

    var body: some View {
        ExpandableRow(expanded: expanded) {
            Text(verbatim: win.title ?? win.action)
                .ttFont(.subheadlineBold)
                .multilineTextAlignment(.leading)
            Spacer(minLength: 8)
            if win.impact == "critical" {
                Pill("app.cvRoast.impactCritical", tone: Theme.destructive)
            }
        } detail: {
            VStack(alignment: .leading, spacing: 12) {
                // Without a title the header already is the action.
                if win.title != nil {
                    Text(verbatim: win.action).ttFont(.subheadline)
                }
                BeforeAfter(before: win.before, after: win.after)
            }
        }
    }
}

private struct SectionRow: View {
    let section: CVRoast.Analysis.Section

    var body: some View {
        ExpandableRow(expanded: false) {
            Text(verbatim: section.name).ttFont(.subheadlineBold).multilineTextAlignment(.leading)
            Spacer(minLength: 8)
            Text(verbatim: "\(Int(section.score))")
                .ttFont(.subheadlineBold, monospacedDigit: true)
                .foregroundStyle(Tone(score: section.score).color)
                .accessibilityLabel(Text(verbatim: "\(Int(section.score))/100"))
        } detail: {
            VStack(alignment: .leading, spacing: 12) {
                Text(verbatim: section.verdict).ttFont(.subheadline)
                BeforeAfter(before: section.current, after: section.rewrite)
            }
        }
    }
}

/// Current text, then the suggested rewrite (copyable).
private struct BeforeAfter: View {
    let before: String?
    let after: String?

    var body: some View {
        if let before, !before.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text("tools.cvRoast.results.currentLabel").ttFont(.footnoteBold)
                Text(verbatim: before).ttFont(.subheadline).foregroundStyle(Theme.mutedForeground).textSelection(.enabled)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
        if let after, !after.isEmpty {
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("tools.cvRoast.results.suggestionLabel").ttFont(.footnoteBold)
                    Text(verbatim: after).ttFont(.subheadline).textSelection(.enabled)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                CopyButton(text: after)
            }
        }
    }
}

private struct CopyButton: View {
    let text: String
    @State private var copied = false

    var body: some View {
        Button {
            UIPasteboard.general.string = text
            copied = true
            Task {
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                copied = false
            }
        } label: {
            Image(systemName: copied ? "checkmark" : "doc.on.doc")
                .font(.footnote.bold())
                .foregroundStyle(copied ? Theme.success : Theme.mutedForeground)
                .frame(width: 44, height: 44, alignment: .trailing)
                .contentTransition(.symbolEffect(.replace))
        }
        .accessibilityLabel(Text("common.aria.copy"))
        .sensoryFeedback(.success, trigger: copied) { _, new in new }
    }
}

private struct ATSSection: View {
    let ats: CVRoast.Analysis.ATSScore

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            ScoreBar(label: "tools.cvRoast.results.atsCompatibility", score: ats.score)
            KeywordGroup(title: "tools.cvRoast.results.keywordsFound", keywords: ats.keywordsFound)
            KeywordGroup(title: "tools.cvRoast.results.keywordsMissing", keywords: ats.keywordsMissing)
            if !ats.formatIssues.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("tools.cvRoast.results.formatIssues").ttFont(.subheadlineBold)
                    TextList(items: ats.formatIssues)
                }
            }
        }
    }
}

private struct KeywordGroup: View {
    let title: LocalizedStringKey
    let keywords: [String]

    var body: some View {
        if !keywords.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text(title).ttFont(.subheadlineBold)
                Text(verbatim: keywords.joined(separator: ", ")).ttFont(.subheadline)
            }
            .accessibilityElement(children: .combine)
        }
    }
}

/// One paragraph per item; the space between them separates them.
private struct TextList: View {
    let items: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                Text(verbatim: item).ttFont(.subheadline).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

// MARK: - PDF

/// "Descargar PDF": `POST /api/pdf` renders the report; the share sheet saves or sends it.
/// Paid plans only, like the web; free plans do not see it (no upgrade prompt in the app).
private struct PDFExportButton: View {
    @Environment(AppEnvironment.self) private var app
    let roast: CVRoast
    @State private var generating = false
    @State private var errorKey: String?
    @State private var file: SharedFile?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                Task { await export() }
            } label: {
                if generating {
                    HStack(spacing: 8) {
                        ProgressView()
                        Text("tools.common.pdf.generating")
                    }
                } else {
                    Label("tools.common.pdf.download", systemImage: "arrow.down.doc")
                }
            }
            .buttonStyle(.outline)
            .disabled(generating)
            .accessibilityIdentifier("cvRoast.pdf")
            if let errorKey {
                ErrorText(key: errorKey)
            }
        }
        .sheet(item: $file) { file in
            ShareSheet(items: [file.url]).presentationDetents([.medium, .large])
        }
    }

    private func export() async {
        generating = true
        errorKey = nil
        defer { generating = false }
        do {
            let request = CVRoastPDFRequest(roast: roast)
            let data = try await app.webAPI.cvRoastPDF(request)
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(request.filename).pdf")
            try data.write(to: url, options: .atomic)
            file = SharedFile(url: url)
        } catch {
            errorKey = Self.errorKey(error)
        }
    }

    /// `usePdfDownload` `errorCodeForStatus`.
    static func errorKey(_ error: Error) -> String {
        switch error as? WebAPIError {
        case .unauthorized: "tools.common.pdf.errors.unauthorized"
        case .forbidden, .planLimit: "tools.common.pdf.errors.upgradeRequired"
        case .rateLimited: "tools.common.pdf.errors.rateLimited"
        case .unavailable: "tools.common.pdf.errors.serviceUnavailable"
        case .invalidRequest: "tools.common.pdf.errors.invalidPayload"
        default: "tools.common.pdf.errors.downloadFailed"
        }
    }
}

private struct SharedFile: Identifiable {
    let url: URL
    var id: URL { url }
}

private struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

extension CVRoastPDFRequest {
    /// The web's `DownloadPdfButton` payload for a roast; impacts outside the schema read as medium.
    init(roast: CVRoast, locale: String = AppLanguage.current.rawValue) {
        let analysis = roast.analysis
        let wins = analysis.quickWins.map { win in
            CVRoast.Analysis.QuickWin(
                title: win.title, action: win.action, before: win.before, after: win.after,
                impact: ["critical", "high", "medium"].contains(win.impact) ? win.impact : "medium"
            )
        }
        let result = CVRoast.Analysis(
            atsScore: analysis.atsScore, overallScore: analysis.overallScore, percentile: analysis.percentile,
            sixSecondVerdict: analysis.sixSecondVerdict, sections: analysis.sections, hardTruths: analysis.hardTruths,
            quickWins: wins, recruiterPerspective: analysis.recruiterPerspective, methodologyScores: analysis.methodologyScores
        )
        let role = roast.targetRole?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.init(
            filename: "cv-roast-\(Int(analysis.overallScore))",
            payload: Payload(result: result, targetRole: role?.isEmpty == false ? role : nil, locale: locale)
        )
    }
}

#Preview("Result") {
    NavigationStack {
        RoastResultView(id: MockData.roast._id, isHistoryView: false) {}
            .screenBackground()
    }
    .environment(AppEnvironment.mock(signedIn: true))
}
