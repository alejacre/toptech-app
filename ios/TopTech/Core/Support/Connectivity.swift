import Foundation
import Network
import Observation

/// Whether the device has a network path, for the offline banner. Convex keeps
/// the last values of live queries and resumes them when the network returns.
@MainActor
@Observable
final class Connectivity {
    static let shared = Connectivity()

    private(set) var isOnline = true
    private var monitor: NWPathMonitor?

    private init() {
        // The mock backend never touches the network: stay online for previews and UI tests.
        guard !LaunchOptions.usesMockBackend, !LaunchOptions.isRunningUnitTests else { return }
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            Task { @MainActor in self?.isOnline = online }
        }
        monitor.start(queue: DispatchQueue(label: "es.toptech.connectivity"))
        self.monitor = monitor
    }
}
