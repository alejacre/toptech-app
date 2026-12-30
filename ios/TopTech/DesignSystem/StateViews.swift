import SwiftUI

/// "No connection" strip at the top of a data screen. Live queries keep their
/// last value offline and resume on their own when the network returns.
struct OfflineBanner: View {
    private var connectivity: Connectivity { .shared }

    var body: some View {
        if !connectivity.isOnline {
            Label {
                Text("app.common.offline").ttFont(.footnote)
            } icon: {
                Image(systemName: "wifi.slash").symbolFont(.footnote)
            }
            .foregroundStyle(Theme.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(Theme.muted, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            .accessibilityIdentifier("offline.banner")
            .transition(.move(edge: .top).combined(with: .opacity))
        }
    }
}

/// A query that failed: what happened and a retry.
struct LoadErrorView: View {
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label {
                Text("app.common.error.load").ttFont(.subheadline)
            } icon: {
                Image(systemName: "exclamationmark.triangle.fill").symbolFont(.subheadline).foregroundStyle(Theme.destructive)
            }
            Button("app.common.retry", action: retry)
                .buttonStyle(.outline)
                .accessibilityIdentifier("error.retry")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }
}

/// Grey placeholder block while a screen loads (the web's `animate-pulse` boxes).
struct SkeletonBlock: View {
    var height: CGFloat
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var dimmed = false

    var body: some View {
        RoundedRectangle(cornerRadius: Theme.radius, style: .continuous)
            .fill(Theme.muted)
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .opacity(dimmed ? 0.55 : 1)
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { dimmed = true }
            }
            .accessibilityHidden(true)
    }
}

/// Stacked skeleton blocks with the loading label for VoiceOver.
struct SkeletonStack: View {
    var heights: [CGFloat]

    var body: some View {
        VStack(spacing: 12) {
            ForEach(Array(heights.enumerated()), id: \.offset) { _, height in
                SkeletonBlock(height: height)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("common.loading.default"))
        .accessibilityIdentifier("loading.skeleton")
    }
}
