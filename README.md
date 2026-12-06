# AI FitTrack

A multi-user fitness platform built with React, TypeScript, Vite, Spring Boot, and PostgreSQL.

AI FitTrack tracks training down to the individual set, nutrition down to the individual food item, daily
health metrics, habits and goals — and turns all of it into explainable insights and AI-assisted coaching.

---

## 1. Project overview

The app is organised around ten primary tabs (plus an admin-only tab):

| View | Purpose |
| --- | --- |
| **Today** | Daily readiness, recommended action, vitals, nutrition and habit snapshot |
| **Workouts** | Weekly plan, set-level logging, templates, exercise library, session history |
| **Progress** | Readiness/sleep/step/HRV trends, training volume, muscle balance, PRs, body measurements, goal progress, opt-in weekly leaderboard |
| **Nutrition** | Macro rings, manual meal composition (incl. barcode lookup), AI photo scanner, macro breakdown, weekly summary |
| **Reminders** | Recurring reminders with quiet hours, timezones and a per-occurrence delivery ledger |
| **Habits** | Daily habit check-ins, streaks, weekly rates, configurable reminders |
| **Goals** | Goal tracking with progress, trend and projected completion dates |
| **Coach** | AI coaching insights (with a labelled local fallback when no provider is configured) |
| **History** | Month calendar with per-day dots and full day summaries, plus a filterable timeline |
| **Profile** | Goals and targets, units preference, security (password, 2FA, sessions), device integrations, account export/deletion, privacy |
| **Admin** (admins only) | Deployment totals, account management and a full JSON backup download |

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
- **Backend:** Spring Boot 3.3, Java 21, PostgreSQL, Flyway
- **AI:** Optional OpenAI-compatible provider invoked only by the backend

---

## 4. Folder structure

```
src/
  App.tsx                    composition root: screen selection, tab state, view wiring
  main.tsx                   entry point, wraps App in AuthProvider
  index.css                  full design system and responsive rules
  components/
    ui.tsx                   ProgressRing, MiniBar, BarChart, Modal, EmptyState, SectionHeader, StatTile
    AppShell.tsx             header, navigation, footer, loading and error screens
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
  views/
    AuthScreen.tsx           sign in / sign up
    OnboardingScreen.tsx     first-run profile setup
    TodayView.tsx            dashboard
    WorkoutsView.tsx         workout hub (5 sub-tabs)
    SessionLogger.tsx        set/rep/weight logger
    ExerciseLibraryView.tsx  searchable exercise catalogue
    TemplatesView.tsx        workout template CRUD
    ProgressView.tsx         analytics
    NutritionView.tsx        nutrition logging
    FoodScannerModal.tsx     AI photo scanner with correction flow
    HabitsView.tsx           habits and reminders
    GoalsView.tsx            goal tracking
    CalendarView.tsx         month calendar, day summary and history timeline
    CoachView.tsx            AI Coach: window selection, question, structured insights
ProfileView.tsx          settings, device status, coach messages, privacy
public/
  manifest.webmanifest       PWA manifest
  sw.js                      service worker (app shell only, never caches private data)
tests/
  logic.test.ts              76 tests over the pure business logic
  appData.test.ts            22 tests over hydration, onboarding and tab config
docs/
  architecture.md            layering, data flow, key decisions
  food-scanner.md            scanner flow, validation, cost control
  database.md                tables, RLS patterns, indexes, migrations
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

Backend configuration is supplied to Spring Boot through the environment or a secret manager. The
optional AI provider is configured on the backend, never through a `VITE_` variable:

```
OPENAI_API_KEY=
AI_VISION_MODEL=
AI_TEXT_MODEL=
```

Without `OPENAI_API_KEY`, the app runs fully except for the two AI features, which return a clear
"not configured" message instead of failing silently.

---

## 7. Database migrations

The active backend uses Flyway migrations in `backend/src/main/resources/db/migration`. The historical
`supabase/migrations` directory is retained for reference and is not applied by the Spring backend.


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

---

## 11. AI architecture

The active backend exposes `POST /api/v1/coach/insights` through an `AiProvider` abstraction with two
selectable implementations: OpenAI-compatible (`AI_PROVIDER=openai`, the default) and a native Gemini
provider (`AI_PROVIDER=gemini`). Provider configuration, bounded retries with an optional fallback model,
usage accounting, per-user quotas and safe provider-error mapping are backend concerns; the browser
never receives an API key. Without a configured key the coach endpoint returns a safe configuration
error and the UI shows a clearly-labelled local fallback summary instead.

---

## 12. Running locally

```bash
npm install
npm run dev         # development server
npm run type-check  # type check only, without a build
npm run build       # type check + production build
npm run test        # run the test suite once
npm run preview     # preview the production build
```

## 13. Testing

583 frontend tests (Vitest + Testing Library, 47 files) cover the pure business logic and the
real components with HTTP intercepted at the fetch boundary; 899 backend tests cover the API
through MockMvc against a Testcontainers PostgreSQL (auth, ownership matrix, scanner, coach,
health ingest/Fitbit, reminders, push, billing webhooks, admin, import/export). Highlights:

- nutrition scaling, macro totals and food matching
- AI response validation, malformed input, confidence tiers
- image validation (type and size)
- volume, estimated 1RM, muscle distribution, weekly volume series
- readiness, training load, streaks, consistency
- goal progress including zero-span and decreasing goals
- habit streaks and gap handling
- the full scan-to-meal transformation, including a partially unmatched scan
- session and template hydration, including orphaned exercises and cross-session leakage
- onboarding detection and tab configuration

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

## 15. Troubleshooting

- **"AI FitTrack could not load your data"** — the database or network is unreachable; use Try again.
- **"AI analysis is not configured"** — the backend AI provider is not configured.
- **Empty screens after signing in** — expected for a brand new account; log data or use the
  seeded demo account.
- **Photo upload rejected** — only JPEG, PNG and WebP under 8 MB are accepted.

## 16. Security notes

- No secret is exposed through the frontend; backend secrets remain server-side.
- Scan objects are stored privately and scoped to the authenticated owner.
- Shared catalog rows (foods/exercises) cannot be deleted by users; custom entries can be added.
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
body fat) is ready, but the phone-side companion app is a separate project. Apple Health needs a native
iOS app, and Garmin's API is partner-approved only — all three are described honestly in the Profile
screen instead of being faked. See `docs/account-and-integrations.md`.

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
scanner returns a clear not-configured message and the Coach tab shows its labelled local fallback.
Everything else works.

**Not implemented:** friends/social graph, challenges and comments (an opt-in weekly leaderboard
exists), CSV *export* of metrics (import exists), light theme and localization (the UI is dark-only
English; colours are largely hardcoded), an in-app database restore (operational scripts only, by
design), and undo beyond the 10-second window on list deletions. Premium entitlements beyond the
Pro plan mirror are not enforced feature-by-feature yet.

**Verification status.** Backend acceptance (Testcontainers PostgreSQL) and frontend suites run in CI on
every push. Integration code paths (Google, Fitbit, Stripe, SMTP, AI providers, web push) are tested
against fakes/mocks; live-provider checks are a manual script (`scripts/qa-live-providers.ps1`) to run
against a configured deployment, and browser click-through harnesses live in `tests/e2e/`.

**Mutations use the Spring REST API.** Reads are centralized in `features/appData`; mutation modules call
versioned `/api/v1` resources. Composite endpoints (workout sessions, templates, meals) make the main
parent/child writes atomic; a few workflows still make multiple requests.

**Every mutation refetches everything.** `useAppData.reload()` re-reads all 20 queries after any change.
Simple and always correct, but more work than a targeted refresh.

**Bundle size.** The main JS chunk is about 450 kB before gzip (~120 kB gzipped). Route-level code splitting would help further.
