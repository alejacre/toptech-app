import SwiftUI

/// Mock Interview: a real-time voice interview with Marina, as on the web.
/// Setup → call → analysis → report; past reports open from the setup.
/// The flow lives in `MockInterviewFlow`, the call in `VoiceCallController`.
struct MockInterviewView: View {
    @Environment(AppEnvironment.self) private var app
    @State private var flow: MockInterviewFlow?

    var body: some View {
        Group {
            if let flow {
                content(flow)
            } else {
                ProgressView()
            }
        }
        .screenBackground()
        .navigationTitle("nav.links.mockInterview")
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(for: MockInterviewID.self) { id in
            VoiceReportView(id: id) {
                flow?.backToSetup()
            }
            .navigationTitle("tools.mockInterview.fullInterview.reportTitle")
            .navigationBarTitleDisplayMode(.inline)
        }
        .onAppear {
            if flow == nil {
                flow = MockInterviewFlow.make(app)
                #if DEBUG
                switch UITestRoute.current {
                case .voiceCall?: flow?.start(UITestRoute.sampleCall)
                default: break
                }
                #endif
            }
        }
        // The call owns the whole screen, above the navigation and the tab bar; only the
        // flow closes it (end, cancel, back to setup), never a swipe.
        .fullScreenCover(isPresented: Binding(get: { flow?.phase == .call }, set: { _ in })) {
            if let flow {
                VoiceCallView(flow: flow)
                    .interactiveDismissDisabled()
            }
        }
    }

    @ViewBuilder
    private func content(_ flow: MockInterviewFlow) -> some View {
        switch flow.phase {
        case .setup, .call:
            // During a call the setup stays underneath its full-screen cover.
            VoiceSetupView(flow: flow)
        case .end(let phase):
            VoiceEndView(phase: phase, result: flow.result, onRetryAnalysis: flow.retryAnalysis, onRetrySave: flow.retrySave, onNewInterview: flow.backToSetup)
        case .report(let id):
            VoiceReportView(id: id, onPracticeAgain: flow.backToSetup)
        }
    }
}

#Preview {
    NavigationStack { MockInterviewView() }.environment(AppEnvironment.mock(signedIn: true))
}
