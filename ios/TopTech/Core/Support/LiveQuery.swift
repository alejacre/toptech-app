import Foundation
import Observation

/// Holds the latest value of a live Convex query for a view.
///
///     @State private var activity = LiveQuery<Activity>()
///     ...
///     .task { await activity.run(app.backend.activity()) }
///
/// The subscription lives as long as the `.task`, so it stops when the view goes away.
/// A Convex subscription that fails ends for good, so `run` subscribes again: right
/// away when the session changes (`SessionEvents`), and after a backoff when the
/// error looks transient (not authenticated yet, offline, a server hiccup).
@MainActor
@Observable
final class LiveQuery<Value> {
    private(set) var value: Value?
    private(set) var error: Error?
    private(set) var hasLoaded = false

    /// Seconds before subscribing again after the `n`-th failure in a row (0-based).
    @ObservationIgnored var retryDelay: (Int) -> TimeInterval = { min(30, pow(2, Double($0))) }

    init(_ initial: Value? = nil) {
        value = initial
    }

    /// Follows the query until the calling task is cancelled. `subscribe` is evaluated
    /// again for every new subscription, so pass the backend call itself.
    func run(_ subscribe: @autoclosure @escaping () -> AsyncThrowingStream<Value, Error>) async {
        var failures = 0
        while !Task.isCancelled {
            let generation = SessionEvents.generation
            switch await follow(subscribe()) {
            case .stopped:
                return
            case .sessionChanged:
                failures = 0
            case .failed(let failure):
                error = failure
                hasLoaded = true
                // The session changed while this subscription was failing: try again now.
                if SessionEvents.generation != generation { continue }
                let delay = Self.isTransient(failure) ? retryDelay(failures) : nil
                failures += 1
                guard await Self.pause(delay) else { return }
            }
        }
    }

    /// A `ConvexError` the function threw on purpose (admin only, bad args) does not
    /// heal by itself: it waits for the next session change. Anything else is retried.
    nonisolated static func isTransient(_ error: Error) -> Bool {
        if case .convex? = error as? BackendError { return false }
        return true
    }

    private func follow(_ stream: AsyncThrowingStream<Value, Error>) async -> LiveQueryOutcome {
        let changes = SessionEvents.changes()
        return await withTaskGroup(of: LiveQueryOutcome?.self) { group in
            group.addTask { @MainActor [weak self] in
                do {
                    for try await next in stream {
                        guard let self else { return .stopped }
                        self.value = next
                        self.error = nil
                        self.hasLoaded = true
                    }
                    return .stopped
                } catch {
                    return Task.isCancelled ? .stopped : .failed(error)
                }
            }
            group.addTask {
                for await _ in changes { return .sessionChanged }
                return nil
            }
            var outcome = LiveQueryOutcome.stopped
            while let next = await group.next() {
                if let next {
                    outcome = next
                    break
                }
            }
            group.cancelAll()
            return outcome
        }
    }

    /// Waits `delay` seconds (forever when nil) or until the session changes.
    /// False when the calling task was cancelled.
    private static func pause(_ delay: TimeInterval?) async -> Bool {
        let changes = SessionEvents.changes()
        await withTaskGroup(of: Void.self) { group in
            if let delay {
                group.addTask { try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000)) }
            }
            group.addTask {
                for await _ in changes { return }
            }
            _ = await group.next()
            group.cancelAll()
        }
        return !Task.isCancelled
    }
}

private enum LiveQueryOutcome: Sendable {
    /// The view went away or the stream ended.
    case stopped
    case sessionChanged
    case failed(Error)
}

/// Tells live queries that the Convex connection changed identity (signed in,
/// signed out, another account), so each one subscribes again. `AuthSession` posts.
@MainActor
enum SessionEvents {
    private(set) static var generation = 0
    private static var continuations: [UUID: AsyncStream<Void>.Continuation] = [:]

    static func changes() -> AsyncStream<Void> {
        AsyncStream { continuation in
            let id = UUID()
            continuations[id] = continuation
            continuation.onTermination = { _ in
                Task { @MainActor in SessionEvents.continuations[id] = nil }
            }
        }
    }

    static func post() {
        generation += 1
        for continuation in continuations.values { continuation.yield() }
    }
}
