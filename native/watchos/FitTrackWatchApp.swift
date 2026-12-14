import SwiftUI
import HealthKit

/// AI FitTrack watchOS glance app: today's steps from HealthKit on the watch.
/// Standalone and read-only by design (the watchOS counterpart of the Wear OS
/// glance app) — the phone app remains the source of truth and uploads the
/// same samples through its HealthKit bridge. Add this as a watchOS App target
/// in Xcode (see README.md in this folder); compile-verification requires a Mac.
@main
struct FitTrackWatchApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}

struct ContentView: View {
    @State private var stepsToday: Int?
    @State private var status = "Loading…"
    private let store = HKHealthStore()

    var body: some View {
        VStack(spacing: 6) {
            Text("AI FitTrack").font(.headline)
            Text(stepsToday.map { "\($0.formatted())" } ?? "—")
                .font(.title)
                .bold()
            Text("steps today").font(.caption).foregroundStyle(.secondary)
            Text(status).font(.caption2).foregroundStyle(.secondary)
            Button("Refresh") { load() }
        }
        .padding()
        .task { load() }
    }

    private func load() {
        guard HKHealthStore.isHealthDataAvailable() else {
            status = "HealthKit unavailable"
            return
        }
        let type = HKQuantityType.quantityType(forIdentifier: .stepCount)!
        store.requestAuthorization(toShare: [], read: [type]) { granted, _ in
            guard granted else {
                DispatchQueue.main.async { self.status = "Steps permission not granted" }
                return
            }
            let start = Calendar.current.startOfDay(for: Date())
            let predicate = HKQuery.predicateForSamples(withStart: start, end: Date(), options: .strictStartDate)
            let query = HKStatisticsQuery(quantityType: type, quantitySamplePredicate: predicate, options: .cumulativeSum) { _, result, _ in
                let steps = Int(result?.sumQuantity()?.doubleValue(for: .count()) ?? 0)
                DispatchQueue.main.async {
                    self.stepsToday = steps
                    self.status = "of 10,000 step goal"
                }
            }
            self.store.execute(query)
        }
    }
}
