import SwiftUI
import AppIntents

struct AskAriseIntent: AppIntent {
    static var title: LocalizedStringResource = "Ask ARISE"
    static var openAppWhenRun: Bool = true
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Question", requestValueDialog: "What would you like to ask your coach?")
    var question: String

    @MainActor
    func perform() async throws -> some IntentResult {
        HealthKitManager.shared.requestCoach(question: question)
        return .result()
    }
}

struct AriseWorkoutIntent: AppIntent {
    static var title: LocalizedStringResource = "Start a workout in ARISE"
    static var openAppWhenRun: Bool = true
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @MainActor
    func perform() async throws -> some IntentResult {
        HealthKitManager.shared.requestCoach(question: nil)
        return .result()
    }
}

struct AriseShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: AskAriseIntent(), phrases: [
            "Ask \(.applicationName)", "Ask my \(.applicationName) coach"
        ], shortTitle: "Ask ARISE", systemImageName: "bubble.left.and.bubble.right")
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
