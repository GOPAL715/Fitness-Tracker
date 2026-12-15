import Capacitor
import Foundation
import HealthKit
#if canImport(FirebaseCore)
import FirebaseCore
#endif

/// In-shell HealthKit bridge: reads steps / active calories / weight / body fat
/// (the four ingest types, in contract units) for the web layer to upload through
/// the existing server ingest endpoint. Anchored queries give delta sync with
/// deletion reconciliation, mirroring the Android plugin's changes API flow:
/// anchors are only persisted when the web layer calls confirmSynced after a
/// successful upload.
///
/// Registration (one-time, on the Mac): this file is in the App target's Sources
/// (see project.pbxproj). If Xcode/Capacitor does not auto-discover the plugin,
/// register it in AppDelegate after super's launch handling:
///     bridge.registerPlugin(FitTrackHealthPlugin.self)
/// (property name may be `self.bridge` depending on template version — the
/// generated AppDelegate uses ApplicationDelegateProxy; adapt there.)
@objc(FitTrackHealth)
public class FitTrackHealthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FitTrackHealthPlugin"
    public let jsName = "FitTrackHealth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestHealthPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readLast30Days", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "confirmSynced", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "isPushAvailable", returnType: CAPPluginReturnPromise),
    ]

    private let store = HKHealthStore()
    private let types: [HKQuantityType] = [
        HKQuantityType.quantityType(forIdentifier: .stepCount)!,
        HKQuantityType.quantityType(forIdentifier: .activeEnergyBurned)!,
        HKQuantityType.quantityType(forIdentifier: .bodyMass)!,
        HKQuantityType.quantityType(forIdentifier: .bodyFatPercentage)!,
    ]
    private var pendingAnchors: [String: Data] = [:]

    @objc func available(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.resolve(["available": false, "granted": false])
            return
        }
        store.getRequestStatusForAuthorization(toShare: [], read: types) { status, _ in
            call.resolve(["available": true, "granted": status == .unnecessary])
        }
    }

    @objc func requestHealthPermissions(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.resolve(["granted": false])
            return
        }
        store.requestAuthorization(toShare: [], read: types) { _, _ in
            self.store.getRequestStatusForAuthorization(toShare: [], read: self.types) { status, _ in
                call.resolve(["granted": status == .unnecessary])
            }
        }
    }

    @objc func readLast30Days(_ call: CAPPluginCall) {
        Task {
            do {
                let result = try await self.readChanges()
                call.resolve([
                    "records": result.records,
                    "deletedIds": result.deletedIDs,
                    "timezone": TimeZone.current.identifier,
                    "nextToken": "",
                ])
            } catch {
                call.reject("HealthKit read failed: \(error.localizedDescription)")
            }
        }
    }

    @objc func isPushAvailable(_ call: CAPPluginCall) {
        // Mirrors the Android gate: without a Firebase project the push plugin would
        // crash on FirebaseApp access, so the web layer must not touch it at all.
        #if canImport(FirebaseCore)
        call.resolve(["available": FirebaseApp.app() != nil])
        #else
        call.resolve(["available": false])
        #endif
    }

    @objc func confirmSynced(_ call: CAPPluginCall) {
        for (key, data) in pendingAnchors {
            UserDefaults.standard.set(data, forKey: "hc_anchor_\(key)")
        }
        pendingAnchors.removeAll()
        call.resolve()
    }

    private func readChanges() async throws -> (records: [[String: Any]], deletedIDs: [String]) {
        let end = Date()
        let start = end.addingTimeInterval(-30 * 24 * 60 * 60)
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
        var records: [[String: Any]] = []
        var deletedIDs: [String] = []
        for type in types {
            let id = type.identifier.rawValue
            let stored = UserDefaults.standard.data(forKey: "hc_anchor_\(id)")
            let anchor = stored.flatMap { NSKeyedUnarchiver.unarchiveObject(withClass: HKQueryAnchor.self, from: $0) }
            let result = try await anchoredSamples(of: type, anchor: anchor, predicate: anchor == nil ? predicate : nil)
            records += result.added.map { recordDict($0) }
            deletedIDs += result.deleted.map(\.uuid.uuidString)
            if let newAnchor = result.newAnchor {
                pendingAnchors[id] = try NSKeyedArchiver.archivedData(withRootObject: newAnchor, requiringSecureCoding: true)
            }
        }
        return (records, deletedIDs)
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
                    continuation.resume(returning: (added as? [HKQuantitySample] ?? [], deleted ?? [], newAnchor))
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
        case .bodyMass: ("weight", "kg", { $0 / 1000.0 })
        case .bodyFatPercentage: ("body_fat", "percent", { $0 * 100 })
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
}
