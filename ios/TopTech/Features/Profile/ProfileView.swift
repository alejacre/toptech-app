import PhotosUI
import SwiftUI

/// Perfil: photo, name and email, personal data (`users.updateProfile`), what the plan leaves of
/// CV Roast and Mock Interview, language, sign out and account deletion.
/// Plans are sold on the web only: App Store rules forbid prices, purchase
/// buttons or links to buy anywhere in the app.
struct ProfileView: View {
    @Environment(AppEnvironment.self) private var app
    @Environment(\.openURL) private var openURL
    @State private var user = LiveQuery<CurrentUser?>()
    @State private var plan = LiveQuery<Entitlements>()
    @State private var photo = LiveQuery<URL?>()
    @State private var reload = 0
    @State private var signingOut = false
    @State private var deletingAccount = false

    private var currentUser: CurrentUser? { user.value ?? nil }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if let currentUser {
                        ProfileHeader(user: currentUser, photoURL: photo.value ?? nil)
                    } else if user.error != nil {
                        LoadErrorView { reload += 1 }
                    } else {
                        SkeletonBlock(height: 72)
                    }
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))

                if let currentUser {
                    PersonalInfoSection(user: currentUser)
                }

                if let plan = plan.value {
                    Section {
                        ForEach([Tool.cvRoast, .mockInterview]) { tool in
                            LabeledContent {
                                RemainingLabel(tool: tool, plan: plan).ttFont(.subheadline)
                            } label: {
                                Text(tool.nameKey)
                            }
                            .accessibilityIdentifier("profile.remaining.\(tool.rawValue)")
                        }
                    } header: {
                        Text(PlanName.key(for: plan))
                    }
                    .listRowBackground(Theme.card)
                }

                Section {
                    Button {
                        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                    } label: {
                        LabeledContent {
                            HStack(spacing: 6) {
                                Text(verbatim: AppLanguage.current.nativeName)
                                Image(systemName: "arrow.up.forward").symbolFont(.footnote).accessibilityHidden(true)
                            }
                            .foregroundStyle(Theme.mutedForeground)
                        } label: {
                            Text("nav.language.label").foregroundStyle(Theme.foreground)
                        }
                    }
                    .accessibilityHint(Text("app.interview.openSettings"))
                    .accessibilityIdentifier("profile.language")
                }
                .listRowBackground(Theme.card)

                Section {
                    Button(role: .destructive) {
                        signingOut = true
                        Task {
                            await app.session.signOut()
                            signingOut = false
                        }
                    } label: {
                        Text("nav.logout")
                    }
                    .disabled(signingOut)
                    .accessibilityIdentifier("profile.signOut")
                }
                .listRowBackground(Theme.card)

                Section {
                    Button("pages.profile.accountData.delete.button", role: .destructive) { deletingAccount = true }
                        .accessibilityIdentifier("profile.deleteAccount")
                }
                .listRowBackground(Theme.card)
            }
            .ttFont(.body)
            .scrollContentBackground(.hidden)
            .screenBackground()
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .top) { OfflineBanner().padding(.horizontal) }
            .refreshable { reload += 1 }
            .navigationTitle("nav.profile")
            .navigationDestination(isPresented: $deletingAccount) {
                AccountDeletionView(email: currentUser?.email)
            }
        }
        .task(id: reload) { await user.run(app.backend.currentUser()) }
        .task(id: reload) { await plan.run(app.backend.entitlements()) }
        .task(id: reload) { await photo.run(app.backend.profileImageURL()) }
    }
}

/// Photo, name and email; tapping the photo picks a new one.
private struct ProfileHeader: View {
    let user: CurrentUser
    let photoURL: URL?
    @Environment(AppEnvironment.self) private var app
    @State private var item: PhotosPickerItem?
    @State private var uploading = false
    @State private var failed = false
    @Environment(\.dynamicTypeSize) private var typeSize
    /// Grows with the text (capped) so the initial and the camera badge stay in proportion.
    @ScaledMetric(relativeTo: .title) private var avatarSize: CGFloat = 72

    var body: some View {
        // At accessibility sizes the name and email go under the photo, with the full width.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
            : AnyLayout(HStackLayout(spacing: 16))
        VStack(alignment: .leading, spacing: 8) {
            layout {
                PhotosPicker(selection: $item, matching: .images, photoLibrary: .shared()) {
                    avatar
                        .overlay(alignment: .bottomTrailing) {
                            Image(systemName: uploading ? "arrow.up.circle.fill" : "camera.circle.fill")
                                .font(.title3)
                                // The badge is a corner mark: it stops growing before it covers the photo.
                                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                                .symbolRenderingMode(.palette)
                                .foregroundStyle(Theme.accentForeground, Theme.accent)
                                .background(Circle().fill(Theme.background))
                                .symbolEffect(.pulse, isActive: uploading)
                        }
                }
                .buttonStyle(.plain)
                .disabled(uploading)
                .accessibilityLabel(Text("common.aria.changeAvatar"))
                .accessibilityIdentifier("profile.photo")

                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: user.name ?? user.displayName).ttFont(.title3)
                    if let email = user.email {
                        // An address has no word breaks: shrink it onto one line rather than split it.
                        Text(verbatim: email).ttFont(.subheadline).foregroundStyle(Theme.mutedForeground)
                            .lineLimit(1)
                            .minimumScaleFactor(0.5)
                    }
                }
            }
            if failed {
                ErrorText(key: "app.profile.photoError")
            }
        }
        .padding(.vertical, 4)
        .onChange(of: item) { _, picked in
            guard let picked else { return }
            Task { await upload(picked) }
        }
    }

    @ViewBuilder private var avatar: some View {
        let url = photoURL ?? user.image.flatMap(URL.init(string:))
        Group {
            if let url {
                AsyncImage(url: url) { phase in
                    if let image = phase.image {
                        image.resizable().scaledToFill()
                    } else {
                        initial
                    }
                }
            } else {
                initial
            }
        }
        .frame(width: min(avatarSize, 120), height: min(avatarSize, 120))
        .clipShape(Circle())
        .accessibilityHidden(true)
    }

    private var initial: some View {
        Text(String(user.displayName.prefix(1)).uppercased())
            .ttFont(.title)
            .foregroundStyle(Theme.foreground)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.muted)
    }

    private func upload(_ picked: PhotosPickerItem) async {
        uploading = true
        failed = false
        defer {
            uploading = false
            item = nil
        }
        guard let data = try? await picked.loadTransferable(type: Data.self), let jpeg = ProfilePhoto.jpeg(from: data) else {
            failed = true
            return
        }
        do {
            try await app.backend.uploadProfileImage(jpeg, contentType: "image/jpeg")
        } catch {
            failed = true
        }
    }
}

/// Shrinks a picked photo to a square-ish JPEG well under the server's 5 MB.
enum ProfilePhoto {
    static let maxSide: CGFloat = 1024
    static let maxBytes = 5 * 1024 * 1024

    static func jpeg(from data: Data) -> Data? {
        guard let image = UIImage(data: data) else { return nil }
        let scale = min(1, maxSide / max(image.size.width, image.size.height))
        let size = CGSize(width: (image.size.width * scale).rounded(), height: (image.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        guard let jpeg = resized.jpegData(compressionQuality: 0.85), jpeg.count <= maxBytes else { return nil }
        return jpeg
    }
}

/// "Datos personales" (personal-info-form.tsx): name and phone; the read-only email is in the header.
private struct PersonalInfoSection: View {
    let user: CurrentUser
    @Environment(AppEnvironment.self) private var app
    @State private var name = ""
    @State private var phone = ""
    @State private var state: SaveState = .idle
    @State private var synced: UserID?

    private enum SaveState { case idle, saving, saved, error }

    private var changed: Bool {
        name.trimmingCharacters(in: .whitespaces) != (user.name ?? "") || phone.trimmingCharacters(in: .whitespaces) != (user.phone ?? "")
    }

    var body: some View {
        Section {
            // Labelled rows: a placeholder alone disappears while typing.
            LabeledContent {
                TextField("pages.profile.fields.name", text: $name, prompt: Text("pages.profile.fields.namePlaceholder").foregroundStyle(Theme.mutedForeground))
                    .multilineTextAlignment(.trailing)
                    .textContentType(.name)
                    .accessibilityLabel(Text("pages.profile.fields.name"))
                    .accessibilityIdentifier("profile.name")
            } label: {
                Text("pages.profile.fields.name")
            }
            LabeledContent {
                TextField("pages.profile.fields.phone", text: $phone, prompt: Text("pages.profile.fields.phonePlaceholder").foregroundStyle(Theme.mutedForeground))
                    .multilineTextAlignment(.trailing)
                    .keyboardType(.phonePad)
                    .textContentType(.telephoneNumber)
                    .accessibilityLabel(Text("pages.profile.fields.phone"))
                    .accessibilityIdentifier("profile.phone")
            } label: {
                Text("pages.profile.fields.phone")
            }
            Button {
                Task { await save() }
            } label: {
                HStack {
                    Spacer()
                    Text(stateKey).ttFont(.bodyBold)
                    Spacer()
                }
            }
            .disabled(!changed || state == .saving)
            .accessibilityIdentifier("profile.save")
            if state == .error {
                ErrorText(key: "pages.profile.error")
            }
        } header: {
            Text("pages.profile.personalInfo.title")
        }
        .listRowBackground(Theme.card)
        .onAppear(perform: sync)
        .onChange(of: user) { _, _ in if state != .saving { sync() } }
        .sensoryFeedback(.success, trigger: state == .saved)
    }

    private var stateKey: LocalizedStringKey {
        switch state {
        case .saving: "pages.profile.saving"
        case .saved: "pages.profile.saved"
        case .idle, .error: "pages.profile.save"
        }
    }

    /// Mirrors the server values, but never overwrites what the user is typing.
    private func sync() {
        guard synced != user.id || !changed else { return }
        synced = user.id
        name = user.name ?? ""
        phone = user.phone ?? ""
    }

    private func save() async {
        state = .saving
        let trimmedName = name.trimmingCharacters(in: .whitespaces)
        let trimmedPhone = phone.trimmingCharacters(in: .whitespaces)
        do {
            // Like the web: an emptied field is left as it was (`name || undefined`).
            try await app.backend.updateProfile(ProfileUpdate(
                name: trimmedName.isEmpty ? nil : trimmedName,
                phone: trimmedPhone.isEmpty ? nil : trimmedPhone
            ))
            state = .saved
            try? await Task.sleep(for: .seconds(2))
            if state == .saved { state = .idle }
        } catch {
            state = .error
        }
    }
}

#Preview {
    ProfileView().environment(AppEnvironment.mock(signedIn: true))
}
