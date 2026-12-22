# Store release guide — Google Play & Apple App Store

Everything needed to upload AI FitTrack, and exactly what is already configured
so the store review has nothing to bounce on. Identifiers are fixed:
**Android/iOS bundle id `app.fittrack.mobile`**, version **1.0 (1)**.

## What is already configured in the projects

Both native projects are generated and checked in (`native/android/`,
`native/ios/`). The web build is bundled (no remote URL). **Verified
2026-12-17:** signed release APK installed and tested on a physical phone (Nothing Phone 2a,
Android 17 — automatic + live step sync, biometric session restore); signed Android `.aab`
built (`native/android/app/build/outputs/bundle/release/app-release.aab`, build output,
gitignored — rebuild with `gradlew bundleRelease`). The iOS project cannot be compiled on Windows; archive it
on a Mac with Xcode 16+.

**Android** (`native/android/`): compileSdk **36**, targetSdk **35** (Play's current
minimum for new apps), minSdk 26, `allowBackup=false`, cleartext traffic denied
(`network_security_config.xml`), permissions limited to `INTERNET` +
foreground `ACCESS_FINE_LOCATION`/`ACCESS_COARSE_LOCATION` (outdoor GPS
recording only — no background location, no camera/media permissions: photo
scan uses the system picker/file input). Branded adaptive + legacy icons and
dark splash generated from `public/icon-*.webp`. Release signing reads
`native/signing/key.properties` if present (generated once by
`scripts/generate-upload-keystore.ps1`, gitignored — **back it up**).

**iOS** (`native/ios/`): deployment target iOS 15, bundle id
`app.fittrack.mobile`, usage descriptions for camera, photo library, location
(when-in-use), microphone, speech recognition, Face ID
(`NSFaceIDUsageDescription`, for the optional biometric app lock) and HealthKit
(`NSHealthShareUsageDescription`), `ITSAppUsesNonExemptEncryption=false`, and a
`PrivacyInfo.xcprivacy` in the Resources build phase (no tracking, UserDefaults
reason CA92.1, data types below). The shell reads HealthKit for the same four
ingest types as Android (steps, active calories, weight, body fat) through
`FitTrackHealthPlugin`, registered in code by `MainViewController`; the
`com.apple.developer.healthkit` entitlement is checked in at
`native/ios/App/App/App.entitlements`. The HealthKit companion is still a
separate app (below).

**Both shells:** the Pro upgrade/checkout button is hidden in native builds
(`isRunningInNativeShell()`), replaced by “managed from your web account”.
Store rules require Google Play Billing / Apple IAP for in-app digital
purchases; with no purchase mechanism presented, the apps pass those rules
while the server-side plan still applies when the same account signs in on the
web. Implementing native IAP is a separate product project.

**Native features wired in the shells**

- **Health Connect:** the in-shell bridge reads steps / active calories aggregated per local
  day on-device (plus weight and body fat) and uploads idempotent daily records. Sync is
  automatic: on app open/resume, every 5 minutes while open, and about hourly in the
  background via WorkManager (`BackgroundSyncWorker`); the Today tab also polls today's
  Health Connect totals every 5 seconds while visible so the step count climbs live.
  On iOS the in-shell HealthKit bridge (`FitTrackHealthPlugin.swift`) uploads the same
  four ingest types when the user syncs from the app; the hourly background worker, token
  broker and live step polling are Android-only for now, and the web layer treats those
  optional bridge methods as absent on iOS (graceful fallback, no errors).
- **Push:** `@capacitor/push-notifications` registration + `POST /api/v1/push/devices`
  token storage (V39) and an env-gated FCM delivery provider on the server.
  To make it actually deliver: create a Firebase project, download
  `google-services.json` into `native/android/app/` (compile-time optional,
  runtime-required), add the Push Notifications capability + APNs key on iOS,
  and set `FCM_PROJECT_ID` + `FCM_SERVICE_ACCOUNT_JSON` on the backend. Without
  them the app simply never registers — same graceful degradation as web push.

### Firebase setup (operator, one-time ~15 min)

1. console.firebase.google.com → Create project (any name; disable Analytics if
   you prefer — the app uses Firebase **only** for push transport).
2. Add app → Android, package name **`app.fittrack.mobile`** → download
   `google-services.json` → place at `native/android/app/google-services.json`.
   The Gradle build applies the google-services plugin **only when the file is
   present** (see `android/app/build.gradle`); verify with
   `powershell -File scripts/verify-firebase-config.ps1` from the repo root.
3. Project settings → Service accounts → **Generate new private key** (JSON) →
   set on Render: `FCM_PROJECT_ID=<project_id from google-services.json>` and
   `FCM_SERVICE_ACCOUNT_JSON=<file contents, server-side only>`.
4. Add app → iOS, bundle id **`app.fittrack.mobile`** → download
   `GoogleService-Info.plist` → add to the Xcode project (App folder), upload
   an APNs Auth Key (.p8) in Firebase console (Cloud Messaging tab) so FCM can
   reach iOS devices, and add the Push Notifications + Background Modes
   (remote notifications) capabilities in Xcode.
5. Rebuild (`npm run sync` + `gradlew bundleRelease` / Xcode archive) and
   confirm a test reminder arrives on a real device.
- **Biometric lock:** opt-in in Profile (native shells only); OS prompt via
  capacitor-native-biometric, no biometric data touches the app or server.
- **Deep links:** verified https links for `/reminders/*` (assetlinks.json
  shipped with the upload-cert SHA-256 — **add Google Play's signing SHA-256
  from Play Console → App integrity after enrolment**, Play re-signs with its
  own key) and `fittrack://` scheme links (shortcuts/widget). iOS AASA is
  served at `/.well-known/apple-app-site-association` with a placeholder
  `YOURTEAMID` — replace with your Apple Team ID before submitting.
- **Shortcuts:** Android static shortcuts (Log workout / Open Coach) and iOS
  App Intents shortcuts open the app.
- **Widget:** Android home-screen widget (steps today, active days, workout
  logged) fed by `FitTrackWidgetPlugin`. iOS WidgetKit extension deliberately
  deferred — creating the extension target is an Xcode GUI step on the Mac.
- **CI:** `.github/workflows/android-build.yml` builds a signed bundle when
  keystore secrets are present (unsigned compile-check otherwise);
  `keep-warm.yml` pings the backend every 10 minutes to avoid free-tier
  cold starts.
- **Listing assets:** screenshots captured from the real app in
  `native/store-assets/android/` (1080-wide) and `ios/` (1290-wide), feature
  graphic + 1024 icon master in `native/store-assets/`.

**Public URLs the consoles ask for** (live today):
Privacy: `https://fitness-tracker-sepia-nine.vercel.app/privacy` ·
Terms: `…/terms` · Account deletion: `…/delete-account`
(in-app deletion also exists in Profile → Account).

**Reviewer demo account:** created on the live backend
(`review-demo@fittrack.app`, credentials in `native/signing/review-demo.txt`
on the operator machine — gitignored). Paste into App Review / Play “App
access” instructions. Rotate or delete it after approval. Core features work
without any AI provider configured (Coach falls back locally, scanner reports
not-configured), so reviewers can exercise everything that matters.

## Build

### Android (Windows/Linux/macOS with JDK 21 + Android SDK 36)

```bash
cd native
npm install
# REQUIRED: the bundle embeds VITE_API_BASE_URL at build time. Without it the app
# falls back to http://localhost:8080/api/v1 and cannot reach the production API.
export VITE_API_BASE_URL=https://fittrack-backend-5lz2.onrender.com/api/v1   # PowerShell: $env:VITE_API_BASE_URL="…"
npm run sync            # builds ../dist and copies it into android/ (and ios/)
cd android
# optional, once: generate the upload key from the repo root
#   powershell -File ..\..\scripts\generate-upload-keystore.ps1     (Windows)
#   (or the keytool one-liner the script wraps)
gradlew bundleRelease   # -> app/build/outputs/bundle/release/app-release.aab
```

Validate 16 KB page-size alignment before uploading (required for target 35):
run `bundletool validate -bundle=app-release.aab` (bundletool from Google's
releases). If it flags `.so` alignment, the fix belongs in
`android/app/build.gradle` packaging options — this shell ships almost no
native libraries, so a failure is unexpected; treat it as a stop-and-check.

### iOS (macOS with Xcode 16+ only — cannot be built or archived on Windows)

```bash
cd native
npm install && npm run sync        # syncs ios/ assets (Pods via CocoaPods)
open ios/App/App.xcworkspace
# Signing & Capabilities: select your Apple team (automatic signing) and confirm
# HealthKit is listed (the entitlement is checked in; automatic signing enables it
# on the App ID). First build: verify FitTrackHealthPlugin registers in the console.
# Archive -> Distribute App -> App Store Connect.
```

## Google Play Console checklist

1. **Create app**, upload the signed `.aab` (Play App Signing enrols your
   upload key — keep `native/signing/` backed up; losing it means a Google
   reset request).
2. **Store listing:** title “AI FitTrack — Fitness Tracker”, short/full
   descriptions from the README overview, icon (512 px,
   `public/icon-512.webp`), feature graphic
   (`native/store-assets/feature-graphic-1024x500.png`), phone screenshots
   (min. 2, 16:9 or 9:16, 320–3840 px — capture from the installed app on an
   emulator/device).
3. **App access:** demo account above; note that AI features degrade
   gracefully when the deployment has no AI provider configured.
4. **Privacy policy:** URL above. **Account deletion:** URL above (also
   in-app in Profile → Account).
5. **Data safety** — declare exactly this:
   - *Collected, linked to user, purpose App functionality:* Email address;
     Name (optional display name); User IDs; Health & fitness info (workouts,
     metrics, meals you log); Precise location (foreground GPS tracks you
     record, stored server-side); Photos (food photos you choose to scan).
   - *Shared:* Photos **shared** with the deployment's AI provider only when
     you scan (purpose App functionality).
   - *Not collected:* financial info (payments happen on the web via Stripe,
     no purchase mechanism in the Android app), advertising ID, contacts,
     messages. **No ads. No data sold.** Data encrypted in transit; users can
     request deletion (in-app + URL above).
6. **Permissions declarations:** Location — check the foreground-location
   declaration (precise location for the outdoor recorder; in-app rationale
   exists in the recorder UI). No other sensitive permissions are requested.
7. **Content rating (IARC):** answer as a health/fitness tracker with user
   accounts and user-generated content (workout titles/notes, challenge
   comments); expect a low rating (Everyone/PEGI 3 class) with
   “users can interact” / digital purchases answers matching your form — the
   app has no chat with strangers, no ads, no gambling.
8. **Target audience:** 16+ (not Designed for Families; Terms require 16+).
9. **Health declaration:** complete the health-features declaration truthfully:
   fitness tracking and general wellness guidance with disclaimers; not a
   medical device; no diagnosis/treatment.
10. **News, ads, governmental:** none. **App access** instructions as in (3).

## App Store Connect checklist

1. **Build:** archive from Xcode (above), upload via Organizer. Bundle id
   `app.fittrack.mobile`, version 1.0 (1); bump both version fields together
   for later releases.
2. **App Privacy (“nutrition labels”)** — mirror `PrivacyInfo.xcprivacy`:
   Email, Name, User ID, Health & Fitness, Precise Location, Photos — all
   *Linked to You*, *Not Used for Tracking*, purpose App Functionality.
   Purchases: none collected by the app (no purchase mechanism presented).
3. **Age rating:** fitness/health-information questionnaire; expect
   12+/17+ borderline depending on “medical advice” answers — answer
   truthfully (general wellness guidance with professional-consultation
   disclaimers; no diagnosis, enforced by the output safety check).
4. **Review notes (paste-ready essentials):**
   - Demo account credentials (above).
   - The app is the full FitTrack product in a native shell: native features
     used are camera/photo picking (food scanner), foreground GPS (outdoor
     recorder), voice search, and offline shell caching. There is no
     purchase mechanism; Pro is managed from the web account (Guideline 3.1.1).
   - Account deletion: Profile → Account → Delete account, or the public
     deletion URL (Guideline 5.1.2). No login is required merely to browse
     the privacy/terms/deletion pages.
   - Guideline 4.2 note: reviewers sometimes flag WebView shells. The
     counters are the native integrations above plus the complete
     account/data functionality (this is not a bookmark wrapper — all data
     flows through the app's own authenticated API). If flagged, reply with
     a short screen recording exercising GPS recording + photo scan.
5. **Export compliance:** pre-filled `ITSAppUsesNonExemptEncryption=false`.
6. **Screenshots:** 6.7" and 6.5" iPhone sets (1242×2688 / 1242×2208 class)
   from a real device or simulator running the archived build.

## The companion apps (separate listings, later)

`native/health-connect-android/` and `native/healthkit-ios/` are standalone
utility apps with their own store obligations when published:

- **Play:** Health Connect permissions declaration + prominent-disclosure
  screenshot/text (the companion shows its rationale screen before the system
  prompt), Health & fitness data-safety answers mirroring above
  (steps/calories/weight/body-fat collected from Health Connect, sent to the
  user's own FitTrack server over HTTPS — purpose App functionality, not
  shared, not sold).
- **App Store:** HealthKit entitlement review — HealthKit data is used only
  to sync to the user's own account, never for advertising or data mining;
  include that sentence in review notes verbatim.

## Version bumps

Android: `versionCode` (integer, +1 every upload) and `versionName` in
`native/android/app/build.gradle`. iOS: `MARKETING_VERSION` +
`CURRENT_PROJECT_VERSION` in `project.pbxproj`. Always re-run `npm run sync`
after a web build so the shells ship the current bundle.
