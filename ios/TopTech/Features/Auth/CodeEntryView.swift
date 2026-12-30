import SwiftUI

/// The 6-digit code Convex Auth emails after sign up (`flow: email-verification`).
struct CodeEntryView: View {
    @Environment(AppEnvironment.self) private var app
    let pending: AuthFlowView.PendingSignUp

    @State private var code = ""
    @State private var form = AuthFormState()
    @State private var resent = false
    @State private var cooldown = 0
    @FocusState private var focused: Bool

    static let codeLength = 6
    static let resendCooldown = 30

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("auth.verifyEmail.title").ttFont(.largeTitle).accessibilityAddTraits(.isHeader)
                    Text("auth.verifyEmail.subtitle \(pending.email)")
                        .ttFont(.body)
                        .foregroundStyle(Theme.mutedForeground)
                }

                LabeledField("auth.verifyEmail.codeLabel") {
                    CodeField(code: $code, length: Self.codeLength)
                        .focused($focused)
                }

                if let errorKey = form.errorKey {
                    ErrorText(key: errorKey)
                } else if resent {
                    Label("auth.verifyEmail.resent", systemImage: "checkmark.circle.fill")
                        .ttFont(.footnote)
                        .foregroundStyle(Theme.success)
                }

                Button(action: verify) {
                    Text(form.isSubmitting ? LocalizedStringKey("auth.verifyEmail.submitting") : LocalizedStringKey("auth.verifyEmail.submit"))
                }
                .buttonStyle(.primary)
                .disabled(code.count != Self.codeLength || form.isSubmitting)
                .accessibilityIdentifier("code.submit")

                Button(action: resend) {
                    if cooldown > 0 {
                        Text("auth.verifyEmail.resendIn \(cooldown)")
                    } else {
                        Text("auth.verifyEmail.resend")
                    }
                }
                .buttonStyle(.outline)
                .disabled(cooldown > 0 || form.isSubmitting)
            }
            .padding(20)
            .readableWidth()
        }
        .screenBackground()
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { focused = true }
        .onChange(of: code) {
            if code.count == Self.codeLength { verify() }
        }
    }

    private func verify() {
        guard code.count == Self.codeLength, !form.isSubmitting else { return }
        let code = code
        Task {
            await form.run { try await app.session.verifyEmail(email: pending.email, code: code) }
        }
    }

    private func resend() {
        resent = false
        Task {
            await form.run { try await app.session.resendCode(name: pending.name, email: pending.email, password: pending.password) }
            resent = form.errorKey == nil
            cooldown = Self.resendCooldown
            while cooldown > 0 {
                try? await Task.sleep(for: .seconds(1))
                cooldown -= 1
            }
        }
    }
}

/// Digits-only code input with one-time-code autofill.
struct CodeField: View {
    @Binding var code: String
    let length: Int

    var body: some View {
        TextField("auth.verifyEmail.codeLabel", text: $code, prompt: Text(verbatim: ""))
            .textContentType(.oneTimeCode)
            .keyboardType(.numberPad)
            .font(Typography.font(size: 24, weight: .bold, relativeTo: .title2))
            .tracking(6)
            .onChange(of: code) {
                let digits = String(code.filter(\.isNumber).prefix(length))
                if digits != code { code = digits }
            }
            .accessibilityIdentifier("code.field")
    }
}
