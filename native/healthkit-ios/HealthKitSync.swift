import Foundation
import HealthKit

/// Reads the four supported HealthKit types and maps them onto the FitTrack ingest
/// contract. Values are sent in the contract's native units exactly as read — the
/// server converts once: steps=count, active_calories=kcal, weight=kg, body_fat=percent.
///
/// Record ids are the HealthKit object UUIDs, which are stable for the life of a
/// sample, so re-running a sync is idempotent server-side (upsert by record id).
/// [readChanges] uses HKAnchoredObjectQuery: given the anchor stored from the last
/// sync it returns only new samples plus the samples HealthKit says were deleted
/// (their ids ride along in `deleted_record_ids` for server reconciliation); with
/// no anchor it reads the trailing 30 days (the server's accepted window) and
/// returns the anchor to store. [startObserving] registers observer queries with
/// background delivery so new samples wake the app to sync.
final class HealthKitSync: @unchecked Sendable {
    static let shared = HealthKitSync()

    private let store = HKHealthStore()
    private let observerLock = NSLock()
    private var observerQueries: [HKObserverQuery] = []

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
        try await store.requestAuthorization(toShare: [], read: Set(Self.readTypes))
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

    /// Incremental read via anchored queries across all four types.
    /// - Parameter anchorData: archived per-type anchors from the previous sync
    ///   (keyed by HealthKit type identifier), or nil for a first sync (trailing 30 days).
    ///   Anchors are per sample type: one query's anchor is not valid for another type.
    /// - Returns: records to upsert, ids HealthKit reports deleted, and the new
    ///   archived per-type anchors (store them only after a successful upload).
    func readChanges(anchorData: [String: Data]?, days: Int = 30) async throws
        -> (records: [[String: Any]], deletedIDs: [String], newAnchorData: [String: Data]) {
        let stored = anchorData ?? [:]
        let end = Date()
        let start = end.addingTimeInterval(-Double(days) * 24 * 60 * 60)
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
        var records: [[String: Any]] = []
        var deletedIDs: [String] = []
        var newAnchorData = stored
        for type in Self.readTypes.compactMap({ $0 as? HKQuantityType }) {
            let id = type.identifier.rawValue
            let anchor = stored[id].flatMap {
                try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: $0)
            }
            let result = try await anchoredSamples(of: type, anchor: anchor,
                                                   predicate: anchor == nil ? predicate : nil)
            records += result.added.map { recordDict($0) }
            deletedIDs += result.deleted.map(\.uuid.uuidString)
            if let newAnchor = result.newAnchor,
               let archived = try? NSKeyedArchiver.archivedData(
                   withRootObject: newAnchor, requiringSecureCoding: true) {
                newAnchorData[id] = archived
            }
        }
        return (records, deletedIDs, newAnchorData)
    }

    /// Registers observer queries + immediate background delivery for the four types.
    /// Queries are retained here for the process lifetime; `onUpdate` fires when
    /// HealthKit reports new data (the app may be relaunched in the background).
    func startObserving(onUpdate: @escaping @Sendable () -> Void) async throws {
        guard HKHealthStore.isHealthDataAvailable() else { return }
        for type in Self.readTypes {
            try await store.enableBackgroundDelivery(for: type, frequency: .immediate)
        }
        let queries = Self.readTypes.compactMap { $0 as? HKQuantityType }.map { type -> HKObserverQuery in
            let query = HKObserverQuery(sampleType: type, predicate: nil) { _, _, _ in onUpdate() }
            store.execute(query)
            return query
        }
        observerLock.lock()
        observerQueries = queries
        observerLock.unlock()
    }

    private func anchoredSamples(
        of type: HKQuantityType, anchor: HKQueryAnchor?, predicate: NSPredicate?,
    ) async throws -> (added: [HKQuantitySample], deleted: [HKDeletedObject], newAnchor: HKQueryAnchor?) {
        try await withCheckedThrowingContinuation { continuation in
            let query = HKAnchoredObjectQuery(
                type: type, predicate: predicate, anchor: anchor, limit: HKObjectQueryNoLimit,
            ) { _, added, deleted, newAnchor, error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume(returning: (
                        added as? [HKQuantitySample] ?? [], deleted ?? [], newAnchor))
                }
            }
            store.execute(query)
        }
    }

    private func recordDict(_ sample: HKQuantitySample) -> [String: Any] {
        let identifier = sample.quantityType.quantityTypeIdentifier
        let rawUnit: HKUnit = switch identifier {
        case .stepCount: .count()
        case .activeEnergyBurned: .kilocalorie()
        case .bodyMass: .gram()
        case .bodyFatPercentage: .percent()
        default: .count()
        }
        let (recordType, unit, convert): (String, String, (Double) -> Double) = switch identifier {
        case .stepCount: ("steps", "count", { $0 })
        case .activeEnergyBurned: ("active_calories", "kcal", { $0 })
        case .bodyMass: ("weight", "kg", { $0 / 1000.0 }) // gram -> kg (contract unit)
        case .bodyFatPercentage: ("body_fat", "percent", { $0 * 100 }) // fraction -> percent
        default: ("steps", "count", { $0 })
        }
        return [
            "record_id": sample.uuid.uuidString,
            "record_type": recordType,
            "start_time": ISO8601DateFormatter().string(from: sample.startDate),
            "end_time": ISO8601DateFormatter().string(from: sample.endDate),
            "value": convert(sample.quantity.doubleValue(for: rawUnit)),
            "unit": unit,
        ]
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
