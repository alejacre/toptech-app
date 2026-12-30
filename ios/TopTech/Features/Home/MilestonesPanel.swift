import SwiftUI

extension MilestoneProgress {
    /// The personal fallback milestones repeat the CV Roast and Brand Boost steps,
    /// so the panel only shows when a programme or cohort assigns its own
    /// (milestone-progress-panel.tsx `hasProgramMilestones`).
    var hasProgramMilestones: Bool { milestones.contains { $0.scope != "personal" } }
}

extension MilestoneProgress.Milestone {
    /// `getMilestoneActionHref`: CV milestones continue in CV Roast, LinkedIn ones in Brand Boost.
    var tool: Tool? {
        switch type {
        case "cv": .cvRoast
        case "linkedin": .brandBoost
        default: nil
        }
    }
}

/// "Hitos y objetivos" (src/components/dashboard/milestone-progress-panel.tsx), read only.
struct MilestonesPanel: View {
    let progress: MilestoneProgress
    let open: (JourneyDestination) -> Void

    var body: some View {
        let resolved = Int(progress.resolvedCount), total = Int(progress.totalCount)
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text("dashboard.milestones.title").ttFont(.headline).accessibilityAddTraits(.isHeader)
                Spacer()
                Text("dashboard.journey.progress \(resolved) \(total)")
                    .ttFont(.subheadline, monospacedDigit: true)
                    .foregroundStyle(Theme.mutedForeground)
            }
            ProgressView(value: progress.progressPercent, total: 100)
                .progressViewStyle(.meter)
                .accessibilityHidden(true)
            ForEach(progress.milestones) { milestone in
                if milestone.id != progress.milestones.first?.id { Divider().overlay(Theme.border) }
                if let tool = milestone.tool, tool.hasNativeScreen {
                    Button { open(.tool(tool)) } label: { MilestoneRow(milestone: milestone, showsChevron: true) }
                        .buttonStyle(.plain)
                } else {
                    MilestoneRow(milestone: milestone, showsChevron: false)
                }
            }
        }
        .card()
        .accessibilityIdentifier("home.milestones")
    }
}

private struct MilestoneRow: View {
    let milestone: MilestoneProgress.Milestone
    let showsChevron: Bool

    var body: some View {
        HStack(spacing: 12) {
            // Same symbols as the journey steps; VoiceOver reads the status in words.
            Image(systemName: symbol)
                .font(.title3)
                .foregroundStyle(tone)
                .scaledWidth(28, relativeTo: .title3)
                .accessibilityLabel(statusLabel)
                .accessibilityRemoveTraits(.isImage)
            VStack(alignment: .leading, spacing: 2) {
                title.ttFont(.body).foregroundStyle(Theme.foreground)
                if !milestone.required {
                    Text("dashboard.milestones.optional").ttFont(.caption).foregroundStyle(Theme.mutedForeground)
                }
                if let due = milestone.dueAt, !isDone {
                    let date = due.convexDate.formatted(date: .abbreviated, time: .omitted)
                    Group {
                        if milestone.overdue {
                            Text("dashboard.milestones.overdue \(date)").foregroundStyle(Theme.destructive)
                        } else {
                            Text("dashboard.milestones.dueDate \(date)").foregroundStyle(Theme.mutedForeground)
                        }
                    }
                    .ttFont(.caption)
                }
            }
            Spacer(minLength: 0)
            if showsChevron {
                RowChevron()
            }
        }
        .frame(minHeight: Theme.controlHeight)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var title: Text {
        if let title = milestone.title { return Text(verbatim: title) }
        switch milestone.type {
        case "cv": return Text("dashboard.milestones.cv")
        case "linkedin": return Text("dashboard.milestones.linkedin")
        default: return Text("dashboard.milestones.certification")
        }
    }

    private var isDone: Bool { milestone.status == "completed" || milestone.status == "waived" }

    private var symbol: String {
        switch milestone.status {
        case "completed", "waived": "checkmark.circle.fill"
        case "in_progress": "circle.circle.fill"
        case "locked": "lock.circle"
        default: "circle"
        }
    }

    /// Done is success, in progress accent; the rest stay neutral.
    private var tone: Color {
        switch milestone.status {
        case "completed": Theme.success
        case "in_progress": Theme.accentLink
        default: Theme.mutedForeground
        }
    }

    private var statusLabel: Text {
        switch milestone.status {
        case "locked": Text("dashboard.milestones.locked")
        case "in_progress": Text("dashboard.milestones.in_progress")
        case "completed": Text("dashboard.milestones.completed")
        case "waived": Text("dashboard.milestones.waived")
        default: Text("dashboard.milestones.available")
        }
    }
}
