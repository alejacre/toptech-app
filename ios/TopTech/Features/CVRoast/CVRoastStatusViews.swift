import SwiftUI

/// The wait while the AI job runs (30–90 s). Shows only what is true: whether the job is
/// still queued and the usual duration; no simulated steps.
struct CVRoastAnalyzingView: View {
    /// Nil while the file is read and the job starts.
    let state: AIJobStatus.State?

    var body: some View {
        ScrollView {
            VStack(spacing: 20) {
                ProgressView()
                    .controlSize(.large)
                    .tint(Theme.accentLink)
                    .padding(.top, 80)
                Text("app.cvRoast.analyzing.title")
                    .ttFont(.title2)
                    .accessibilityAddTraits(.isHeader)
                VStack(spacing: 6) {
                    if state == .pending {
                        Text("tools.loading.status.pending").foregroundStyle(Theme.foreground)
                    }
                    Text("tools.loading.expected.cv")
                    Text("app.cvRoast.analyzing.background")
                }
                .ttFont(.subheadline)
                .foregroundStyle(Theme.mutedForeground)
            }
            .multilineTextAlignment(.center)
            .padding()
            .frame(maxWidth: .infinity)
            .readableWidth()
        }
        .accessibilityIdentifier("cvRoast.analyzing")
    }
}

/// The web's beta error screen: an unexpected failure, retry, report by email.
struct CVRoastErrorView: View {
    let failure: CVRoastFailure
    let retry: () -> Void
    @Environment(\.openURL) private var openURL

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                Text("app.cvRoast.failed.title")
                    .ttFont(.title2)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.top, 48)
                Text(LocalizedStringKey(failure.messageKey))
                    .ttFont(.body)
                    .foregroundStyle(Theme.mutedForeground)
                    .multilineTextAlignment(.center)
                VStack(spacing: 10) {
                    Button("app.cvRoast.tryAgain", action: retry)
                        .buttonStyle(.primary)
                        .accessibilityIdentifier("cvRoast.retry")
                    Button("app.cvRoast.reportProblem") {
                        if let url = reportURL { openURL(url) }
                    }
                    .buttonStyle(.outline)
                }
                .padding(.top, 12)
            }
            .padding()
            .frame(maxWidth: 480)
            .frame(maxWidth: .infinity)
            .readableWidth()
        }
        .accessibilityIdentifier("cvRoast.error")
    }

    private var reportURL: URL? {
        var components = URLComponents()
        components.scheme = "mailto"
        components.path = "admin@toptech.es"
        components.queryItems = [
            URLQueryItem(name: "subject", value: String(localized: "app.cvRoast.reportSubject")),
            URLQueryItem(name: "body", value: String(localized: "app.cvRoast.reportBody")),
        ]
        return components.url
    }
}

#Preview("Analysing") {
    CVRoastAnalyzingView(state: .processing).screenBackground()
}

#Preview("Error") {
    CVRoastErrorView(failure: .generic) {}.screenBackground()
}
