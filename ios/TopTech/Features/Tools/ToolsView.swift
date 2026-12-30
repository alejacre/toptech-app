import SwiftUI

/// Herramientas: the web sidebar's tools in its order, each with what the plan
/// leaves (`billing.getMyEntitlements`).
struct ToolsView: View {
    @Environment(AppEnvironment.self) private var app
    @State private var plan = LiveQuery<Entitlements>()
    @State private var reload = 0
    #if DEBUG
    @State private var path = UITestRoute.current?.toolsPath ?? NavigationPath()
    #else
    @State private var path = NavigationPath()
    #endif

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    OfflineBanner()
                    if plan.error != nil && plan.value == nil {
                        LoadErrorView { reload += 1 }
                    }
                    VStack(spacing: 0) {
                        ForEach(Tool.available) { tool in
                            if tool != Tool.available.first { Divider().overlay(Theme.border) }
                            NavigationLink(value: tool) {
                                ToolRow(tool: tool, plan: plan.value)
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("tool.\(tool.rawValue)")
                        }
                    }
                    .padding(.horizontal, 16)
                    .card(padding: 0)
                }
                .padding()
                .readableWidth()
            }
            .refreshable { reload += 1 }
            .screenBackground()
            .navigationTitle("nav.links.tools")
            .navigationDestination(for: Tool.self) { ToolDetailView(tool: $0) }
        }
        .task(id: reload) { await plan.run(app.backend.entitlements()) }
    }
}

/// The plan's name. Never prices or purchase links (App Store).
enum PlanName {
    static func key(for plan: Entitlements) -> LocalizedStringKey {
        switch plan.planFamily {
        case .free: "pages.profile.billing.planNames.free"
        case .basic: "app.plan.basic"
        case .pro: "pages.profile.billing.planNames.pro_3m_150"
        case .elite: "pages.profile.billing.planNames.elite_3m_500"
        case .followUp: "pages.profile.billing.planNames.followup_monthly_1999"
        case .other: "app.plan.label"
        }
    }
}

/// Uses or minutes left of one tool, or the neutral "not in your plan" note.
struct RemainingLabel: View {
    let tool: Tool
    let plan: Entitlements

    var body: some View {
        let minutes = tool.feature == .mockInterview
        switch plan.access(tool.feature) {
        case .unmetered:
            EmptyView()
        case .unlimited:
            Text("shell.plan.unlimited").foregroundStyle(Theme.mutedForeground)
        case .remaining(let count):
            Group {
                if minutes {
                    Text("shell.plan.remainingMinutes \(count)")
                } else {
                    Text("shell.plan.remaining \(count)")
                }
            }
            .foregroundStyle(Theme.mutedForeground)
        case .exhausted:
            Label(minutes ? LocalizedStringKey("shell.plan.exhaustedMinutes") : LocalizedStringKey("shell.plan.exhausted"), systemImage: "lock.fill")
                .foregroundStyle(Theme.mutedForeground)
        case .notIncluded:
            Label("app.plan.notIncludedShort", systemImage: "lock.fill")
                .foregroundStyle(Theme.mutedForeground)
        }
    }
}

private struct ToolRow: View {
    let tool: Tool
    let plan: Entitlements?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: 14) {
            // At accessibility sizes the text gets the whole width.
            if !typeSize.isAccessibilitySize {
                Image(systemName: tool.symbol)
                    .font(.title3)
                    .foregroundStyle(Theme.foreground)
                    .scaledWidth(28, relativeTo: .title3)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(tool.nameKey).ttFont(.headline).foregroundStyle(Theme.foreground)
                Text(tool.subtitleKey)
                    .ttFont(.subheadline)
                    .foregroundStyle(Theme.mutedForeground)
                Group {
                    if let plan {
                        RemainingLabel(tool: tool, plan: plan)
                    } else {
                        // Keeps the row's height while the plan loads.
                        Text(verbatim: " ").accessibilityHidden(true)
                    }
                }
                .ttFont(.caption)
            }
            Spacer(minLength: 8)
            RowChevron()
        }
        .padding(.vertical, 14)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

#Preview {
    ToolsView().environment(AppEnvironment.mock(signedIn: true))
}
