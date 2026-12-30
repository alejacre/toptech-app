import AVFoundation
import SwiftUI
import UIKit

/// The live call (voice-call-screen.tsx), laid out like a phone call: Marina
/// and her state at the top, the conversation as captions, the coach when
/// asked for, and the controls at the bottom. Also owns what a phone adds to
/// the web: the screen stays awake, an audio interruption (a phone call) ends
/// the call, and a trip to the background longer than a few seconds ends it.
struct VoiceCallView: View {
    let flow: MockInterviewFlow

    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @State private var typingOpen = false
    @State private var backgroundTask = UIBackgroundTaskIdentifier.invalid

    private var call: VoiceCallController { flow.call }

    var body: some View {
        Group {
            switch call.status {
            case .micDenied: micHelp
            case .failed: failed
            default: liveCall
            }
        }
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear {
            UIApplication.shared.isIdleTimerDisabled = false
            endBackgroundTask()
            // Torn down while still in the call (sign-out, the screen going away): end it
            // and release one still connecting, like leaving the page on the web.
            if flow.phase == .call { call.leave() }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .background:
                beginBackgroundTask()
                call.didEnterBackground()
            case .active:
                call.willEnterForeground()
                endBackgroundTask()
                // Back from Settings with the microphone allowed: the interview starts.
                if call.status == .micDenied, AVAudioApplication.shared.recordPermission == .granted { flow.retry() }
            default:
                break
            }
        }
        .onChange(of: call.status) { _, status in
            if status == .ended || status == .idle || status == .failed { endBackgroundTask() }
        }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { note in
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            if raw.flatMap(AVAudioSession.InterruptionType.init(rawValue:)) == .began { call.audioInterrupted() }
        }
    }

    // MARK: Live call

    private var liveCall: some View {
        VStack(spacing: 0) {
            if !landscape { header }
            stage
            if call.status == .reconnecting {
                banner("wifi.exclamationmark", "tools.mockInterview.call.reconnectingNote", tone: Theme.warning)
            }
            if call.textOnly {
                banner("keyboard", "tools.mockInterview.call.textModeNote", tone: Theme.mutedForeground)
            }
            if landscape {
                // Short screen: the coach sits beside the captions so they keep their height.
                HStack(spacing: 0) {
                    CaptionsList(turns: call.captions.visibleTurns)
                    if showsCoach {
                        CoachPanel(tips: flow.coach.tips, beside: true)
                            .frame(maxWidth: 320)
                    }
                }
            } else {
                CaptionsList(turns: call.captions.visibleTurns)
                if showsCoach {
                    CoachPanel(tips: flow.coach.tips)
                }
            }
        }
        // Controls float over the bottom safe area, no painted bar; the typing bar comes
        // last so the keyboard lifts it and the controls stay in view above it.
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 0) {
                controls
                if typing {
                    TypedAnswerBar(enabled: call.isConnected, onSend: call.sendTyped)
                }
            }
        }
        .background(Theme.background.ignoresSafeArea())
    }

    private var header: some View {
        HStack(spacing: 12) {
            connectionStatus
            Spacer()
            CallTimerView(elapsedSeconds: call.elapsedSeconds, plannedSeconds: call.plannedSeconds)
        }
        .padding(.horizontal)
        .padding(.vertical, 10)
    }

    /// Connecting or closing. A live call shows nothing, and a cut one has its own banner.
    @ViewBuilder
    private var connectionStatus: some View {
        if call.status != .live && call.status != .reconnecting {
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text(call.status == .ending || call.status == .ended
                    ? LocalizedStringKey("tools.mockInterview.call.status.ending")
                    : LocalizedStringKey("tools.mockInterview.call.status.connecting"))
            }
            .ttFont(.subheadlineBold)
            .foregroundStyle(Theme.foreground)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("interview.call.status")
        }
    }

    private var typing: Bool { call.textOnly || typingOpen }

    /// iPhone in landscape: little height, so the status and timer join Marina's row.
    private var landscape: Bool { verticalSizeClass == .compact }

    private var showsCoach: Bool { flow.config?.liveFeedback == true && flow.coach.visible }

    /// One row for Marina while typing, and in landscape, where the full stage would
    /// leave the captions no room.
    @ViewBuilder
    private var stage: some View {
        if typing || landscape {
            compactStage
        } else {
            fullStage
        }
    }

    /// Marina in one row, so the captions keep their room.
    private var compactStage: some View {
        HStack(spacing: 12) {
            InterviewerOrb(initial: orbInitial, state: call.interviewerState, active: call.isConnected, size: 56)
            VStack(alignment: .leading, spacing: 2) {
                Text("tools.mockInterview.call.interviewerName").ttFont(.headline)
                InterviewerStateLabel(state: call.interviewerState, muted: call.muted && !call.textOnly, alignment: .leading)
                    .opacity(call.isConnected ? 1 : 0)
            }
            Spacer(minLength: 0)
            if landscape {
                connectionStatus
                CallTimerView(elapsedSeconds: call.elapsedSeconds, plannedSeconds: call.plannedSeconds)
            }
        }
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(Theme.secondary.opacity(0.6))
    }

    private var fullStage: some View {
        VStack(spacing: 6) {
            InterviewerOrb(initial: orbInitial, state: call.interviewerState, active: call.isConnected)
                .padding(.top, 12)
            Text("tools.mockInterview.call.interviewerName").ttFont(.title3)
            Group {
                if let company = displayCompany {
                    Text("tools.mockInterview.call.interviewerAt \(company)")
                } else {
                    Text("tools.mockInterview.call.interviewerGeneral")
                }
            }
            .ttFont(.footnote)
            .foregroundStyle(Theme.mutedForeground)
            InterviewerStateLabel(state: call.interviewerState, muted: call.muted && !call.textOnly)
                .opacity(call.isConnected ? 1 : 0)
                .padding(.vertical, 6)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal)
        .padding(.bottom, 8)
        .background(Theme.secondary.opacity(0.6))
    }

    private var controls: some View {
        HStack(alignment: .top, spacing: 12) {
            if !call.textOnly {
                CallControlButton(
                    symbol: call.muted ? "mic.slash.fill" : "mic.fill",
                    label: call.muted ? LocalizedStringKey("tools.mockInterview.call.unmute") : LocalizedStringKey("tools.mockInterview.call.mute"),
                    isOn: call.muted,
                    action: call.toggleMute
                )
                .disabled(!call.isConnected)
                .accessibilityIdentifier("interview.mute")
                CallControlButton(symbol: "keyboard.fill", label: "tools.mockInterview.call.typeInstead", isOn: typingOpen) {
                    typingOpen.toggle()
                }
                .disabled(!call.isConnected)
                .accessibilityLabel(Text("tools.mockInterview.call.typeInsteadLabel"))
                .accessibilityIdentifier("interview.typeToggle")
            }
            if flow.config?.liveFeedback == true {
                CallControlButton(symbol: "lightbulb.fill", label: "tools.mockInterview.call.coachToggle", isOn: flow.coach.visible) {
                    flow.coach.visible.toggle()
                }
                .disabled(!call.isConnected)
                .accessibilityLabel(Text("tools.mockInterview.call.coachToggleLabel"))
            }
            if call.status == .connecting {
                CallControlButton(symbol: "xmark", label: "tools.mockInterview.call.cancel", action: flow.backToSetup)
                    .accessibilityIdentifier("interview.cancel")
            } else {
                CallControlButton(symbol: "phone.down.fill", label: "tools.mockInterview.call.endCall", tone: .danger, action: call.end)
                    .disabled(call.status == .ending || call.status == .ended)
                    .accessibilityLabel(Text("tools.mockInterview.call.endCallLabel"))
                    .accessibilityIdentifier("interview.endCall")
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal)
        .padding(.top, 12)
        .padding(.bottom, 8)
    }

    private func banner(_ symbol: String, _ key: LocalizedStringKey, tone: Color) -> some View {
        Label { Text(key) } icon: { Image(systemName: symbol).foregroundStyle(tone) }
            .ttFont(.footnote)
            .foregroundStyle(Theme.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal)
            .padding(.vertical, 8)
            .background(tone.opacity(0.1))
    }

    private var displayCompany: String? {
        guard let config = flow.config else { return nil }
        if config.company == .general {
            let name = config.companyName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return name.isEmpty ? nil : name
        }
        return InterviewText.companyName(config.company)
    }

    /// Like the web's orb: Marina's initial for a general interview (also when the person typed
    /// a company name), the company's initial in place of its logo for a named company.
    private var orbInitial: String {
        guard let config = flow.config, config.company != .general else {
            return String(String(localized: "tools.mockInterview.call.interviewerName").prefix(1)).uppercased()
        }
        return String(InterviewText.companyName(config.company).prefix(1)).uppercased()
    }

    // MARK: Before the interview

    private var micHelp: some View {
        problem(title: "tools.mockInterview.call.micDeniedTitle", body: "app.interview.micDeniedBody") {
            Button("app.interview.openSettings") {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
            .buttonStyle(.primary)
            .accessibilityIdentifier("interview.openSettings")
            Button("tools.mockInterview.call.continueInText", action: flow.continueInText)
                .buttonStyle(.outline)
                .accessibilityIdentifier("interview.continueInText")
            Button(action: flow.backToSetup) { Text("tools.mockInterview.call.cancel") }
                .ttFont(.bodyBold)
                .foregroundStyle(Theme.accentLink)
                .frame(minHeight: Theme.controlHeight)
        }
    }

    private var failed: some View {
        let code = call.error ?? .unknown
        let neutral = code == .noMinutes || code == .planLimit
        return problem(title: "tools.mockInterview.call.failedTitle", body: InterviewText.error(code)) {
            if !neutral {
                Button(action: flow.retry) { Text("tools.mockInterview.call.retry") }
                    .buttonStyle(.primary)
            }
            Button(action: flow.backToSetup) { Text("tools.mockInterview.call.backToSetup") }
                .buttonStyle(.outline)
                .accessibilityIdentifier("interview.backToSetup")
        }
    }

    private func problem<Actions: View>(title: LocalizedStringKey, body: LocalizedStringKey, @ViewBuilder actions: () -> Actions) -> some View {
        ScrollView {
            VStack(spacing: 14) {
                Text(title).ttFont(.title3).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
                Text(body).ttFont(.subheadline).foregroundStyle(Theme.mutedForeground).multilineTextAlignment(.center)
                    .accessibilityIdentifier("interview.problem.body")
                VStack(spacing: 8) { actions() }.padding(.top, 6)
            }
            .frame(maxWidth: .infinity)
            .card(padding: 24)
            .padding()
            .readableWidth()
        }
        .screenBackground()
    }

    // MARK: Background time

    private func beginBackgroundTask() {
        // Also while connecting: the session release must reach the server before suspension.
        guard [.connecting, .micDenied, .live, .reconnecting, .ending].contains(call.status), backgroundTask == .invalid else { return }
        backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "voice-interview-end") {
            endBackgroundTask()
        }
    }

    private func endBackgroundTask() {
        guard backgroundTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTask)
        backgroundTask = .invalid
    }
}

// MARK: - Pieces

/// The interviewer as a disc with the company's initial; rings breathe while she speaks.
private struct InterviewerOrb: View {
    let initial: String
    let state: VoiceCallController.InterviewerState
    let active: Bool
    var size: CGFloat = 148
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pulse = false

    var body: some View {
        ZStack {
            Circle()
                .stroke(Theme.accent.opacity(state == .speaking ? 0.45 : 0.15), lineWidth: 2)
                .scaleEffect(state == .speaking && pulse && !reduceMotion ? 1.18 : 1)
            Circle()
                .fill(Theme.accent.opacity(state == .speaking ? 0.22 : 0.1))
                .padding(size * 0.07)
                .scaleEffect(state == .speaking && pulse && !reduceMotion ? 1.06 : 1)
            Circle()
                .fill(Theme.card)
                .overlay(Circle().strokeBorder(Theme.border))
                .padding(size * 0.18)
            Text(verbatim: initial)
                .font(Typography.font(size: size * 0.27, weight: .extraBold, relativeTo: .largeTitle))
                .foregroundStyle(Theme.foreground)
        }
        .frame(width: size, height: size)
        .opacity(active ? 1 : 0.6)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.9).repeatForever(autoreverses: true), value: pulse)
        .animation(.smooth(duration: 0.3), value: state)
        .onAppear { pulse = true }
        .accessibilityHidden(true)
    }
}

/// Marina's state in words, and yours when muted.
private struct InterviewerStateLabel: View {
    let state: VoiceCallController.InterviewerState
    let muted: Bool
    var alignment: HorizontalAlignment = .center

    var body: some View {
        VStack(alignment: alignment, spacing: 4) {
            Text(label)
                .foregroundStyle(Theme.mutedForeground)
                .accessibilityAddTraits(.updatesFrequently)
                .accessibilityIdentifier("interview.call.state")
            if muted {
                Label("tools.mockInterview.call.muted", systemImage: "mic.slash.fill")
                    .foregroundStyle(Theme.foreground)
            }
        }
        .ttFont(.footnote)
    }

    private var label: LocalizedStringKey {
        switch state {
        case .speaking: "tools.mockInterview.call.stateSpeaking"
        case .thinking: "tools.mockInterview.call.stateThinking"
        case .listening: "tools.mockInterview.call.stateListening"
        }
    }
}

/// Elapsed of planned time; amber in the last stretch.
struct CallTimerView: View {
    let elapsedSeconds: Int
    let plannedSeconds: Double

    /// The last stretch turns the figures amber, like the interviewer's own cue.
    private static let warningSeconds: Double = 120

    var body: some View {
        if plannedSeconds > 0 {
            let elapsed = Double(elapsedSeconds)
            let remaining = max(0, plannedSeconds - elapsed)
            let elapsedText = RealtimeProtocol.formatClock(elapsed)
            let plannedText = RealtimeProtocol.formatClock(plannedSeconds)
            let minutesLeft = Int((remaining / 60).rounded(.up))
            // Elapsed of total on screen; the minutes left are VoiceOver's value.
            VStack(alignment: .trailing, spacing: 0) {
                Text("tools.mockInterview.call.clock \(elapsedText) \(plannedText)")
                    .ttFont(.subheadlineBold, monospacedDigit: true)
                    .foregroundStyle(remaining <= Self.warningSeconds ? Theme.warning : Theme.foreground)
                if remaining <= 0 {
                    Text("tools.mockInterview.call.timeOver")
                        .ttFont(.caption)
                        .foregroundStyle(Theme.mutedForeground)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(Text("tools.mockInterview.call.clockLabel"))
            .accessibilityValue(remaining > 0 ? Text("tools.mockInterview.call.timeLeft \(minutesLeft)") : Text("tools.mockInterview.call.timeOver"))
            .accessibilityIdentifier("interview.call.timer")
        }
    }
}

/// The conversation as it happens; follows the latest turn.
private struct CaptionsList: View {
    let turns: [CaptionTurn]
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Follows the latest turn; with Reduce Motion it jumps instead of scrolling.
    private var follow: Animation? { reduceMotion ? nil : .smooth }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                // Not lazy: a call has at most a few dozen turns, and every one stays readable by VoiceOver.
                VStack(alignment: .leading, spacing: 14) {
                    if turns.isEmpty {
                        Text("tools.mockInterview.call.captionsEmpty").ttFont(.footnote).foregroundStyle(Theme.mutedForeground)
                    }
                    ForEach(turns) { turn in
                        CaptionRow(turn: turn).id(turn.id)
                    }
                    Color.clear.frame(height: 1).id("captions.end")
                }
                .padding()
            }
            .onChange(of: turns.last?.text) {
                withAnimation(follow) { proxy.scrollTo("captions.end", anchor: .bottom) }
            }
            .onChange(of: turns.count) {
                withAnimation(follow) { proxy.scrollTo("captions.end", anchor: .bottom) }
            }
        }
        .frame(maxHeight: .infinity)
        .accessibilityIdentifier("interview.captions")
    }
}

private struct CaptionRow: View {
    let turn: CaptionTurn

    var body: some View {
        let interviewer = turn.speaker == .interviewer
        VStack(alignment: .leading, spacing: 3) {
            Text(interviewer ? LocalizedStringKey("tools.mockInterview.call.interviewerName") : LocalizedStringKey("tools.mockInterview.call.you"))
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

/// Tips of the live coach, apart from Marina: only the candidate sees them.
private struct CoachPanel: View {
    let tips: [LiveCoach.Tip]
    /// Beside the captions (landscape) it fills its column above the controls, out to the edge;
    /// under them it stays short and runs behind the controls.
    var beside = false
    @State private var showHistory = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("app.interview.coachLabel").ttFont(.captionBold)
            if let latest = tips.last {
                Text(verbatim: latest.text.isEmpty ? "…" : latest.text)
                    .ttFont(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("interview.coach.tip")
                let history = Array(tips.dropLast().reversed())
                if !history.isEmpty {
                    DisclosureGroup(isExpanded: $showHistory) {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(history) { tip in
                                Text(verbatim: tip.text).ttFont(.footnote).foregroundStyle(Theme.mutedForeground)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    } label: {
                        Text("tools.mockInterview.call.coachHistory \(history.count)").ttFont(.captionBold)
                    }
                    .tint(Theme.mutedForeground)
                }
            } else {
                Text("tools.mockInterview.call.coachEmpty").ttFont(.footnote).foregroundStyle(Theme.mutedForeground)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: beside ? .infinity : 180, alignment: beside ? .topLeading : .leading)
        .padding()
        .background(Theme.card, ignoresSafeAreaEdges: beside ? .horizontal : .all)
        .overlay(alignment: beside ? .leading : .top) {
            // Divider takes the enclosing stack's axis: draw the side rule explicitly.
            if beside { Rectangle().fill(Theme.border).frame(width: 1) } else { Divider() }
        }
    }
}

/// "Type instead": the answer goes to Marina as text, like the web's fallback.
private struct TypedAnswerBar: View {
    let enabled: Bool
    let onSend: (String) -> Bool
    @State private var text = ""
    @FocusState private var focused: Bool

    private static let maxCharacters = 2000

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField("tools.mockInterview.call.typeLabel", text: $text, prompt: Text("tools.mockInterview.call.typePlaceholder").foregroundStyle(Theme.mutedForeground), axis: .vertical)
                .lineLimit(1...4)
                .focused($focused)
                .padding(.vertical, 10)
                .fieldStyle()
                .onChange(of: text) { _, value in
                    if value.count > Self.maxCharacters { text = String(value.prefix(Self.maxCharacters)) }
                }
                .accessibilityIdentifier("interview.typedField")
            Button(action: send) {
                Image(systemName: "arrow.up")
                    .font(.headline)
                    .foregroundStyle(Theme.accentForeground)
                    .frame(width: Theme.controlHeight, height: Theme.controlHeight)
                    .background(Theme.accent, in: Circle())
            }
            .disabled(!enabled || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityLabel(Text("tools.mockInterview.call.send"))
            .accessibilityIdentifier("interview.send")
        }
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(Theme.card)
        .overlay(alignment: .top) { Divider() }
        .onAppear { focused = true }
    }

    private func send() {
        if onSend(text) { text = "" }
    }
}
