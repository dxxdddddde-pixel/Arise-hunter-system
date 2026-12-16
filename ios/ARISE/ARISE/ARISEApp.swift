import SwiftUI
import AppIntents

struct AriseWorkoutIntent: AppIntent {
    static var title: LocalizedStringResource = "Start a workout in ALTAR"
    static var openAppWhenRun: Bool = true
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @MainActor
    func perform() async throws -> some IntentResult {
        HealthKitManager.shared.requestWorkout()
        return .result()
    }
}

struct AriseShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: AriseWorkoutIntent(), phrases: [
            "Start a workout in \(.applicationName)", "Start my workout in \(.applicationName)"
        ], shortTitle: "Start workout", systemImageName: "figure.strengthtraining.traditional")
    }
}

@main
struct ARISEApp: App {
    init() { HealthKitManager.shared.observeChanges() }

    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}
