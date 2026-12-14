import Foundation
import HealthKit

/// Reads the four supported HealthKit types and maps them onto the FitTrack ingest
/// contract. Values are sent in the contract's native units exactly as read — the
/// server converts once: steps=count, active_calories=kcal, weight=kg, body_fat=percent.
///
/// Record ids are the HealthKit object UUIDs, which are stable for the life of a
/// sample, so re-running a sync is idempotent server-side (upsert by record id).
/// Like the Android companion, this v1 reads a trailing 30-day window (the server's
/// accepted window) rather than using background delivery or deletions.
final class HealthKitSync: Sendable {
    private let store = HKHealthStore()

    static let readTypes: [HKObjectType] = [
        HKQuantityType.quantityType(forIdentifier: .stepCount)!,
        HKQuantityType.quantityType(forIdentifier: .activeEnergyBurned)!,
        HKQuantityType.quantityType(forIdentifier: .bodyMass)!,
        HKQuantityType.quantityType(forIdentifier: .bodyFatPercentage)!,
    ]

    /// Asks HealthKit for read access to the four types. Throws when unavailable.
    func requestPermission() async throws {
        guard HKHealthStore.isHealthDataAvailable() else {
            throw FitTrackAPI.APIError(status: -1, message: "HealthKit is not available on this device")
        }
        try await store.requestAuthorization(toShare: [], read: Self.readTypes)
    }

    /// All samples of the four types from the last 30 days, as ingest records.
    func readAll(days: Int = 30) async throws -> [[String: Any]] {
        let end = Date()
        let start = end.addingTimeInterval(-Double(days) * 24 * 60 * 60)
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
        var records: [[String: Any]] = []

        records += try await quantityRecords(
            identifier: .stepCount, recordType: "steps", unit: "count",
            convert: { $0 }, predicate: predicate)
        records += try await quantityRecords(
            identifier: .activeEnergyBurned, recordType: "active_calories", unit: "kcal",
            convert: { $0 }, predicate: predicate)
        records += try await quantityRecords(
            identifier: .bodyMass, recordType: "weight", unit: "kg",
            convert: { $0 / 1000.0 }, predicate: predicate) // HealthKit bodyMass is grams in HKUnit.gramUnit()
        records += try await quantityRecords(
            identifier: .bodyFatPercentage, recordType: "body_fat", unit: "percent",
            convert: { $0 * 100 }, predicate: predicate) // HKUnit.percentUnit() reads as a fraction (0.18); the contract wants percent (18)
        return records
    }

    private func quantityRecords(
        identifier: HKQuantityTypeIdentifier,
        recordType: String,
        unit: String,
        convert: (Double) -> Double,
        predicate: NSPredicate,
    ) async throws -> [[String: Any]] {
        guard let type = HKQuantityType.quantityType(forIdentifier: identifier) else { return [] }
        let rawUnit: HKUnit = switch identifier {
        case .stepCount: .count()
        case .activeEnergyBurned: .kilocalorie()
        case .bodyMass: .gram()
        case .bodyFatPercentage: .percent()
        default: .count()
        }
        let samples = try await samples(of: type, predicate: predicate)
        return samples.map { sample in
            let quantity = (sample as! HKQuantitySample).quantity
            let value = convert(quantity.doubleValue(for: rawUnit))
            return [
                "record_id": sample.uuid.uuidString,
                "record_type": recordType,
                "start_time": ISO8601DateFormatter().string(from: sample.startDate),
                "end_time": ISO8601DateFormatter().string(from: sample.endDate),
                "value": value,
                "unit": unit,
            ]
        }
    }

    /// Callback query wrapped as async — the portable form across iOS versions.
    private func samples(of type: HKQuantityType, predicate: NSPredicate) async throws -> [HKSample] {
        try await withCheckedThrowingContinuation { continuation in
            let query = HKSampleQuery(
                sampleType: type, predicate: predicate, limit: HKObjectQueryNoLimit, sortDescriptors: [],
            ) { _, results, error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume(returning: (results as? [HKSample]) ?? [])
                }
            }
            store.execute(query)
        }
    }
}
