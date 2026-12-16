import SwiftUI
import AppIntents

struct AskAdminIntent: AppIntent {
    static var title: LocalizedStringResource = "Ask Admin"
    static var openAppWhenRun: Bool = true
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Question", requestValueDialog: "What would you like to ask Admin?")
    var question: String

    static var parameterSummary: some ParameterSummary {
        Summary("Ask Admin about \(\.$question)")
    }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let answer = await HealthKitManager.shared.askAdmin(question)
        return .result(value: answer, dialog: IntentDialog("\(answer)"))
    }
}

struct AriseWorkoutIntent: AppIntent {
    static var title: LocalizedStringResource = "Start a workout in ALTAR"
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
        AppShortcut(intent: AskAdminIntent(), phrases: [
            "Ask Admin in \(.applicationName)", "Ask \(.applicationName) Admin"
        ], shortTitle: "Ask Admin", systemImageName: "bubble.left.and.bubble.right")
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
