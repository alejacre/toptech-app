import SwiftUI

/// After the call (call-end-screen.tsx): a quiet wait while the report is
/// prepared, with the conversation still on screen, or a clear way forward
/// when there is nothing to analyze or the analysis failed.
struct VoiceEndView: View {
    let phase: MockInterviewFlow.EndPhase
    let result: CallResult?
    let onRetryAnalysis: () -> Void
    let onRetrySave: () -> Void
    let onNewInterview: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                header.card(padding: 20)
                if let result, !result.transcript.isEmpty {
                    transcript(result)
                }
            }
            .padding()
            .readableWidth()
        }
        .screenBackground()
    }

    @ViewBuilder
    private var header: some View {
        switch phase {
        case .saving:
            waiting("app.interview.savingTitle", "app.interview.savingBody")
                .accessibilityIdentifier("interview.end.saving")
        case .preparing:
            waiting("tools.mockInterview.end.preparingTitle", "tools.mockInterview.end.preparingBody")
                .accessibilityIdentifier("interview.end.preparing")
        case .noAnswers:
            problem("tools.mockInterview.end.noAnswersTitle", "tools.mockInterview.end.noAnswersBody", retry: nil)
        case .notSaved:
            problem("tools.mockInterview.end.notSavedTitle", "app.interview.notSavedBody", retry: .save)
        case .analysisFailed:
            problem("tools.mockInterview.end.analysisFailedTitle", "tools.mockInterview.end.analysisFailedBody", retry: .analysis)
        }
    }

    private enum Retry { case save, analysis }

    private func waiting(_ title: LocalizedStringKey, _ body: LocalizedStringKey) -> some View {
        HStack(alignment: .top, spacing: 14) {
            ProgressView().controlSize(.large).tint(Theme.accentLink)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).ttFont(.title3)
                Text(body).ttFont(.subheadline).foregroundStyle(Theme.mutedForeground)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func problem(_ title: LocalizedStringKey, _ body: LocalizedStringKey, retry: Retry?) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).ttFont(.title3).accessibilityAddTraits(.isHeader)
            Text(body).ttFont(.subheadline).foregroundStyle(Theme.mutedForeground)
            if let retry {
                Group {
                    switch retry {
                    case .save:
                        Button("app.interview.retrySave", action: onRetrySave)
                            .accessibilityIdentifier("interview.end.retrySave")
                    case .analysis:
                        Button("tools.mockInterview.end.retryAnalysis", action: onRetryAnalysis)
                    }
                }
                .buttonStyle(.primary)
                Button(action: onNewInterview) { Text("tools.mockInterview.end.newInterview") }
                    .buttonStyle(.outline)
            } else {
                Button(action: onNewInterview) { Text("tools.mockInterview.end.newInterview") }
                    .buttonStyle(.primary)
                    .accessibilityIdentifier("interview.end.newInterview")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func transcript(_ result: CallResult) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("tools.mockInterview.end.transcriptTitle").ttFont(.headline).accessibilityAddTraits(.isHeader)
            TranscriptList(turns: result.transcript)
        }
    }
}

/// A finished conversation, speaker by speaker.
struct TranscriptList: View {
    let turns: [TranscriptTurn]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(Array(turns.enumerated()), id: \.offset) { _, turn in
                let interviewer = turn.speaker == .interviewer
                VStack(alignment: .leading, spacing: 3) {
                    Text(interviewer ? LocalizedStringKey("tools.mockInterview.voiceReport.speakerInterviewer") : LocalizedStringKey("tools.mockInterview.voiceReport.speakerCandidate"))
                        .ttFont(.captionBold)
                        .foregroundStyle(Theme.foreground)
                    Text(verbatim: turn.text)
                        .ttFont(.body)
                        .foregroundStyle(interviewer ? Theme.mutedForeground : Theme.foreground)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
            }
        }
    }
}
