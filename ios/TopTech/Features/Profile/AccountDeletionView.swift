import Observation
import SwiftUI

/// Self-service account deletion (App Store guideline 5.1.1(v)), the web's
/// account-data-controls.tsx over `POST /api/account/delete`. Pushed from Perfil, so the
/// last alert does not open over another modal. Two confirmations:
/// typing the email or ELIMINAR, then a last alert. On success the app signs out.
struct AccountDeletionView: View {
    let email: String?

    @Environment(AppEnvironment.self) private var app
    @State private var confirmation = ""
    @State private var finalCheck = false
    @State private var deletion = AccountDeletion()
    @FocusState private var focused: Bool

    private var deleting: Bool { deletion.isRunning }
    private var matches: Bool { AccountDeletionError.confirmationMatches(confirmation, email: email) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("pages.profile.accountData.delete.dialogDescription")
                    .ttFont(.subheadline)
                    .foregroundStyle(Theme.mutedForeground)
                    .fixedSize(horizontal: false, vertical: true)
                VStack(alignment: .leading, spacing: 8) {
                    Text("pages.profile.accountData.delete.confirmLabel").ttFont(.subheadlineBold)
                    TextField("", text: $confirmation, prompt: Text(verbatim: email ?? "ELIMINAR").foregroundStyle(Theme.mutedForeground))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.emailAddress)
                        .focused($focused)
                        .submitLabel(.done)
                        .fieldStyle()
                        .accessibilityLabel(Text("pages.profile.accountData.delete.confirmLabel"))
                        .accessibilityIdentifier("deleteAccount.confirmation")
                }
                if let error = deletion.error {
                    ErrorText(key: error.messageKey)
                    if case .organizationOwner(let organizations) = error, !organizations.isEmpty {
                        Text(verbatim: organizations.joined(separator: ", ")).ttFont(.footnote).foregroundStyle(Theme.destructive)
                    }
                }
                Button(role: .destructive) {
                    focused = false
                    finalCheck = true
                } label: {
                    HStack(spacing: 8) {
                        if deleting { ProgressView().tint(Theme.statusForeground) }
                        Text(deleting ? LocalizedStringKey("pages.profile.accountData.delete.deleting") : LocalizedStringKey("pages.profile.accountData.delete.confirm"))
                    }
                    .ttFont(.bodyBold)
                    .frame(maxWidth: .infinity, minHeight: Theme.controlHeight)
                    .foregroundStyle(Theme.statusForeground)
                    .background(Theme.destructive, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
                    .opacity(matches && !deleting ? 1 : 0.5)
                }
                .disabled(!matches || deleting)
                .accessibilityIdentifier("deleteAccount.confirm")
            }
            .padding()
            .readableWidth()
        }
        .screenBackground()
        .navigationTitle("pages.profile.accountData.delete.button")
        .navigationBarTitleDisplayMode(.inline)
        // No way out while the account is being deleted: the result shows on this screen.
        .navigationBarBackButtonHidden(deleting)
        .toolbar(deleting ? .hidden : .automatic, for: .tabBar)
        .alert("app.profile.delete.finalTitle", isPresented: $finalCheck) {
            Button("pages.profile.accountData.delete.confirm", role: .destructive) { Task { await delete() } }
            Button("pages.profile.accountData.delete.cancel", role: .cancel) {}
        } message: {
            Text("app.profile.delete.finalMessage")
        }
    }

    private func delete() async {
        if await deletion.run(confirmation: confirmation, webAPI: app.webAPI) {
            await app.session.signOut()
        }
    }
}

/// The deletion request: one at a time, and none after it succeeded.
@MainActor
@Observable
final class AccountDeletion {
    private(set) var isRunning = false
    private(set) var error: AccountDeletionError?

    /// True once the account is deleted (`isRunning` stays on until the sign out closes the screen).
    func run(confirmation: String, webAPI: WebAPIClient) async -> Bool {
        guard !isRunning else { return false }
        isRunning = true
        error = nil
        do {
            try await webAPI.deleteAccount(confirmation: confirmation.trimmingCharacters(in: .whitespacesAndNewlines))
            return true
        } catch {
            self.error = error as? AccountDeletionError ?? .failed
            isRunning = false
            return false
        }
    }
}

extension AccountDeletionError {
    /// `deleteErrorKey` of account-data-controls.tsx.
    var messageKey: String {
        switch self {
        case .mismatch: "pages.profile.accountData.delete.errors.mismatch"
        case .organizationOwner: "app.profile.delete.ownerError"
        case .billingUnavailable: "pages.profile.accountData.delete.errors.billing"
        case .failed: "pages.profile.accountData.delete.errors.generic"
        }
    }
}

#Preview {
    NavigationStack { AccountDeletionView(email: "ana@example.com") }.environment(AppEnvironment.mock(signedIn: true))
}
