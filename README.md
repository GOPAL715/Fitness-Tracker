# AI FitTrack

**Your complete fitness companion — workouts, food, health data and coaching in one private, free-to-start app.**

Track training down to the individual set, nutrition down to the individual food item, and turn it all into progress you can actually see. No ads, no data selling, no account games.

**Try it now:** https://fitness-tracker-sepia-nine.vercel.app
**Languages:** English · हिन्दी · Español · Français · Deutsch · Português · 日本語 · 한국어 · 中文

<p>
  <img src="native/store-assets/android/today.png" width="200" alt="Today dashboard with readiness and daily briefing" />
  <img src="native/store-assets/android/workouts.png" width="200" alt="Workouts — plan, log and review training sessions" />
  <img src="native/store-assets/android/nutrition.png" width="200" alt="Nutrition — calories, macros and hydration rings" />
  <img src="native/store-assets/android/coach.png" width="200" alt="AI Coach insights from your own data" />
</p>

---

## Try it now (no install needed)

1. Open **https://fitness-tracker-sepia-nine.vercel.app** in any modern browser.
2. Create your free account (email + password, or Google sign-in when configured).
3. Set up your profile once — goals, targets, units — and you're tracking.

**Install it like an app (PWA):** on Android Chrome or iOS Safari, open the site, then use the menu → **Add to Home Screen / Install app**. It then opens full-screen like a native app and works offline for viewing (changes queue and sync when you're back online).

> **First sign-in can take ~60 seconds** — the free-tier backend sleeps when idle and needs a moment to wake up. That's the known free-hosting trade-off, not a bug.

## What you can do

### Workouts
- **Plan templates** and log every set — weight × reps with a rest timer, plate calculator, and "last time you did this" progression hints.
- **Weekly plan + guided programs:** follow authored multi-week programs (e.g. Foundations Strength, Endurance Builder) that copy their days into templates you own; free accounts keep 1 active program, Pro is unlimited.
- **Exercise library** with muscle diagrams, demo media where catalogued, and personal-history (last performed, best sets).
- **GPS outdoor recording** for runs, walks, rides and hikes — live route, distance and pace, with the server recomputing distance from your track points. Swipe-friendly **Stop & save** flow designed for use mid-workout with gloves on.

<p>
  <img src="native/store-assets/feature-graphic-1024x500.png" width="640" alt="AI FitTrack feature graphic" />
</p>

### Food & nutrition
- **Photo food scanning:** snap a meal; AI identifies the components, you correct portions, and calories/macros are calculated from a real nutrition database — never invented by the model.
- **3,165-food USDA catalog** with per-100g macros **and micronutrients** (vitamin C, calcium, iron, potassium, vitamin A…). Missing nutrients honestly show **"not recorded"** — never a fake zero.
- Manual meal builder, **barcode lookup** (camera or typed; new products are catalogued from Open Food Facts on first scan), voice search, custom foods, and an **intermittent-fasting timer**.

### Health data (automatic sync)
- **Steps, active calories, weight and body fat** sync from **Health Connect** (Android) or **Apple Health** (iOS) into your daily metrics — via the in-app bridge (Profile → Health integrations → *Sync phone health data*), then automatically — on app open/resume, every few minutes while open, and about hourly in the background on Android — or via companion apps or CSV/Apple Health export import. While the Today tab is open on Android, the step tile polls Health Connect's today total every 5 seconds, so the count climbs live as you walk.
- Daily metrics combine manual entries, device syncs, imports and workouts with per-field source selection, so one bad source never overwrites good data.

### AI Coach (with guardrails)
- Chat coaching over **your own data** with persistent conversations and memory notes you control — the model's output is safety-checked before you ever see it (diagnosis/dosage/cure-claim patterns are withheld), and nothing the coach suggests is applied without your explicit confirmation.
- **Adaptive targets:** a deterministic review of your last 28 days proposes small, explained changes to calories, protein, workouts and steps — or honestly lists what's *missing* instead of guessing. Free accounts: 5 Coach insights/day.

### Progress you can see
- Readiness / sleep / steps / HRV trends, training volume, muscle balance, personal records, body measurements, goal projections — plus an opt-in weekly leaderboard.
- **Printable progress report:** one tap turns your last 14 days into a clean report you can print or save as PDF.
- **Calendar & history:** every workout, meal and measurement in one timeline.

### Staying on track
- **Habits** with streaks and check-ins, **goals** with projected completion dates.
- **Reminders** with quiet hours and per-user timezones, delivered by browser push (or native push when Firebase is configured), plus a private **ICS calendar feed** you can subscribe to in Google/Apple Calendar.
- **Friends & challenges:** find training partners by exact email (they accept your request, then you're connected), comment on each other's workouts, and run time-boxed challenges measured from tracked data (private by default; public only if you opt in). The **calories leaderboard** ranks you against your accepted friends — or every opted-in user globally — by calories burned **today (resets daily, dated, top 5 highlighted)**, the last week, month, or all time, recomputed live on every view. Opt in from Profile → your name appears; opt out and it disappears everywhere.

### Privacy & security (by design)
- Your health data is **owner-scoped end-to-end** — every query is filtered by your account on the server; another user's data is never even read.
- Optional **two-factor authentication**, per-device session list with revoke, and **"Sign out everywhere"** that instantly kills all sessions on all devices.
- Optional **biometric app lock** in the mobile shells (Face ID / fingerprint; nothing biometric is stored by the app).
- Export everything (JSON/CSV) or delete your account and all data with a password re-confirmation.
- Free forever for core tracking. Pro only lifts *metered AI* ceilings (daily scans/coach questions) and the active-program limit — manual logging, history and exports are never gated.

## Mobile apps

| Platform | Status |
|---|---|
| **Web app (PWA)** | ✅ Live now at the link above — installable on Android & iOS home screens |
| **Android app** | ✅ Built & verified on real hardware — sideload the APK today (below), Play Store submission pending your developer account |
| **iOS app** | 🔨 Sources complete (incl. HealthKit sync); needs one Mac/Xcode build session, then TestFlight/App Store |
| **Wear OS** | ✅ Glance app showing today's steps (builds clean; separate listing later) |
| **watchOS** | 🔨 Sources packaged; needs the same Mac session |

**Android today (sideload):**
1. Build the APK (see *For developers* → *Android build* below), or copy a release APK built from this repo.
2. Transfer it to your phone, tap it, and allow "install unknown apps" when Android asks.
3. Sign in — GPS recording works with the location permission, step sync needs the Health Connect permission (granted in-app on first sync). After that first sync, automatic sync re-runs in the foreground and about hourly in the background.

## For developers

### Quick start (full local stack)

```bash
# 1. Backend + PostgreSQL via Docker (backend on :8080)
docker compose up --build

# 2. Frontend (repo root, new terminal)
npm install
npm run dev            # http://localhost:5173
```

Then copy `.env.example` → `.env` if you need non-defaults, and open http://localhost:5173. The frontend talks to `VITE_API_BASE_URL` (default `http://localhost:8080/api/v1`).

### Everyday commands

| Command | What it does |
|---|---|
| `npm run dev` | Frontend dev server (hot reload) |
| `npm run type-check` | TypeScript check only |
| `npm run build` | Type-check + production frontend build → `dist/` |
| `npm test` | Frontend test suite (Vitest) |
| `npm run preview` | Serve the production build locally |
| `mvn test` (in `backend/`, JDK 21) | Backend suite (MockMvc + Testcontainers PostgreSQL — needs Docker) |
| `node tests/e2e/smoke.mjs` | Browser smoke against production (set `E2E_EMAIL`/`E2E_PASSWORD` for logged-in checks) |
| `python make_voiceover.py && python render.py` (in `promo-video/`) | Regenerate the 60s promo video |

### Android build

```bash
# from repo root — VITE_API_BASE_URL is baked in at build time (must be the live backend)
set VITE_API_BASE_URL=https://fittrack-backend-5lz2.onrender.com/api/v1   # Windows; export on macOS/Linux
npm run build
cd native && npx cap sync android
cd android && gradlew assembleRelease   # sideloadable APK, or bundleRelease for Play
```

Release signing reads `native/signing/key.properties` (gitignored; generate once with `scripts/generate-upload-keystore.ps1`). **Back up `native/signing/` — updates must be signed with the same key.** Without `google-services.json` the build degrades gracefully (push stays off, nothing crashes).

### Configuration (the short version)

Full, commented list in [`.env.example`](.env.example). The groups that matter:

| Group | Key variables | Notes |
|---|---|---|
| Core | `APP_PRODUCTION`, `JWT_SECRET`, `TOKEN_ENCRYPTION_SECRET`, `DATABASE_URL/USERNAME/PASSWORD`, `CORS_ALLOWED_ORIGINS`, `FRONTEND_BASE_URL` | Production refuses to boot on dev-default secrets |
| AI (optional) | `AI_PROVIDER=openai\|gemini`, `OPENAI_API_KEY` or `GEMINI_API_KEY` + `AI_MODEL` | Without a key: coach falls back locally (labelled), scanning reports not-configured |
| Mail | `MAIL_ENABLED=true`, `MAIL_HOST/PORT/USERNAME/PASSWORD/FROM` | Brevo works out of the box; enables reset/verification mail |
| Storage | `STORAGE_PATH` *(default)* or `STORAGE_BACKEND=s3` + `STORAGE_S3_*` | Local disk by default; any S3-compatible store (AWS/R2/MinIO) optional, same DB keys |
| Integrations (optional) | `GOOGLE_*`, `FITBIT_*`, `STRIPE_*`, `FITTRACK_PUSH_ENABLED` + VAPID keys, `FCM_*` | Each activates only when its credentials exist |
| Plan ceilings | `FREE_SCAN_LIMIT_PER_DAY`, `FREE_COACH_LIMIT_PER_DAY` | Default 5/day; 0 disables |

**Never** put a secret behind a `VITE_` prefix — Vite inlines those into the public bundle.

### How it fits together

```
Browser / Android & iOS shells (Capacitor) / Wear OS
        │  HTTPS, JWT (15-min access + rotating refresh)
        ▼
Spring Boot 3.3 API  ──►  PostgreSQL 16 (Flyway migrations V1–V42)
        │
        ├─► Optional: AI provider (OpenAI-compatible or Gemini, backend-only)
        ├─► Optional: SMTP mail · Google sign-in · Fitbit OAuth · Stripe · Web Push / FCM
        └─► Private object storage: local disk (default) or S3-compatible
```

Design rules worth knowing:

- **Ownership from the token, never the client.** Every query is scoped by the JWT subject; child rows prove ownership through their parent.
- **No fabricated data.** Missing nutrition/health values render as gaps ("not recorded"), never zeros; distance is recomputed server-side from GPS points; AI never invents nutrition numbers.
- **Coach output is validated before it reaches you** — deterministic safety lexicon + structural checks, token streaming behind a safety hold-back, and target changes only apply on your explicit confirm (stale proposals are refused).
- **Offline-friendly:** the PWA shell caches for offline launch (never private data), mutations queue in IndexedDB and replay idempotently; in the Android shell, the in-app Health Connect sync aggregates per local day and uploads idempotent daily records on open/resume, every few minutes while open, and about hourly in the background via WorkManager, while the open Today tab polls Health Connect's today aggregate every 5 seconds for a live step count (the companion app uses a changes-token delta flow confirmed only after a successful upload).

### Project layout

```
src/            React frontend (views/, components/, lib/, features/)
backend/        Spring Boot API (Java 21), Flyway migrations in
                src/main/resources/db/migration (V1–V42), Dockerfile
native/         Capacitor Android/iOS shells, Health Connect plugin,
                companion apps (Health Connect Android, HealthKit iOS),
                Wear OS + watchOS sources, store assets
promo-video/    60s promo generator (MoviePy + Pillow + edge-tts)
scripts/        secret/VAPID generators, live-provider checks, backup/restore
docs/           architecture, deployment, store release, product decisions…
tests/          frontend suites + tests/e2e/smoke.mjs
```

### Testing

- **Backend:** 1,000 tests — unit + MockMvc acceptance against Testcontainers PostgreSQL (auth/TOTP, ownership matrix, scanner, coach, health ingest, push, billing, admin, calendar wire contract, backup/restore incl. the pinned V1–V42 chain).
- **Frontend:** 735 tests / 71 files — business logic plus real components with HTTP intercepted at the fetch boundary (server-shaped payloads, not friendly fixtures).
- **Browser smoke:** `node tests/e2e/smoke.mjs` against production (public pages always; logged-in checks when `E2E_EMAIL`/`E2E_PASSWORD` are set) — also runs weekly in CI.
- Live-provider calls (real AI/Google/Fitbit/Stripe/SMTP) are tested against fakes; use `scripts/qa-live-providers.ps1` to check a configured deployment reports ENABLED/DEGRADED/DOWN per integration.

### Deployment

Frontend → **Vercel**, backend + PostgreSQL → **Render** (Docker, blueprint in `render.yaml`). Live:

- App: https://fitness-tracker-sepia-nine.vercel.app
- API: https://fittrack-backend-5lz2.onrender.com (`/actuator/health`, API under `/api/v1`)

Step-by-step: [docs/DEPLOYMENT_VERCEL_RENDER.md](docs/DEPLOYMENT_VERCEL_RENDER.md) · production posture & rollback: [docs/PRODUCTION.md](docs/PRODUCTION.md) · readiness snapshot: [docs/DEPLOYMENT_READINESS.md](docs/DEPLOYMENT_READINESS.md).

## Honest status & limitations

- **Store apps not listed yet.** Android is sideloadable today; Google Play submission needs a developer account enrolment (checklist ready in [docs/store-release.md](docs/store-release.md)). iOS needs a Mac/Xcode build session first (`native/ios/`, widget/watch targets are documented GUI steps).
- **Native push is off until Firebase/APNs files exist** — by design and crash-safe: add `google-services.json` / `GoogleService-Info.plist` + Render `FCM_*` vars (runbook in `store-release.md`) to activate. Browser web push works with VAPID keys alone.
- **Garmin** cannot be self-served (partner-approved API only) — shown honestly as "needs server credentials" in-app.
- **Step sync needs a source:** permissions + reads are proven on real hardware, but counts appear only once Google Fit / Samsung Health / Fitbit sharing (or Apple Health) actually writes steps into Health Connect/HealthKit.
- **Free-tier hosting sleeps:** first request after idle can take ~60s (Render free). A paid instance removes this.
- **Known small print:** server-sent API error messages are English-only (the full UI is localized in 9 languages); the Privacy/Terms legal text is authoritative in English; refresh tokens live in browser localStorage (acknowledged trade-off, mitigated by rotation + "sign out everywhere").

## Documentation map

- [docs/DEPLOYMENT_VERCEL_RENDER.md](docs/DEPLOYMENT_VERCEL_RENDER.md) — deploy from scratch
- [docs/DEPLOYMENT_READINESS.md](docs/DEPLOYMENT_READINESS.md) — what's ready / what's operator-owned
- [docs/store-release.md](docs/store-release.md) — Play + App Store checklists, Firebase runbook, privacy answers
- [docs/PRODUCTION.md](docs/PRODUCTION.md) — env, security, backup/restore, rollback
- [docs/architecture.md](docs/architecture.md) · [docs/database.md](docs/database.md) · [docs/api.md](docs/api.md)
- [docs/adaptive-coach.md](docs/adaptive-coach.md) · [docs/guided-programs.md](docs/guided-programs.md) · [docs/food-scanner.md](docs/food-scanner.md) · [docs/food-catalog.md](docs/food-catalog.md)
- [docs/health-integrations.md](docs/health-integrations.md) · [docs/account-and-integrations.md](docs/account-and-integrations.md) · [docs/push-acceptance.md](docs/push-acceptance.md)
- [docs/product-decisions.md](docs/product-decisions.md) — why the guardrails are shaped the way they are
- [native/README.md](native/README.md) — mobile shells, signing, companion apps

---

Built with React + TypeScript, Spring Boot + PostgreSQL, and Capacitor. Privacy-first: your data belongs to your account — full stop.
