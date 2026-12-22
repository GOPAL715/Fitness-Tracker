import SwiftUI

/// FitTrack HealthKit companion shell: paste the backend URL and a refresh token
/// from a signed-in FitTrack session once, grant HealthKit read access, and sync
/// the last 30 days of steps / active calories / weight / body fat to the server
/// ingest endpoint. Credentials live only in this app's UserDefaults on-device;
/// the refresh token IS the credential — treat the app like a signed-in session.
@main
struct FitTrackCompanionApp: App {
    init() {
        // Must run before launch completes; registers the periodic refresh handler.
        BackgroundSync.registerBackgroundTask()
    }

    var body: some Scene {
        WindowGroup { ContentView() }
    }
}

struct ContentView: View {
    @AppStorage("baseURL") private var baseURL = ""
    @AppStorage("refreshToken") private var refreshToken = ""
    @AppStorage("accessToken") private var accessToken = ""
    @AppStorage("deviceID") private var deviceID = ""
    @State private var status = "Not synced yet"
    @State private var busy = false

    private let sync = HealthKitSync.shared

    var body: some View {
        Form {
            Section("Backend") {
                TextField("https://…onrender.com/api/v1", text: $baseURL)
                    .textInputAutocapitalization(.never)
                SecureField("Refresh token", text: $refreshToken)
            }
            Section("Sync") {
                Button("Grant HealthKit permission") {
                    run {
                        try await sync.requestPermission()
                        // Wake up on new samples from now on (observer + background delivery).
                        try await sync.startObserving {
                            Task { _ = await BackgroundSync.perform() }
                        }
                    }
                }
                Button("Save, set timezone & register device") { run { _ = try await register() } }
                Button("Sync now") { run { try await syncNow() } }
                    .disabled(busy || deviceID.isEmpty)
                Text(status).font(.footnote).foregroundStyle(.secondary)
            }
        }
        .disabled(busy)
    }

    private func api() -> FitTrackAPI {
        FitTrackAPI(baseURL: URL(string: baseURL) ?? URL(string: "https://localhost")!)
    }

    private func register() async throws -> String {
        let token = try await currentToken()
        try await api().setTimezone(token: token, timezone: TimeZone.current.identifier)
        let id = try await api().registerDevice(token: token)
        deviceID = id
        return id
    }

    private func syncNow() async throws {
        switch await BackgroundSync.perform() {
        case .synced(let records, let deleted):
            status = "Synced \(records) record(s), \(deleted) deletion(s)"
        case .failed(let message):
            throw FitTrackAPI.APIError(status: -1, message: message)
        }
    }

    private func currentToken() async throws -> String {
        if !accessToken.isEmpty { return accessToken }
        let fresh = try await api().refreshAccessToken(refreshToken: refreshToken)
        accessToken = fresh.accessToken
        refreshToken = fresh.refreshToken
        return fresh.accessToken
    }

    private func run(_ work: @escaping () async throws -> Void) {
        busy = true
        Task {
            do {
                try await work()
                if status.hasPrefix("Not synced") { status = "Done" }
            } catch {
                status = "Failed: \(error)"
            }
            busy = false
        }
    }
}
