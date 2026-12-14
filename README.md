# AI FitTrack

A multi-user fitness platform built with React, TypeScript, Vite, Spring Boot, and PostgreSQL.

AI FitTrack tracks training down to the individual set, nutrition down to the individual food item, daily
health metrics, habits and goals — and turns all of it into explainable insights and AI-assisted coaching.

---

## 1. Project overview

The app is organised around twelve primary tabs (plus an admin-only tab):

| View | Purpose |
| --- | --- |
| **Today** | Daily readiness, recommended action, vitals, nutrition and habit snapshot |
| **Workouts** | Weekly plan, set-level logging with rest timer, plate calculator and last-performance progression suggestions, GPS outdoor recording (run/walk/cycle/hike) with route history, guided multi-week programs that enroll into owned templates, templates, 39-exercise library, session history |
| **Progress** | Readiness/sleep/step/HRV trends, training volume, muscle balance, PRs, body measurements, goal progress, opt-in weekly leaderboard |
| **Nutrition** | Macro rings, manual meal composition (incl. barcode lookup and voice search), AI photo scanner, intermittent-fasting timer and history, macro breakdown, micronutrients (vitamin C, calcium, iron, potassium, vitamin A) with honest “not recorded” gaps, 3,165-food USDA catalog, weekly summary |
| **Reminders** | Recurring reminders with quiet hours, timezones and a per-occurrence delivery ledger |
| **Habits** | Daily habit check-ins, streaks, weekly rates, configurable reminders |
| **Goals** | Goal tracking with progress, trend and projected completion dates |
| **Coach** | Chat-based AI coaching over persisted conversations and user-controlled memory notes; suggested workout plans are previewed and applied to templates only on explicit confirm, with a labelled local fallback when no provider is configured. A deterministic, provider-free review can propose small, explained changes to calorie, protein, session, weekly-minute and step targets; nothing is written until the user applies it, stale proposals are refused, and missing data is shown as a gap instead of a guess |
| **History** | Month calendar with per-day dots and full day summaries, plus a filterable timeline |
| **Friends** | Find training partners by exact email, friend requests, friends list, friends' workout activity with comments |
| **Challenges** | Time-boxed goals (workouts/minutes/steps) with friend invites, participant comments and live leaderboards measured from tracked data; private by default, optionally public for discover-and-join |
| **Profile** | Goals and targets, units preference, theme (dark/light), security (password, 2FA, sessions), device integrations, account export/deletion, privacy |
| **Admin** (admins only) | Deployment totals, account management and a full JSON backup download |

Public pages (no sign-in required): `/privacy` (Privacy Policy) and `/terms` (Terms of Service),
linked from the sign-in screen — required by Google OAuth verification and Stripe.

---

## 2. Architecture

```
                       AI FITTRACK
                          |
     +--------------------+--------------------+
     |                    |                    |
  WORKOUTS            NUTRITION             HEALTH
     |                    |                    |
     |            +-------+--------+           |
     |            |                |           |
     |          Manual        AI Scanner       |
     |                              |          |
     |                       Food Detection    |
     |                              |          |
     |                       Portion Estimate  |
     |                              |          |
     |                      Nutrition Database |
     |                              |          |
     +--------------+---------------+----------+
                    |
              USER PROFILE
                    |
              GOALS & TARGETS
                    |
                ANALYTICS
                    |
              AI COACH
```

The React application calls the Spring Boot REST API with JWT authentication. PostgreSQL is the system of record; private scan storage is server-managed.

---

## 3. Tech stack

- **Frontend:** React 18, TypeScript (strict), Vite 8, hand-written CSS design system, lucide-react icons
- **Backend:** Spring Boot 3.3, Java 21, PostgreSQL 16, Flyway, Redis (optional, for shared rate limiting)
- **AI:** Optional OpenAI-compatible or Gemini provider (selectable via `AI_PROVIDER`), invoked only by the backend
- **Integrations (all config-gated):** SMTP mail (password reset/verification/digest), Google sign-in, Fitbit OAuth sync, Stripe subscriptions, Web Push (VAPID)
- **Deployment:** Vercel (frontend) + Render (backend/Postgres) — see §14

---

## 4. Folder structure

```
src/
  App.tsx                    composition root: screen selection, tab state, view wiring
  main.tsx                   entry point, wraps App in AuthProvider
  index.css                  full design system and responsive rules
  components/
    ui.tsx                   ProgressRing, MiniBar, BarChart, Modal (focus/Escape/ARIA), EmptyState, SectionHeader, StatTile, UndoBanner
    AppShell.tsx             header, navigation (Admin tab only for admins), footer, loading and error screens
    HealthIntegrationsPanel.tsx  server-driven provider catalogue + connect/sync/disconnect actions
    NotificationPreferencesPanel.tsx  reminder/delivery preferences + weekly digest opt-in
    MuscleMap.tsx          front/back body diagram highlighting primary/secondary muscles
  features/
    appData/
      appData.ts             all reads for the signed-in user + pure hydration joins
      useAppData.ts          loading lifecycle, derived metrics, water mutation
    navigation/
      tabs.ts                tab ids, labels and icons
  lib/
    api/                    versioned Spring Boot REST client
    supabase.ts             historical type compatibility; not a runtime client
    types.ts                 types and constants for the upgraded feature tables
    auth.tsx                 AuthProvider + useAuth hook
    insights.ts              readiness, training load, streaks, insights, recommendations
    workoutMetrics.ts        volume, estimated 1RM, muscle distribution, habit streaks
    nutrition.ts             deterministic nutrition maths, image validation and compression
    foodScan.ts              AI response validation, confidence labelling
    dailySummary.ts          dashboard roll-ups for nutrition and habits
    utils.ts                 date and number helpers
    healthProviders.ts       device provider contract, normalisation and merging
    units.ts                 imperial/metric display conversion (storage stays imperial)
    foodMatch.ts             conservative catalog matching shared with the backend scanner
    foodScanErrors.ts        safe scan-error mapping (closed vocabulary)
    coachFallback.ts         labelled local Coach summary when no AI provider is configured
    paths.ts                 reminder deep-link parsing shared with the service worker
    offline/                 IndexedDB mutation queue, sync engine, workout-sync replay
    push/pushSubscription.ts browser push subscribe/unsubscribe with honest state reporting
  views/
    AuthScreen.tsx           sign in / sign up / forgot password / Google sign-in
    AuthTokenScreens.tsx     password-reset, email-verification and Google/Fitbit callback screens
    LegalView.tsx            Privacy Policy and Terms of Service (/privacy, /terms)
    OnboardingScreen.tsx     first-run profile setup
    TodayView.tsx            dashboard
    WorkoutsView.tsx         workout hub (plan, set tracking, templates, library, history)
    SessionLogger.tsx        set/rep/weight logger
    ExerciseLibraryView.tsx  searchable exercise catalogue with demo media when catalogued
    TemplatesView.tsx        workout template CRUD + duplicate (atomic composite)
    ProgressView.tsx         analytics, body measurements, opt-in leaderboard
    NutritionView.tsx        nutrition logging, barcode lookup, manual meal composition
    FoodScannerModal.tsx     AI photo scanner with correction flow
    BarcodeScanner.tsx       camera barcode capture (BarcodeDetector) with manual fallback
    FriendsView.tsx          email search, friend requests and friends list
    ChallengesView.tsx       challenge creation, invites, discover and leaderboards
    HabitsView.tsx           habits and reminders
    GoalsView.tsx            goal tracking (progress, achieved/reopen, projected dates)
    CalendarView.tsx         month calendar, day summary and history timeline
    CoachView.tsx            AI Coach: window selection, question, structured insights
    RemindersView.tsx        reminder list and create/edit entry points
    ReminderDetailView.tsx   reminder detail + delivery history (deep-link target)
    ReminderFormModal.tsx    reminder create/edit/delete form
    NotificationSettingsView.tsx  browser facts + notification preferences centre
    ProfileView.tsx          profile, units, security (password/2FA/sessions), avatar,
                             CSV import/export, billing, account export/deletion, privacy
    AdminView.tsx            deployment totals, account management, JSON backup (admins only)
public/
  manifest.webmanifest       PWA manifest
  sw.js                      service worker (app shell only, never caches private data)
tests/
  logic.test.ts              pure business logic (insights, metrics, nutrition maths)
  appData.test.ts            hydration joins incl. the whole-payload live regression, tab config
  calendarView.test.tsx      calendar rendering against server-shaped fixtures
  authError.test.ts          auth error-message mapping
  offlineApiQueue.test.ts    offline mutation queueing + idempotent replay
  e2e/                       manual browser harnesses (not part of npm test)
docs/
  architecture.md            layering, data flow, key decisions
  food-scanner.md            scanner flow, validation, cost control
  adaptive-coach.md         closed-loop target review: rules, guards, API, gaps
  guided-programs.md        guided program catalog, enrollment copies, challenge visibility
  product-decisions.md      2026-12-14 decisions: safety lexicon, SSE streaming, Pro gates, weekly reviews
  database.md                tables, indexes, migrations
  PRODUCTION.md              production posture: env, security, backup, rollback
  DEPLOYMENT_VERCEL_RENDER.md  step-by-step Vercel + Render deployment
  account-and-integrations.md  activation guide for mail/Google/Fitbit/Stripe/admin/push
scripts/
  generate-vapid-keys.mjs    print a self-verified VAPID key pair as env lines
  generate-production-secrets.mjs  write .env.production.local (JWT/token/VAPID secrets)
  qa-live-providers.ps1      live ENABLED/DEGRADED/DOWN check per integration
  backup.sh / restore.sh     operational database backup/restore
supabase/
  config.toml                edge function declarations
  functions/
    analyze-food-photo/      vision analysis -> validated detections -> nutrition lookup
    weekly-coach/            week summary -> AI narrative -> stored review
  migrations/                applied database history
```

---

## 5. Local setup

```bash
npm install
npm run dev
```

---

## 6. Environment variables

Frontend configuration (used by the browser) — see `.env.example`:

```
VITE_API_BASE_URL=http://localhost:8080/api/v1
```

The frontend does not require Supabase URL or anon-key variables. Historical Supabase environment
variables may remain in migration material only and must not be used to configure the active app.

Backend configuration is supplied to Spring Boot through the environment or a secret manager.
`.env.example` documents every variable; the important groups are:

```
# Core (required in production)
APP_PRODUCTION=true
JWT_SECRET=<32+ chars>
TOKEN_ENCRYPTION_SECRET=<encrypts stored Fitbit tokens; falls back to JWT_SECRET>
DATABASE_URL= / DATABASE_USERNAME= / DATABASE_PASSWORD=
CORS_ALLOWED_ORIGINS=https://<frontend origin>
FRONTEND_BASE_URL=https://<frontend origin>

# AI (optional; without a key the Coach falls back locally and scanning fails safe)
AI_PROVIDER=openai|gemini
OPENAI_API_KEY=            # or GEMINI_API_KEY= with AI_MODEL / AI_SUPPORTED_MODELS
FREE_SCAN_LIMIT_PER_DAY=5  FREE_COACH_LIMIT_PER_DAY=5   # free-plan ceilings; Pro unlimited

# Account mail (required for reset/verification/digest delivery)
# Reference provider: Brevo — MAIL_HOST=smtp-relay.brevo.com MAIL_PORT=587, MAIL_USERNAME is
# the Brevo SMTP login, MAIL_PASSWORD its SMTP key, MAIL_FROM a Brevo-verified sender.
MAIL_ENABLED=true
MAIL_HOST= MAIL_PORT=587 MAIL_USERNAME= MAIL_PASSWORD= MAIL_FROM=

# Optional integrations (each activates only when its credentials are set)
GOOGLE_CLIENT_ID= / GOOGLE_CLIENT_SECRET=
FITBIT_CLIENT_ID= / FITBIT_CLIENT_SECRET=
STRIPE_SECRET_KEY= / STRIPE_PRICE_ID= / STRIPE_WEBHOOK_SECRET=
FITTRACK_PUSH_ENABLED=true  FITTRACK_VAPID_PUBLIC_KEY= / FITTRACK_VAPID_PRIVATE_KEY=
ADMIN_EMAILS=you@example.com
APP_REQUIRE_EMAIL_VERIFICATION=false
```

No provider key is ever a `VITE_` variable. `node scripts/generate-production-secrets.mjs`
creates the local secrets (JWT/token/VAPID) into a gitignored `.env.production.local`.
See `docs/DEPLOYMENT_VERCEL_RENDER.md` for the deployment sequence and
`docs/account-and-integrations.md` for per-provider activation.

---

## 7. Database migrations

The active backend uses Flyway migrations in `backend/src/main/resources/db/migration` (V1–V37:
schema, hardening, health sources, Health Connect, push subscriptions, reminder ledger,
notification preferences, food/exercise catalogs, auth action tokens, provider OAuth tokens,
billing mirror, account-feature columns, exercise demo media/animations/filmed demos,
user-owned custom foods, friendships and challenges, challenge and activity comments,
coach conversations, memories and proposals, fasting periods, GPS activity tracks, the
second exercise batch, per-food micronutrients, per-meal micronutrient totals, the
full validated USDA catalog expansion, user-confirmed adaptive target proposals, guided
programs and opt-in public challenge visibility). The historical `supabase/migrations` directory is
retained for reference and is not applied by the Spring backend. The chain's contiguity is
pinned by `BackupRestoreAcceptanceTest`.


---

## 8. Authentication

Authentication uses the Spring Boot API: email/password registration and login return a short-lived JWT
access token and a rotating opaque refresh token. The refresh token is stored by the client in localStorage
for the current implementation; this is an acknowledged browser-security limitation.

Account recovery is implemented: hashed, single-use, expiring tokens drive password reset (30 min,
revokes every session) and email verification (24 h), delivered by SMTP when `MAIL_ENABLED=true`
(see `docs/account-and-integrations.md`). Sessions are listed and revocable per device, passwords can be
changed while signed in (other sessions are revoked), account deletion re-confirms the current password,
and optional TOTP two-factor authentication (RFC 6238) can be enrolled from Profile. Google sign-in is
available when `GOOGLE_CLIENT_ID/SECRET` are configured. `APP_REQUIRE_EMAIL_VERIFICATION=true` makes
unverified password accounts unable to sign in until they verify.

---

## 9. Authorization architecture

Spring Boot derives ownership from the JWT subject. The client does not provide `user_id` for ownership.
Owned resources are scoped to the authenticated user in service queries; child resources prove ownership
through their parent chain. Shared exercise and food catalogs are read-only. There is no active Supabase
RLS layer in the Spring application.

The full security/ownership acceptance matrix is implemented as backend acceptance tests
(`AuthorizationMatrixAcceptanceTest`, `AcceptanceHttpTest`, and the per-feature suites).

---

## 10. Food scanner architecture

The active scanner is implemented by `ScannerController` and `ScannerService` in Spring Boot:

```
multipart file upload -> MIME/signature/size validation -> private owner-scoped storage
  -> persisted food_scan row
  -> backend AiProvider analysis and validation
  -> controlled food matching and server-side nutrition calculation
  -> user corrections through PUT /food-scans/{id}/items
  -> transactional confirmation creates meals and meal_items
  -> deletion removes the scan and stored object
```

The historical `supabase/functions/analyze-food-photo` implementation is retained as migration reference;
it is not called by the React runtime.

Key properties:

- Calories and macros always come from the nutrition database, never from the model.
- The original AI estimate is preserved; user corrections are stored in `confirmed_grams` and
  `user_edited`, so nothing is overwritten and the data stays auditable.
- Confidence is always surfaced, and low confidence triggers an explicit "may be uncertain" warning.
- Mixed and Indian dishes are supported because the prompt asks for component-level identification.
- Barcodes are a separate, non-AI path: the food picker resolves a scanned/typed code via
  `GET /api/v1/foods/barcode/{code}` (camera via `BarcodeDetector`, manual entry fallback). The
  seeded catalog ships without barcodes, so a catalog miss with a valid GTIN check digit falls
  back to Open Food Facts (public dataset, no key): the product is catalogued on first scan —
  per-100g macros, source recorded — and served from the catalog thereafter, which also makes
  it loggable in meals like any other catalog food. Invalid check digits never reach the
  provider; unknown codes and products without usable nutrition data get a clear "not found",
  never a guessed food, and provider outages surface as 502.

---

## 11. AI architecture

The active backend exposes `POST /api/v1/coach/insights` through an `AiProvider` abstraction with two
selectable implementations: OpenAI-compatible (`AI_PROVIDER=openai`, the default) and a native Gemini
provider (`AI_PROVIDER=gemini`). Provider configuration, bounded retries with an optional fallback model,
usage accounting, per-user quotas and safe provider-error mapping are backend concerns; the browser
never receives an API key. Without a configured key the coach endpoint returns a safe configuration
error and the UI shows a clearly-labelled local fallback summary instead.

Free-plan entitlements are enforced server-side: without a Pro subscription (mirrored from Stripe
webhooks), AI food scans and Coach insights are capped per day (`FREE_SCAN_LIMIT_PER_DAY` /
`FREE_COACH_LIMIT_PER_DAY`, default 5 each; 0 disables a ceiling). Manual logging is never gated.

---

## 12. Running locally

```bash
npm install
npm run dev         # development server (frontend only; point VITE_API_BASE_URL at your backend)
npm run type-check  # type check only, without a build
npm run build       # type check + production build
npm run test        # run the test suite once
npm run preview     # preview the production build
npm run generate-vapid   # print a VAPID key pair for web-push testing
```

Full local stack (PostgreSQL + Redis + backend) via Docker:

```bash
docker compose up --build          # backend on :8080, Postgres on :5432
powershell -File scripts/qa-live-providers.ps1   # ENABLED/DEGRADED/DOWN per integration
```

## 13. Testing

728 frontend tests (Vitest + Testing Library, 69 files) cover the pure business logic and the
real components with HTTP intercepted at the fetch boundary; 996 backend tests cover the API
through MockMvc against a Testcontainers PostgreSQL (auth incl. TOTP/recovery/Google, ownership
matrix, scanner, coach, health ingest/Fitbit, reminders, push, billing webhooks + entitlements,
admin, CSV import/export, calendar wire contract). Highlights:

- nutrition scaling, macro totals, micronutrient null-preserving maths and food matching
- the full 3,165-food USDA catalog counts, real per-100 g micronutrients and their gaps
- AI response validation, malformed input, confidence tiers
- image validation (type and size)
- volume, estimated 1RM, muscle distribution, weekly volume series
- readiness, training load, streaks, consistency
- goal progress including zero-span and decreasing goals
- habit streaks and gap handling
- the full scan-to-meal transformation, including a partially unmatched scan
- session and template hydration, including orphaned exercises and cross-session leakage
- whole-payload hydration and the snake_case wire contract (both caused live blank-screen
  crashes that fixture-only tests missed; regression tests now use server-shaped payloads)
- TOTP codes against the RFC 4226 test vectors, auth error mapping, offline queue replay
- onboarding detection and tab configuration
- reminder next-occurrence stamping on write, one-time reminders closing after firing, and the
  scheduler/delivery ledger end to end
- personal-record derivation from completed sessions (estimated 1RM) and goal/PR notifications
- Health Connect ingest dated by the stored timezone; auth rate-limit sub-budgets per intent;
  blank-AI-key reporting as `not_configured` on both providers
- adaptive target review: rule maths and bounds, honest gaps, atomic apply, stale-proposal
  conflict, cooldown, one-pending-per-user and cross-user 404
- guided programs (catalog shape, enrollment copying owned templates once, complete/drop
  lifecycle) and challenge visibility (private by default, public discover/join, invalid 400)

```bash
npm run test
```

A type error is a distinct failure from a failing test, so it is reported separately. The build runs
`tsc` too, but `type-check` on its own is what CI calls:

```bash
npm run type-check
```

Not covered by the automated suites: live calls to real AI/Google/Fitbit/Stripe/SMTP/push services
(those paths are tested against fakes). `scripts/qa-live-providers.ps1` verifies a configured
deployment end-to-end and reports ENABLED/DEGRADED/DOWN per integration; `tests/e2e/` holds manual
browser harnesses. CI (`.github/workflows/backend-acceptance.yml`) runs the backend suite and the
frontend type-check + tests + build on every push.

## 14. Deployment

Build with `npm run build` and serve `dist/`. The app is a static SPA; unknown routes fall back to
`index.html` (`public/_redirects`, plus `vercel.json` rewrites for Vercel). For the supported
Vercel (frontend) + Render (backend/Postgres) deployment, see
[docs/DEPLOYMENT_VERCEL_RENDER.md](docs/DEPLOYMENT_VERCEL_RENDER.md).

Current live deployment:

- Frontend: https://fitness-tracker-sepia-nine.vercel.app
- Backend: https://fittrack-backend-5lz2.onrender.com (`/actuator/health`, API under `/api/v1`)

`VITE_API_BASE_URL` is baked in at build time — after changing it in Vercel you must redeploy;
the bundle must contain the backend's `*.onrender.com` host (a missing suffix once pointed the
UI at a dead service). Backend env changes and each push to `main` redeploy automatically via
the Render Blueprint / Vercel Git integration.

## 15. Troubleshooting

- **"AI FitTrack could not load your data"** — the database or network is unreachable; use Try again.
- **"AI analysis is not configured"** — the backend AI provider is not configured.
- **Empty screens after signing in** — expected for a brand new account; log data or use the
  seeded demo account.
- **Photo upload rejected** — only JPEG, PNG and WebP under 8 MB are accepted.
- **Render returns 503** — check the service **Logs**: `APP_PRODUCTION=true` with a blank
  `CORS_ALLOWED_ORIGINS`/`JWT_SECRET` refuses startup by design. Free services also sleep when
  idle, so the first request after a pause can take ~1 minute.
- **Browser CORS errors** — `CORS_ALLOWED_ORIGINS` must be the exact frontend origin
  (`https://…`, no path, no trailing slash); `VITE_API_BASE_URL` changes need a Vercel redeploy.

## 16. Security notes

- No secret is exposed through the frontend; backend secrets remain server-side.
- Scan objects are stored privately and scoped to the authenticated owner.
- Shared catalog rows (foods/exercises) are read-only through the API — no create, update or
  delete — protecting catalog integrity for every account.
- TOTP secrets and Fitbit OAuth tokens are encrypted at rest (AES-GCM); password-reset and
  verification tokens exist only as hashes. Account deletion re-confirms the current password
  and cascades to all owned rows and stored objects.
- CORS origins are configured explicitly and are never a wildcard, because credentials are enabled.
- Rate limiting protects authentication, AI, scanner and general API traffic independently.

See [docs/PRODUCTION.md](docs/PRODUCTION.md) for the full production posture: rate limits, HTTP
headers, secrets, observability, backup and restore, deployment, account lifecycle,
troubleshooting, incident response and rollback.

---

## 17. Known limitations

**Device integrations need external apps or partner approval.** The integrations catalogue is served by
`GET /api/v1/health/integrations`, so what a person sees and what the backend accepts cannot drift.
Fitbit OAuth connect + 7-day activity/sleep sync is implemented and activates with
`FITBIT_CLIENT_ID/SECRET`. Android Health Connect's server ingest (steps, active calories, weight,
body fat) is ready, and the phone-side companion apps now exist as source
(`native/health-connect-android/`, `native/healthkit-ios/`) implementing that contract
with delta sync, deletion reconciliation and background wakes (WorkManager /
HKObserverQuery + BGAppRefreshTask) —
uncompiled here (no Android SDK/Xcode on this machine), so passive sync still needs a
first build on a machine with those toolchains. For Apple Health there
is a browser-side path that needs no native app: export from the Health app, unzip, and import
`export.xml` in Profile — it is parsed locally and aggregated into daily metrics (steps, sleep,
resting HR, HRV, active energy, workout minutes). Garmin's API is partner-approved only. GPS
outdoor recording (run/walk/cycle/hike) runs in the browser via geolocation with the server
recomputing distance from the track points; there is still no watch app or native passive sync.
The Capacitor store shells live in `native/` with generated Android/iOS projects checked in:
signed Android bundle builds verified (targetSdk 35), and the shells include native push
registration (FCM delivery env-gated like web push), opt-in biometric app lock, verified deep
links, home-screen shortcuts, and an Android widget fed by the app's aggregates. See
`docs/store-release.md` for both stores' submission checklists and `native/README.md`.

**Offline: shell cached, mutations queued, data online.** The service worker caches the app shell so
AI FitTrack opens without a connection, and deliberately never caches private health data. Workout
sessions queue through their dedicated path, and other JSON mutations that fail with a network error
are now persisted in the same IndexedDB queue and replayed on reconnect with their idempotency key
(auth, multipart uploads and reads never queue). The header shows a live
Online / Offline / Syncing / pending / failed / conflict indicator.

**Reminders are scheduled and accounted; push delivery needs VAPID keys.**
Full schedule, recurring days, quiet hours and per-user timezones are persisted, and delivery runs
through a `NotificationDeliveryProvider` with timezone-aware occurrences, per-occurrence database
idempotency and bounded retries. Browser push is implemented end-to-end (subscription management,
encrypted delivery, deep-link clicks) and activates with `npm run generate-vapid` keys plus
`FITTRACK_PUSH_ENABLED=true`; without them the config endpoint reports disabled and the UI explains why.

**AI features need a server key.** Without `OPENAI_API_KEY` (or Gemini via `AI_PROVIDER=gemini`) the
scanner returns a clear not-configured message and the Coach shows its labelled local fallback
(transient: never persisted into the thread as if AI had said it). Coach conversations and memory
notes persist either way — a failed send keeps your message, and retrying with the same key
resumes the exchange once a provider answers. Memory notes are always user-authored (injury,
equipment, schedule, goal, preference, fact); nothing is auto-extracted from chat. Every
provider response also passes a deterministic safety check (`CoachOutputSafety`): payloads
matching diagnosis/dosage/emergency-negation/cure-claim patterns are withheld and replaced
with a generic safe response before anything is persisted. Chat turns stream as SSE
lifecycle events with progress and safe classic-endpoint fallback. Everything
else works.

**Localization is complete for the UI:** nine locales (English, Hindi, Spanish, French, German,
Portuguese, Japanese, Korean, Chinese) cover every view — navigation, Friends, Challenges, Habits,
Goals, Reminders, Coach (including the templated local no-provider fallback sentences), History,
Today, Progress, Workouts, Nutrition and the AI/barcode scanners, Profile (health integrations and
notification settings included), Auth, onboarding, Admin, and the app-shell loading/sync states —
via the header language switcher (device-local, like the theme). Generated insight/review text
carries locale descriptors next to its English strings, so non-English locales render translated
templated sentences while English callers keep the original wording. Two honest exceptions:
server-sent API error messages (`ApiError`) are still English, and the Privacy/Terms legal body
text remains the English authoritative version (the pages note this in other locales). Also not implemented: an in-app database restore (operational scripts only, by design), and undo beyond
the 10-second window on list deletions. Free-plan ceilings are enforced server-side (daily
food scans and Coach insights, plus one active guided program at a time); Pro lifts those
three. Manual logging and reads are never gated. The social layer is
deliberately small: exact-email friend search (no directory browsing), friend-only challenge
invites, an activity feed of friends' completed workouts (commentable by the owner and their
friends only), and leaderboards that read only each participant's own tracked totals.

**Barcode coverage depends on Open Food Facts.** The seeded catalog carries no barcodes, so a
first scan of a real product is fetched from Open Food Facts and catalogued (shared across
accounts, source recorded); rescans hit the catalog. Coverage is that dataset's: crowd-sourced
products vary in completeness, items without energy data are not catalogued, and an OFF outage
surfaces as a temporary-unavailable error rather than a wrong food. Anything missing there can
still be added as a user-owned custom food (`POST /api/v1/foods/custom`, per-100g macros,
optional own barcode), visible only to its owner across app-data, lists, barcode lookup and
meal composition.

**Verification status.** Backend acceptance (Testcontainers PostgreSQL) and frontend suites run in CI on
every push. Integration code paths (Google, Fitbit, Stripe, SMTP, AI providers, web push) are tested
against fakes/mocks; live-provider checks are a manual script (`scripts/qa-live-providers.ps1`) to run
against a configured deployment, and browser click-through harnesses live in `tests/e2e/`. A full live
browser click-through was performed against the deployed app (Dec 2026), which surfaced and fixed
two blank-screen crashes (missing client-side hydration join; calendar DTO wire naming) — both now
have server-shaped regression tests on each side of the contract.

**Mutations use the Spring REST API.** Reads are centralized in `features/appData`; mutation modules call
versioned `/api/v1` resources. Composite endpoints (workout sessions, templates, meals) make the main
parent/child writes atomic; a few workflows still make multiple requests.

**Every mutation refetches the app payload — but not the shared catalog.**
`useAppData.reload()` re-reads the composite `/app-data` payload after any change. Since the
lite-catalog fix, reloads request `catalog=lite` (empty exercises, only the caller's custom
foods) and merge the session-cached shared catalog client-side, so a habit toggle no longer
re-downloads all 3,165 shared foods. User-owned rows are always re-read fresh.

**Bundle size.** Feature views are lazy-loaded per tab, and the eight non-English locale
dictionaries are separate per-language chunks loaded only when that language is selected, so
first load is the ~169 kB entry chunk plus the ~160 kB vendor chunk (~101 kB gzipped
combined); the remaining tab/modal chunks (Workouts, Nutrition, Profile, …) load on first
visit and are warmed after idle. Exercise demo
animations are vendored WebMs under `public/exercises/` (~2.7 MB total, loaded only when a
detail view is opened).
