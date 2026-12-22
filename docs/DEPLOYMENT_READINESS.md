# Deployment Readiness

How ready the product is for production, based on the QA evidence in this repository.
Last verified 2026-12-20 (full isolated suite runs + CI run checks; see "Verified commands").

## Current status

| Area | Status |
|---|---|
| Backend build and tests | Green — `mvn test` (JDK 21), 0 failures; CI acceptance suite green on `main` |
| Frontend build and tests | Green — `npm test`, 747 passed across 73 files (2026-12-20) |
| Type check | Green — `npm run type-check` |
| Browser smoke (production) | Green — `tests/e2e/smoke.mjs` 6/6 locally (public pages + demo login); scheduled weekly in CI (`.github/workflows/e2e-smoke.yml`) |
| Database schema and migrations | Verified — Flyway chain 1..41, additive only, deterministic seeds |
| Android builds | Green — signed release APK/AAB (`bundleRelease`/`assembleRelease`), Health Connect companion, Wear OS app all compile on this machine; Android CI workflow fixed 2026-12-20 (it had been failing to start since 2026-12-15) |
| Physical Android device | **Verified 2026-12-17** on Nothing Phone 2a (Android 17): Health Connect per-day sync, automatic foreground + hourly background sync, live step polling on Today, biometric session restore |
| iOS / watchOS builds | **Not compiled** — sources present (shell, HealthKit bridge, watch app) but no Mac/Xcode here; one GUI target-creation step each is documented. Source audit 2026-12-22 fixed blockers that would have broken HealthKit sync on iOS: missing `NSHealthShareUsageDescription` + HealthKit entitlement/capability, missing `NSFaceIDUsageDescription` (the optional app lock would crash on Face ID), legacy `armv7` required capability, unregistered `FitTrackHealthPlugin` (now registered via `MainViewController`), non-existent `NSKeyedUnarchiver.unarchiveObject(withClass:from:)` API, missing iOS 16 availability on App Intents, and the companion's discarded refresh-token rotation + shared anchor across HealthKit types |
| Secrets and external configuration | **Not ready (operator)** — defaults are local-development only; production validator refuses boot on default secrets. Live probe 2026-12-20: account + health catalogue + admin gate ENABLED; AI, Google, Fitbit, Stripe, Web Push DEGRADED (not configured) |
| Store submission | **Not submitted (operator)** — Play/App Store accounts and listing steps remain (see `store-release.md`) |

## What is ready

1. **Code paths are verified.** Auth (register/login/refresh rotation with replay
   detection, TOTP, per-session revocation, global sign-out via `token_version`),
   profile lifecycle, workout/session/template CRUD, outdoor GPS tracks (server-computed
   distance), nutrition with the 3,165-food USDA catalog and micronutrients, food scanner,
   AI Coach (validated output, safety lexicon, SSE streaming, adaptive targets), guided
   programs and challenges, Health Connect ingest + in-shell bridges + companions,
   reminders with quiet hours, ICS calendar feeds, notifications (weekly reviews,
   goal/PR), billing webhooks + entitlements, admin, CSV import/export, backup/restore —
   all exercised by the suites above against real PostgreSQL (Testcontainers).
2. **Migrations are safe.** The 1..41 chain applies cleanly on a fresh database (pinned by
   `BackupRestoreAcceptanceTest`, which also restores into a clean database by replaying
   the real scripts). Every migration is additive or backfill-only
   (`DEFAULT 0`, `WHERE NOT EXISTS`, `ON CONFLICT DO NOTHING`), so an upgrade of an
   existing database is a normal Flyway step.
3. **Integrations degrade honestly.** Mail, AI, Web Push/FCM, Fitbit, Stripe, and S3
   storage are all implemented and env-gated: unconfigured deployments boot cleanly and
   report the boundary (502 categories, permanent-failure delivery close-out, logged
   mail links) instead of inventing data. Storage defaults to local disk;
   `STORAGE_BACKEND=s3` selects any S3-compatible store with identical DB keys.
4. **Mobile shells are buildable.** Android shell (incl. the in-shell Health Connect
   plugin), companion, and Wear OS compile and sign here; release artifacts are
   badging/signature-verified. The web app is installable as a PWA today.

## What is NOT ready (all operator-owned, none are code gaps)

1. **Secrets.** Production needs a real `JWT_SECRET` (32+ random bytes — the startup
   validator refuses the dev default), `TOKEN_ENCRYPTION_SECRET`, database credentials,
   and explicit CORS origins. Activation env vars on the host: Brevo `MAIL_*` +
   `MAIL_ENABLED=true` (password-reset/verification mail actually sends), AI provider
   key/model (`OPENAI_API_KEY`/`AI_MODEL` or Gemini equivalents), VAPID keys +
   `FITTRACK_PUSH_ENABLED=true` (Web Push), `FCM_PROJECT_ID` +
   `FCM_SERVICE_ACCOUNT_JSON` (native push). Optional: Google OAuth, Fitbit OAuth,
   Stripe keys/prices. See `.env.example` and `docs/PRODUCTION.md`.
2. **Firebase/APNs project files.** `google-services.json` and
   `GoogleService-Info.plist` are absent by design (builds degrade without them);
   drop them in per `docs/store-release.md` for real native push delivery.
3. **iOS/watchOS compile.** Needs a Mac with Xcode 16+: archive the iOS shell, create
   the WidgetKit extension target and watchOS target (documented GUI steps in
   `native/ios-widget/README.md` and `native/watchos/README.md`), select the Apple team.
4. **iOS physical-device smoke pass.** The Android shell has been smoke-tested on a real
   phone; no iPhone has run the iOS shell yet (blocked on the Mac/Xcode step above).
5. **Store enrolment.** Play Console ($25) and Apple Developer Program ($99/yr)
   accounts, listing submission, Google signing SHA-256 into `assetlinks.json`, Apple
   Team ID into the AASA file, and rotating the reviewer demo account after approval —
   checklists in `docs/store-release.md`.

## Verified commands

```powershell
# Backend + acceptance suite (JDK 21)
cd backend
mvn test

# Frontend suite + type check (repo root)
npm test
npm run type-check

# Browser smoke against production (logged-in checks need demo secrets)
$env:E2E_EMAIL = "..."; $env:E2E_PASSWORD = "..."
node tests/e2e/smoke.mjs

# Android release bundle (repo root; embeds VITE_API_BASE_URL at build time)
$env:VITE_API_BASE_URL = "https://fittrack-backend-5lz2.onrender.com/api/v1"
npm run build
cd native; npx cap sync android
cd android; .\gradlew.bat bundleRelease   # or assembleRelease for a sideloadable APK
```

## GO / NO-GO decision

**GO for deployment as-is; NO-GO for calling it fully activated.** The code, migrations,
and suites are green and a fresh deployment behaves safely (degraded integrations report
honestly, production secret validation fails fast). What's missing is operator activation
only: secrets/Firebase files, a Mac session for iOS, an iPhone smoke pass, and store
enrolment. Until those land, push delivery, email sending, AI features, Fitbit/Stripe,
and store distribution stay inert by design — everything else, including core tracking
and Android Health Connect sync (automatic + live), is verified on a physical phone today.
