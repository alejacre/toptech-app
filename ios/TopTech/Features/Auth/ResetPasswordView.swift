import SwiftUI

/// Password reset: email → code + new password (`flow: reset`, then
/// `reset-verification`, which also signs the user in).
struct ResetPasswordView: View {
    @Environment(AppEnvironment.self) private var app

    @State private var email: String
    @State private var codeSent = false
    @State private var code = ""
    @State private var newPassword = ""
    @State private var form = AuthFormState()

    init(initialEmail: String) {
        _email = State(initialValue: initialEmail)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("auth.resetPassword.title").ttFont(.largeTitle).accessibilityAddTraits(.isHeader)
                    if codeSent {
                        Text("auth.verifyEmail.subtitle \(email)").ttFont(.body).foregroundStyle(Theme.mutedForeground)
                    }
                }

                if codeSent {
                    LabeledField("auth.resetPassword.codeLabel") {
                        CodeField(code: $code, length: CodeEntryView.codeLength)
                    }
                    LabeledField("auth.resetPassword.newPasswordLabel") {
                        SecureField("app.auth.newPasswordPlaceholder", text: $newPassword, prompt: Text("app.auth.newPasswordPlaceholder").foregroundStyle(Theme.mutedForeground))
                            .textContentType(app.isMock ? .password : .newPassword)
                            .accessibilityIdentifier("reset.newPassword")
                    }
                } else {
                    LabeledField("auth.resetPassword.emailLabel") {
                        TextField("auth.resetPassword.emailLabel", text: $email, prompt: Text(verbatim: String(localized: "auth.resetPassword.emailPlaceholder")).foregroundStyle(Theme.mutedForeground))
                            .textContentType(.emailAddress)
                            .keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .accessibilityIdentifier("reset.email")
                    }
                }

                if let errorKey = form.errorKey {
                    ErrorText(key: errorKey)
                }

                Button(action: submit) {
                    if codeSent {
                        Text(form.isSubmitting ? LocalizedStringKey("auth.resetPassword.resetSubmitting") : LocalizedStringKey("auth.resetPassword.resetSubmit"))
                    } else {
                        Text(form.isSubmitting ? LocalizedStringKey("auth.resetPassword.submitting") : LocalizedStringKey("auth.resetPassword.submit"))
                    }
                }
                .buttonStyle(.primary)
                .disabled(!canSubmit || form.isSubmitting)
                .accessibilityIdentifier("reset.submit")
            }
            .padding(20)
            .readableWidth()
        }
        .screenBackground()
        .navigationBarTitleDisplayMode(.inline)
    }

    private var canSubmit: Bool {
        if codeSent { return code.count == CodeEntryView.codeLength && !newPassword.isEmpty }
        return !email.trimmingCharacters(in: .whitespaces).isEmpty
    }

    private func submit() {
        guard canSubmit else { return }
        let (email, code, newPassword, codeSent) = (email, code, newPassword, codeSent)
        Task {
            await form.run {
                if codeSent {
                    // Signs in on success: RootView switches to the tabs.
                    try await app.session.resetPassword(email: email, code: code, newPassword: newPassword)
                } else {
                    try await app.session.requestPasswordReset(email: email)
                }
            }
            if !codeSent && form.errorKey == nil { self.codeSent = true }
        }
    }
}
