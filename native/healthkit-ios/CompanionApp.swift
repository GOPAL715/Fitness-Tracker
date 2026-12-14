import SwiftUI

/// FitTrack HealthKit companion shell: paste the backend URL and a refresh token
/// from a signed-in FitTrack session once, grant HealthKit read access, and sync
/// the last 30 days of steps / active calories / weight / body fat to the server
/// ingest endpoint. Credentials live only in this app's UserDefaults on-device;
/// the refresh token IS the credential — treat the app like a signed-in session.
@main
struct FitTrackCompanionApp: App {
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

    private let sync = HealthKitSync()

    var body: some View {
        Form {
            Section("Backend") {
                TextField("https://…onrender.com/api/v1", text: $baseURL)
                    .textInputAutocapitalization(.never)
                SecureField("Refresh token", text: $refreshToken)
            }
            Section("Sync") {
                Button("Grant HealthKit permission") { run { try await sync.requestPermission() } }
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
        let records = try await sync.readAll()
        var sent = 0
        for chunk in records.chunked(into: 450) {
            do {
                try await api().postBatch(token: accessToken, deviceID: deviceID,
                                          records: chunk, timezone: TimeZone.current.identifier)
            } catch let error as FitTrackAPI.APIError where error.status == 401 {
                accessToken = ""
                try await api().postBatch(token: try await currentToken(), deviceID: deviceID,
                                          records: chunk, timezone: TimeZone.current.identifier)
            }
            sent += chunk.count
        }
        status = "Synced \(sent) record(s)"
    }

    private func currentToken() async throws -> String {
        if !accessToken.isEmpty { return accessToken }
        let fresh = try await api().refreshAccessToken(refreshToken: refreshToken)
        accessToken = fresh
        return fresh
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

extension Array {
    func chunked(into size: Int) -> [[Element]] {
        stride(from: 0, to: count, by: size).map { Array(self[$0..<Swift.min($0 + size, count)]) }
    }
}
