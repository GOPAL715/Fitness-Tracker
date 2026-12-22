import AppIntents

// Home-screen / Siri shortcuts (iOS 17+). Each intent opens the app — tab-specific
// routing for shortcuts arrives with URL handling in a follow-up; opening the app
// to Today is the v1 behaviour and matches the Android static shortcuts' intent.
// Compile-verified only on macOS/Xcode (see docs/store-release.md).

@available(iOS 16.0, *)
struct LogWorkoutIntent: AppIntent {
    static var title: LocalizedStringResource = "Log workout"
    static var description = IntentDescription("Open AI FitTrack to log a workout.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        return .result()
    }
}

@available(iOS 16.0, *)
struct OpenCoachIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Coach"
    static var description = IntentDescription("Open AI FitTrack's Coach.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        return .result()
    }
}

@available(iOS 17.0, *)
struct FitTrackShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: LogWorkoutIntent())
        AppShortcut(intent: OpenCoachIntent())
    }
}
