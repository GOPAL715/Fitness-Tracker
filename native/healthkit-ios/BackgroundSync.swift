import BackgroundTasks
import Foundation

/// Shared sync used by the manual button, HealthKit observer callbacks and the
/// BGAppRefreshTask. Reads settings from UserDefaults (same keys the SwiftUI form
/// writes via @AppStorage), preferring anchored incremental reads: deletions ride
/// the first batch, and the new anchor is persisted only after every batch lands,
/// so a failed run replays the same delta next time.
enum BackgroundSync {

    enum Outcome {
        case synced(records: Int, deleted: Int)
        case failed(String)
    }

    private static let defaults = UserDefaults.standard

    @MainActor
    static func perform() async -> Outcome {
        guard let base = defaults.string(forKey: "baseURL"), let baseURL = URL(string: base),
              let deviceID = defaults.string(forKey: "deviceID"), !deviceID.isEmpty
        else { return .failed("set the backend URL and register the device first") }
        let api = FitTrackAPI(baseURL: baseURL)
        let sync = HealthKitSync.shared
        do {
            func accessToken(forceRefresh: Bool) async throws -> String {
                if !forceRefresh, let stored = defaults.string(forKey: "accessToken"), !stored.isEmpty {
                    return stored
                }
                let refresh = defaults.string(forKey: "refreshToken") ?? ""
                let fresh = try await api.refreshAccessToken(refreshToken: refresh)
                defaults.set(fresh, forKey: "accessToken")
                return fresh
            }
            let anchorData = defaults.data(forKey: "hkAnchor")
            let changes = try await sync.readChanges(anchorData: anchorData)
            var token = try await accessToken(forceRefresh: false)
            var sent = 0
            var first = true
            for chunk in changes.records.chunked(into: 450) {
                do {
                    try await api.postBatch(token: token, deviceID: deviceID, records: chunk,
                                            timezone: TimeZone.current.identifier,
                                            deletedRecordIDs: first ? changes.deletedIDs : [])
                } catch let error as FitTrackAPI.APIError where error.status == 401 {
                    token = try await accessToken(forceRefresh: true)
                    try await api.postBatch(token: token, deviceID: deviceID, records: chunk,
                                            timezone: TimeZone.current.identifier,
                                            deletedRecordIDs: first ? changes.deletedIDs : [])
                }
                first = false
                sent += chunk.count
            }
            if first, !changes.deletedIDs.isEmpty {
                try await api.postBatch(token: token, deviceID: deviceID, records: [],
                                        timezone: TimeZone.current.identifier,
                                        deletedRecordIDs: changes.deletedIDs)
            }
            if let newAnchor = changes.newAnchorData {
                defaults.set(newAnchor, forKey: "hkAnchor")
            }
            return .synced(records: sent, deleted: changes.deletedIDs.count)
        } catch {
            return .failed("\(error)")
        }
    }

    /// Registers the BGAppRefreshTask handler at launch (must be called before the
    /// app finishes launching) and schedules the next periodic refresh (~6h, subject
    /// to iOS scheduling/power discretion).
    static func registerBackgroundTask() {
        BGTaskScheduler.shared.register(
            forTaskWithIdentifier: "app.fittrack.healthkit.sync", using: nil,
        ) { task in
            scheduleNext()
            let refreshTask = task as! BGAppRefreshTask
            let work = Task { await perform() }
            refreshTask.expirationHandler = { work.cancel() }
            Task {
                let outcome = await work.value
                switch outcome {
                case .synced: refreshTask.setTaskCompleted(success: true)
                case .failed: refreshTask.setTaskCompleted(success: false)
                }
            }
        }
        scheduleNext()
    }

    private static func scheduleNext() {
        let request = BGAppRefreshTaskRequest(identifier: "app.fittrack.healthkit.sync")
        request.earliestBeginDate = Date(timeIntervalSinceNow: 6 * 60 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }
}

extension Array {
    fileprivate func chunked(into size: Int) -> [[Element]] {
        stride(from: 0, to: count, by: size).map { Array(self[$0..<Swift.min($0 + size, count)]) }
    }
}
