import SwiftUI

@main
struct ARISEApp: App {
    init() { HealthKitManager.shared.observeChanges() }

    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}
