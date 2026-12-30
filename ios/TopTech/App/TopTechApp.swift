import SwiftUI

@main
struct TopTechApp: App {
    @State private var environment = AppEnvironment.makeForLaunch()

    init() {
        Typography.applyAppearance()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(environment)
                .tint(Theme.accentLink)
                .preferredColorScheme(LaunchOptions.forcedColorScheme)
        }
    }
}

/// Auth gate: splash while the stored session is checked, the sign-in flow when
/// signed out, the tabs when signed in.
struct RootView: View {
    @Environment(AppEnvironment.self) private var app

    var body: some View {
        Group {
            switch app.session.state {
            case .loading:
                SplashView()
            case .signedOut:
                AuthFlowView()
                    .transition(.opacity)
            case .signedIn:
                MainTabView()
                    .transition(.opacity)
            }
        }
        .animation(.smooth, value: app.session.state)
        .task { await app.start() }
        #if DEBUG
        .task { UITestRoute.applyTraitOverrides() }
        #endif
    }
}

private struct SplashView: View {
    var body: some View {
        VStack(spacing: 16) {
            Wordmark(size: 34)
            ProgressView()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .screenBackground()
    }
}

/// The four tabs. Feature agents add screens inside each tab's NavigationStack.
struct MainTabView: View {
    enum Tab: Hashable {
        case home, tools, applications, profile
    }

    #if DEBUG
    @State private var tab = UITestRoute.current?.tab ?? Tab.home
    #else
    @State private var tab = Tab.home
    #endif

    var body: some View {
        TabView(selection: $tab) {
            HomeView()
                .modifier(TabBarClearance())
                .tabItem { Label("app.tabs.home", systemImage: "house") }
                .tag(Tab.home)
                .accessibilityIdentifier("tab.home")
            ToolsView()
                .modifier(TabBarClearance())
                .tabItem { Label("shell.bottomNav.tools", systemImage: "square.grid.2x2") }
                .tag(Tab.tools)
                .accessibilityIdentifier("tab.tools")
            ApplicationsView()
                .modifier(TabBarClearance())
                .tabItem { Label("shell.bottomNav.applications", systemImage: "briefcase") }
                .tag(Tab.applications)
                .accessibilityIdentifier("tab.applications")
            ProfileView()
                .modifier(TabBarClearance())
                .tabItem { Label("shell.bottomNav.profile", systemImage: "person.crop.circle") }
                .tag(Tab.profile)
                .accessibilityIdentifier("tab.profile")
        }
        #if DEBUG
        .onAppear { UITestRoute.applyTraitOverrides() }
        #endif
    }
}

/// In landscape the floating tab bar sits higher than the safe area it reports, so the end
/// of a scrolled screen ended under it: give the content that extra room.
private struct TabBarClearance: ViewModifier {
    @Environment(\.verticalSizeClass) private var verticalSizeClass

    func body(content: Content) -> some View {
        content.safeAreaPadding(.bottom, verticalSizeClass == .compact ? 24 : 0)
    }
}

#Preview("Signed in") {
    RootView().environment(AppEnvironment.mock(signedIn: true))
}

#Preview("Signed out") {
    RootView().environment(AppEnvironment.mock(signedIn: false))
}
