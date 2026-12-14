# FitTrack Health Connect companion (Android)

Reads steps, active calories, weight and body fat from **Health Connect** on the
phone and uploads them to the FitTrack server ingest endpoint:

```
POST /api/v1/health/devices/{deviceId}/records
{ records: [{record_id, record_type, start_time, end_time, value, unit}],
  deleted_record_ids: [], permission_status, timezone }
```

The server aggregates interval records into daily metrics itself (additive for
steps/calories, latest-per-day for weight/body fat) and upserts by `record_id`, so
re-running a sync is idempotent. Values are sent in Health Connect native units
(`count`, `kcal`, `kg`, `percent`); the server converts exactly once.

## Honest status

**Source-complete, not compiled in this repo's environment** — the build machine
has no Android SDK. Everything needed to build in Android Studio is here
(Gradle project, manifest, Kotlin sources); the first compile happens on a machine
with the SDK. Known integration points to verify at first build:

- The connect-client version API surface (`1.1.0-alpha06` pinned in `app/build.gradle.kts`),
  including the changes-API types used for delta sync (`ChangeTokenRequest`,
  `getChanges`, `UpsertedRecord`/`DeletedRecord`)
- the permission-rationale activity wiring against that version

## Build

Prerequisites: Android Studio (Hedgehog+) with Android SDK 34, JDK 17.

```bash
cd native/health-connect-android
# open the folder in Android Studio, let it sync Gradle, then Run ▶ on a device
# with Health Connect installed (a physical device is required; emulators need the
# Health Connect app sideloaded)
```

Or from the CLI with the Android SDK installed:

```bash
./gradlew installDebug   # gradle wrapper: generate once with Android Studio, or
                         # run `gradle wrapper` from a local Gradle install
```

## Use

1. Sign in to FitTrack in a browser and copy a refresh token (from the network
   response of any authenticated request, or your own session storage).
2. Open the companion, enter the backend API URL (`https://…/api/v1`) and the
   refresh token. The companion mints and stores a short-lived access token from
   it and refreshes on 401.
3. Grant Health Connect permissions, tap **Save, set timezone & register device**,
   then **Sync now**.

The refresh token is a full credential for the account (30-day rotating). It is
stored only in this app's private preferences on the phone. Treat the companion
like a signed-in session; uninstalling it does not revoke the token — sign out
everywhere in FitTrack to revoke.

## Sync design

- **Delta first:** when a changes token from the previous sync is stored, the
  companion reads only what changed via the Health Connect changes API — upserts
  plus deleted record ids, which are sent as `deleted_record_ids` so the server
  reconciles corrections/deletions. The next token is stored only after every
  batch lands.
- **Fallback:** with no token (first sync) or a rejected one, it reads the trailing
  30-day window (the server's accepted window) and mints a fresh token. Server
  upsert by record id makes the full read idempotent.
- **Background:** "Enable background sync" enqueues a WorkManager periodic worker
  (every 6 hours, network-connected, exponential backoff) running the same engine
  as the manual button. Android may defer runs under battery savers; the next run
  catches up exactly via the delta read.

## Limitations of this v1

- Manual sync button plus periodic WorkManager sync; actual background timing is
  at the OS's discretion (see above).
- No sleep, exercise sessions, distance or heart-rate types: the server ingest
  contract deliberately accepts only the four types above.
