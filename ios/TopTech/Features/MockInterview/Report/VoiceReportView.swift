import SwiftUI

/// The report of one interview (voice-report.tsx), read from
/// `mockInterviews.getById`: verdict first, then question by question, what
/// went well, what was missing, the answer to improve, delivery, next steps,
/// the coach's tips and the full transcript.
struct VoiceReportView: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let id: MockInterviewID
    let onPracticeAgain: () -> Void

    @Environment(AppEnvironment.self) private var app
    @State private var record = LiveQuery<MockInterviewRecord?>()
    @State private var showTranscript = false
    @State private var reload = 0

    var body: some View {
        ScrollView {
            Group {
                if let interview = record.value ?? nil {
                    content(interview)
                } else if record.error != nil {
                    LoadErrorView { reload += 1 }
                } else if record.hasLoaded {
                    Text("app.interview.reportNotFound")
                        .ttFont(.subheadline)
                        .foregroundStyle(Theme.mutedForeground)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 60)
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
                }
            }
            .padding()
            .readableWidth()
        }
        .screenBackground()
        .task(id: "\(id.rawValue)#\(reload)") { await record.run(app.backend.mockInterview(id)) }
    }

    private func content(_ interview: MockInterviewRecord) -> some View {
        let analysis = VoiceAnalysis(interview.analysis)
        let tips = (interview.coachTips ?? []).filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }.sorted { $0.turnIndex < $1.turnIndex }
        let transcript = (interview.transcript ?? []).filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        return VStack(alignment: .leading, spacing: 36) {
            header(interview, analysis)
            if let analysis { sections(analysis) }
            if !tips.isEmpty { coachTips(tips) }
            if interview.isVoice { transcriptSection(transcript) }
            Button("tools.mockInterview.voiceReport.practiceAgain", action: onPracticeAgain)
                .buttonStyle(.primary)
                .accessibilityIdentifier("interview.report.practiceAgain")
        }
        .accessibilityIdentifier("interview.report")
    }

    // MARK: Header

    private func header(_ interview: MockInterviewRecord, _ analysis: VoiceAnalysis?) -> some View {
        let role = interview.role?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let score = Int(analysis?.overallScore ?? 0)
        return VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                Group {
                    if role.isEmpty {
                        Text("tools.mockInterview.voiceReport.defaultRole")
                    } else {
                        Text(verbatim: role)
                    }
                }
                .ttFont(.title)
                .accessibilityAddTraits(.isHeader)
                meta(interview)
            }

            if let analysis {
                // At accessibility sizes the verdict goes under the ring so it keeps the full width.
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 16))
                    : AnyLayout(HStackLayout(alignment: .center, spacing: 20))
                layout {
                    ScoreCircle(score: analysis.overallScore, size: 104)
                    if !analysis.verdict.isEmpty {
                        Text(verbatim: analysis.verdict).ttFont(.body).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel(Text("tools.mockInterview.voiceReport.scoreSr \(score)"))
                .accessibilityValue(Text(verbatim: analysis.verdict))
            } else {
                Text("tools.mockInterview.voiceReport.analysisUnavailable")
                    .ttFont(.subheadline)
                    .foregroundStyle(Theme.mutedForeground)
            }
        }
    }

    /// The company, then type, length and date side by side, or stacked when they do not fit.
    private func meta(_ interview: MockInterviewRecord) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Group {
                if let company = InterviewCompany.label(for: interview.company, typedName: interview.companyName) {
                    Text(verbatim: company)
                } else {
                    Text("tools.mockInterview.voiceReport.generalCompany")
                }
            }
            .ttFont(.body)
            .foregroundStyle(Theme.foreground)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 16) { details(interview) }
                VStack(alignment: .leading, spacing: 2) { details(interview) }
            }
            .ttFont(.footnote)
            .foregroundStyle(Theme.mutedForeground)
        }
    }

    @ViewBuilder
    private func details(_ interview: MockInterviewRecord) -> some View {
        if let type = InterviewText.reportType(interview.interviewType) { Text(type) }
        if let seconds = interview.durationSeconds, seconds.isFinite, seconds > 0 {
            let wholeSeconds = Int(seconds.rounded())
            let minutes = Int((seconds / 60).rounded())
            if seconds < 60 {
                Text("tools.mockInterview.voiceReport.durationSeconds \(wholeSeconds)")
            } else {
                Text("tools.mockInterview.voiceReport.durationMinutes \(minutes)")
            }
        }
        Text(interview.createdAt.convexDate, format: .dateTime.day().month(.wide).year())
    }

    // MARK: Analysis

    @ViewBuilder
    private func sections(_ analysis: VoiceAnalysis) -> some View {
        if !analysis.questions.isEmpty {
            section("tools.mockInterview.voiceReport.questionsTitle") {
                ForEach(Array(analysis.questions.enumerated()), id: \.offset) { index, item in
                    if index > 0 { Divider() }
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .top, spacing: 12) {
                            Text(verbatim: item.question).ttFont(.bodyBold).fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 0)
                            Text(verbatim: "\(Int(item.score))")
                                .ttFont(.bodyBold, monospacedDigit: true)
                                .foregroundStyle(Theme.scoreTone(item.score))
                                .accessibilityLabel(Text(verbatim: "\(Int(item.score))/100"))
                        }
                        if !item.summary.isEmpty {
                            Text(verbatim: item.summary).ttFont(.subheadline).foregroundStyle(Theme.mutedForeground)
                        }
                        if !item.missing.isEmpty {
                            Text("tools.mockInterview.voiceReport.missingLabel").ttFont(.footnoteBold)
                            ForEach(item.missing, id: \.self) { point in
                                Text(verbatim: point).ttFont(.subheadline).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                }
            }
        }

        if !analysis.strengths.isEmpty {
            section("tools.mockInterview.voiceReport.strengthsTitle") {
                ForEach(analysis.strengths, id: \.self) { strength in
                    Text(verbatim: strength).ttFont(.body).fixedSize(horizontal: false, vertical: true)
                }
            }
        }

        if !analysis.gaps.isEmpty {
            section("tools.mockInterview.voiceReport.gapsTitle") {
                ForEach(Array(analysis.gaps.enumerated()), id: \.offset) { index, gap in
                    if index > 0 { Divider() }
                    VStack(alignment: .leading, spacing: 8) {
                        Text(verbatim: gap.point).ttFont(.bodyBold)
                        if !gap.quote.isEmpty {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("tools.mockInterview.voiceReport.gapQuoteCaption").ttFont(.footnoteBold)
                                Text(verbatim: "“\(gap.quote)”").ttFont(.subheadline).foregroundStyle(Theme.mutedForeground)
                            }
                        }
                    }
                }
            }
        }

        if let weakest = analysis.weakestAnswer {
            section("tools.mockInterview.voiceReport.weakestTitle") {
                if !weakest.question.isEmpty {
                    Text(verbatim: weakest.question).ttFont(.bodyBold).fixedSize(horizontal: false, vertical: true)
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text("tools.mockInterview.voiceReport.weakestOriginal").ttFont(.footnoteBold)
                    Group {
                        if weakest.original.isEmpty {
                            Text("tools.mockInterview.voiceReport.weakestOriginalEmpty")
                        } else {
                            Text(verbatim: weakest.original)
                        }
                    }
                    .ttFont(.body)
                    .foregroundStyle(Theme.mutedForeground)
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text("tools.mockInterview.voiceReport.weakestImproved").ttFont(.footnoteBold)
                    Text(verbatim: weakest.improved).ttFont(.body)
                }
                if !weakest.why.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("tools.mockInterview.voiceReport.weakestWhy").ttFont(.footnoteBold)
                        Text(verbatim: weakest.why).ttFont(.subheadline)
                    }
                }
            }
        }

        if let notes = analysis.deliveryNotes {
            section("tools.mockInterview.voiceReport.deliveryTitle") {
                Text(verbatim: notes).ttFont(.body)
            }
        }

        if !analysis.nextSteps.isEmpty {
            section("tools.mockInterview.voiceReport.nextStepsTitle") {
                ForEach(Array(analysis.nextSteps.enumerated()), id: \.offset) { index, step in
                    if index > 0 { Divider() }
                    VStack(alignment: .leading, spacing: 10) {
                        Text(verbatim: step.action).ttFont(.body)
                        nextStepLink(step.tool)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func nextStepLink(_ tool: VoiceAnalysis.NextStep.Tool) -> some View {
        switch tool {
        // Links only to tools the app has; the step text stays either way.
        case .resume where Tool.resumeBuilder.hasNativeScreen:
            NavigationLink("tools.mockInterview.voiceReport.nextStepLinks.resume", value: Tool.resumeBuilder)
                .buttonStyle(.outline)
        case .coverLetter where Tool.coverLetter.hasNativeScreen:
            NavigationLink("tools.mockInterview.voiceReport.nextStepLinks.coverLetter", value: Tool.coverLetter)
                .buttonStyle(.outline)
        // Practising again is the button that ends the report.
        case .practice, .resume, .coverLetter, .noTool:
            EmptyView()
        }
    }

    // MARK: Record

    private func coachTips(_ tips: [VoiceCoachTip]) -> some View {
        section("tools.mockInterview.voiceReport.coachTipsTitle") {
            ForEach(Array(tips.enumerated()), id: \.offset) { index, tip in
                if index > 0 { Divider() }
                VStack(alignment: .leading, spacing: 4) {
                    if !tip.question.isEmpty {
                        Text(verbatim: tip.question).ttFont(.subheadlineBold)
                    }
                    Text(verbatim: tip.text).ttFont(.subheadline)
                }
            }
        }
    }

    private func transcriptSection(_ transcript: [TranscriptTurn]) -> some View {
        DisclosureGroup(isExpanded: $showTranscript) {
            Group {
                if transcript.isEmpty {
                    Text("tools.mockInterview.voiceReport.transcriptEmpty").ttFont(.subheadline).foregroundStyle(Theme.mutedForeground)
                } else {
                    TranscriptList(turns: transcript)
                }
            }
            .padding(.top, 12)
        } label: {
            Text("tools.mockInterview.voiceReport.transcriptToggle").ttFont(.headline).foregroundStyle(Theme.foreground)
        }
        .tint(Theme.foreground)
        .accessibilityIdentifier("interview.report.transcript")
    }

    // MARK: Pieces

    private func section<Content: View>(_ title: LocalizedStringKey, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            InterviewSectionTitle(title)
            content()
        }
    }
}
