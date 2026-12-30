import AuthenticationServices
import SwiftUI

/// Signed-out flow: login / sign up, the 6-digit email code, password reset.
/// Mirrors app/src/components/auth/auth-form.tsx and auth/reset-password.
struct AuthFlowView: View {
    enum Route: Hashable {
        case verify(PendingSignUp)
        case reset(email: String)
    }

    /// What the code screen needs to verify, and to resend the code.
    struct PendingSignUp: Hashable {
        var name: String
        var email: String
        var password: String
    }

    #if DEBUG
    @State private var path: [Route] = UITestRoute.current?.authPath ?? []
    #else
    @State private var path: [Route] = []
    #endif

    var body: some View {
        NavigationStack(path: $path) {
            LoginView { path.append($0) }
                .navigationDestination(for: Route.self) { route in
                    switch route {
                    case .verify(let pending): CodeEntryView(pending: pending)
                    case .reset(let email): ResetPasswordView(initialEmail: email)
                    }
                }
        }
    }
}

/// One height for the sign-in provider buttons: 44 pt, growing with the text size.
private struct ProviderButtonHeight: ViewModifier {
    @ScaledMetric(relativeTo: .body) private var height: CGFloat = Theme.controlHeight

    func body(content: Content) -> some View {
        content.frame(height: max(Theme.controlHeight, height))
    }
}

/// Runs an auth step with the shared busy / error state of the auth screens. While a
/// step runs every button waits, but only the one that started it shows progress.
@MainActor
@Observable
final class AuthFormState {
    /// What started an auth step: the screen's own button, Apple, or a web provider.
    enum Trigger: Hashable {
        case primary
        case apple
        case oauth(OAuthProvider)
    }

    private(set) var running: Trigger?
    var errorKey: String?

    var isSubmitting: Bool { running != nil }

    func isRunning(_ trigger: Trigger) -> Bool { running == trigger }

    func run(_ trigger: Trigger = .primary, _ action: @escaping () async throws -> Void) async {
        running = trigger
        errorKey = nil
        defer { running = nil }
        do {
            try await action()
        } catch {
            let authError = AuthError.from(error)
            errorKey = authError == .cancelled ? nil : authError.messageKey
        }
    }
}

struct LoginView: View {
    enum Mode { case login, signup }

    @Environment(AppEnvironment.self) private var app
    @Environment(\.colorScheme) private var colorScheme
    let navigate: (AuthFlowView.Route) -> Void

    @State private var mode = Mode.login
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""
    @State private var form = AuthFormState()
    @FocusState private var focused: Field?

    private enum Field { case name, email, password }

    private var canSubmit: Bool {
        !email.trimmingCharacters(in: .whitespaces).isEmpty && !password.isEmpty
            && (mode == .login || !name.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Wordmark(size: 30)
                    .padding(.top, 24)
                Text(mode == .login ? LocalizedStringKey("auth.login.title") : LocalizedStringKey("auth.signup.title"))
                    .ttFont(.largeTitle)
                    .accessibilityAddTraits(.isHeader)

                VStack(spacing: 10) {
                    if app.config.appleSignInEnabled {
                        appleButton
                    }
                    googleButton
                    if app.config.linkedInAuthEnabled {
                        oauthButton(.linkedin, key: "auth.oauth.linkedin", symbol: "person.crop.square.fill")
                    }
                }
                // Apple's button cannot wrap its title: the provider buttons stop growing at
                // AX1 and share one height, so Apple's is never smaller than the others (HIG).
                .dynamicTypeSize(...DynamicTypeSize.accessibility1)

                HStack {
                    Rectangle().fill(Theme.border).frame(height: 1)
                    Text("auth.oauth.divider").ttFont(.caption).foregroundStyle(Theme.mutedForeground)
                    Rectangle().fill(Theme.border).frame(height: 1)
                }

                VStack(alignment: .leading, spacing: 14) {
                    if mode == .signup {
                        LabeledField("auth.signup.nameLabel") {
                            TextField("app.auth.namePlaceholder", text: $name, prompt: Text("app.auth.namePlaceholder").foregroundStyle(Theme.mutedForeground))
                                .textContentType(.name)
                                .focused($focused, equals: .name)
                                .submitLabel(.next)
                                .onSubmit { focused = .email }
                                .accessibilityIdentifier("login.name")
                        }
                    }
                    LabeledField("auth.login.emailLabel") {
                        // Verbatim: a localized key would turn the address into a blue link.
                        TextField("auth.login.emailLabel", text: $email, prompt: Text(verbatim: String(localized: "auth.login.emailPlaceholder")).foregroundStyle(Theme.mutedForeground))
                            .textContentType(.emailAddress)
                            .keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .focused($focused, equals: .email)
                            .submitLabel(.next)
                            .onSubmit { focused = .password }
                            .accessibilityIdentifier("login.email")
                    }
                    LabeledField("auth.login.passwordLabel") {
                        SecureField(passwordPlaceholder, text: $password, prompt: Text(passwordPlaceholder).foregroundStyle(Theme.mutedForeground))
                            .textContentType(passwordContentType)
                            .focused($focused, equals: .password)
                            .submitLabel(.go)
                            .onSubmit(submit)
                            .accessibilityIdentifier("login.password")
                    }
                    if mode == .login {
                        Button("auth.login.forgotPassword") { navigate(.reset(email: email)) }
                            .ttFont(.subheadlineBold)
                            .linkButton()
                            .accessibilityIdentifier("login.forgot")
                    }
                }

                if let errorKey = form.errorKey {
                    ErrorText(key: errorKey)
                }

                Button(action: submit) {
                    if form.isRunning(.primary) {
                        Text(mode == .login ? LocalizedStringKey("auth.login.submitting") : LocalizedStringKey("auth.signup.submitting"))
                    } else {
                        Text(mode == .login ? LocalizedStringKey("auth.login.submit") : LocalizedStringKey("auth.signup.submit"))
                    }
                }
                .buttonStyle(.primary)
                .disabled(!canSubmit || form.isSubmitting)
                .accessibilityIdentifier("login.submit")

                HStack(spacing: 4) {
                    Text(mode == .login ? LocalizedStringKey("auth.login.noAccount") : LocalizedStringKey("auth.signup.hasAccount"))
                        .foregroundStyle(Theme.mutedForeground)
                    Button {
                        withAnimation(.smooth) { mode = mode == .login ? .signup : .login }
                        form.errorKey = nil
                    } label: {
                        Text(mode == .login ? LocalizedStringKey("auth.login.signupLink") : LocalizedStringKey("auth.signup.loginLink"))
                            .ttFont(.subheadlineBold)
                    }
                    .linkButton()
                    .accessibilityIdentifier("login.modeToggle")
                }
                .ttFont(.subheadline)
                .frame(maxWidth: .infinity)
            }
            .padding(20)
            .readableWidth()
        }
        .scrollDismissesKeyboard(.interactively)
        .screenBackground()
        .toolbar(.hidden, for: .navigationBar)
    }

    private var passwordPlaceholder: LocalizedStringKey {
        mode == .login ? "app.auth.passwordPlaceholder" : "app.auth.newPasswordPlaceholder"
    }

    /// UI tests avoid the strong-password sheet, which would cover the field.
    private var passwordContentType: UITextContentType {
        if app.isMock { return .password }
        return mode == .signup ? .newPassword : .password
    }

    /// Sign in with Apple (App Review 4.8: offered next to Google), above the other providers.
    /// Apple's own button; black on light, white on dark.
    private var appleButton: some View {
        let type: ASAuthorizationAppleIDButton.ButtonType = mode == .login ? .signIn : .signUp
        let style: ASAuthorizationAppleIDButton.Style = colorScheme == .dark ? .white : .black
        return AppleIDButton(type: type, style: style) {
            Task { await form.run(.apple) { try await app.session.signInWithApple() } }
        }
        .id("\(type.rawValue)-\(style.rawValue)")
        .frame(maxWidth: .infinity)
        .modifier(ProviderButtonHeight())
        .disabled(form.isSubmitting)
        .accessibilityIdentifier("login.apple")
    }

    /// Google's button as its branding guidelines ask: the colour "G" from Google's
    /// assets at its fixed 20 pt, on Google's white (dark: #131314) button.
    private var googleButton: some View {
        Button {
            Task { await form.run(.oauth(.google)) { try await app.session.signIn(with: .google) } }
        } label: {
            Text("auth.oauth.google")
        }
        .buttonStyle(GoogleSignInButtonStyle())
        .disabled(form.isSubmitting)
        .accessibilityIdentifier("login.google")
    }

    private func oauthButton(_ provider: OAuthProvider, key: LocalizedStringKey, symbol: String) -> some View {
        Button {
            Task { await form.run(.oauth(provider)) { try await app.session.signIn(with: provider) } }
        } label: {
            Label(key, systemImage: symbol)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .buttonStyle(.outline)
        .disabled(form.isSubmitting)
        .accessibilityIdentifier("login.\(provider.rawValue)")
    }

    private func submit() {
        guard canSubmit, !form.isSubmitting else { return }
        focused = nil
        let pending = AuthFlowView.PendingSignUp(name: name, email: email, password: password)
        let mode = mode
        Task {
            await form.run {
                let outcome: ConvexAuthClient.PasswordOutcome
                if mode == .login {
                    outcome = try await app.session.signIn(email: pending.email, password: pending.password)
                } else {
                    outcome = try await app.session.signUp(name: pending.name, email: pending.email, password: pending.password)
                }
                if outcome == .needsVerification { navigate(.verify(pending)) }
            }
        }
    }
}

/// Sign in with Google, custom button per developers.google.com/identity/branding-guidelines
/// (iOS, light / dark themes): fill, 1 pt stroke and text colours are Google's; the "G"
/// is the official asset (`GoogleG`, cropped from Google's sign-in bundle), 20 pt,
/// 12 pt before the text.
struct GoogleSignInButtonStyle: ButtonStyle {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let dark = colorScheme == .dark
        let text = dark ? Color(white: 0xE3 / 255) : Color(white: 0x1F / 255)
        let fill = dark ? Color(red: 0x13 / 255, green: 0x13 / 255, blue: 0x14 / 255) : .white
        let stroke = dark ? Color(red: 0x8E / 255, green: 0x91 / 255, blue: 0x8F / 255) : Color(red: 0x74 / 255, green: 0x77 / 255, blue: 0x75 / 255)
        let shape = RoundedRectangle(cornerRadius: Theme.radius, style: .continuous)
        return HStack(spacing: 12) {
            Image("GoogleG")
                .resizable()
                .frame(width: 20, height: 20)
                .accessibilityHidden(true)
            configuration.label
                .ttFont(.bodyBold)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity)
        .modifier(ProviderButtonHeight())
        .padding(.horizontal, 16)
        .foregroundStyle(text)
        .background(fill, in: shape)
        .overlay(shape.fill(text.opacity(configuration.isPressed ? 0.12 : 0)))
        .overlay(shape.strokeBorder(stroke, lineWidth: 1))
        .opacity(isEnabled ? 1 : 0.5)
    }
}

/// `ASAuthorizationAppleIDButton`, Apple's Sign in with Apple button, whose tap runs
/// `AuthSession.signInWithApple` (nonce, mock backend) instead of SwiftUI's
/// `SignInWithAppleButton`, which always starts its own request. Type and style are
/// fixed when the button is made: give it an `.id` built from both.
struct AppleIDButton: UIViewRepresentable {
    let type: ASAuthorizationAppleIDButton.ButtonType
    let style: ASAuthorizationAppleIDButton.Style
    let action: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(action: action) }

    func makeUIView(context: Context) -> ASAuthorizationAppleIDButton {
        let button = ASAuthorizationAppleIDButton(authorizationButtonType: type, authorizationButtonStyle: style)
        button.cornerRadius = Theme.radius
        button.addTarget(context.coordinator, action: #selector(Coordinator.tapped), for: .touchUpInside)
        return button
    }

    func updateUIView(_ button: ASAuthorizationAppleIDButton, context: Context) {
        context.coordinator.action = action
        button.isEnabled = context.environment.isEnabled
    }

    final class Coordinator: NSObject {
        var action: () -> Void
        init(action: @escaping () -> Void) { self.action = action }
        @objc func tapped() { action() }
    }
}

/// A field with its label above (web form layout).
struct LabeledField<Content: View>: View {
    let label: LocalizedStringKey
    let content: Content

    init(_ label: LocalizedStringKey, @ViewBuilder content: () -> Content) {
        self.label = label
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).ttFont(.subheadlineBold)
            content.fieldStyle()
        }
    }
}

#Preview {
    AuthFlowView().environment(AppEnvironment.mock(signedIn: false))
}
