# FitTrack HealthKit companion (iOS)

Reads steps, active calories, weight and body fat from **HealthKit** on the iPhone
and uploads them to the same FitTrack server ingest endpoint the Android companion
uses:

```
POST /api/v1/health/devices/{deviceId}/records
{ records: [{record_id, record_type, start_time, end_time, value, unit}],
  deleted_record_ids: [], permission_status, timezone }
```

Record ids are the HealthKit sample UUIDs (stable), so re-running a sync is
idempotent server-side (upsert by `record_id`). Values are sent in the contract's
native units (`count`, `kcal`, `kg`, `percent` — HealthKit reports body mass in
grams and body-fat fraction, both converted in `HealthKitSync.swift`); the server
converts exactly once. Both phone bridges register under the server's
`health-connect` ingest provider; the device name records the phone OS.

## Honest status

**Source-complete, not compiled in this repo's environment** — there is no Xcode
here and no Apple Developer account. The Swift sources are the whole app; creating
the Xcode project shell is step 1 below.

## Build (on a Mac with Xcode 15+)

1. Xcode → Create New Project → App (Swift, SwiftUI), iOS target 17+.
2. Signing & Capabilities → add **HealthKit**. (A free personal team is enough to
   run on your own device; App Store/TestFlight distribution needs a paid team.)
3. Delete the template's `ContentView`/`App` bodies in favour of
   `CompanionApp.swift`, and add `FitTrackAPI.swift` + `HealthKitSync.swift` to the
   target. Set the bundle identifier to something unique (e.g.
   `app.fittrack.healthkit`).
4. Add a HealthKit usage description string for the Info plist
   (`NSHealthShareUsageDescription`) explaining that samples are uploaded to the
   user's own FitTrack server.
5. Run on a physical iPhone (the simulator has no HealthKit data).

## Use

Same pairing as the Android companion: enter the backend API URL
(`https://…/api/v1`) and a refresh token from a signed-in FitTrack session, grant
HealthKit read permission, register the device, then sync. The refresh token is a
full credential (30-day rotating) stored only in this app's UserDefaults on the
phone — treat the companion like a signed-in session.

## Limitations of this v1

- Reads a trailing 30-day window on demand (the server's accepted window) instead
  of HKObserverQuery background delivery or deletions; `deleted_record_ids` is
  sent empty.
- No sleep, workouts, distance or heart-rate types: the server ingest contract
  deliberately accepts only the four types above.
