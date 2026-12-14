# Product decisions (2026-12-14)

The deferred items from the Phase 22 audit and the upgrade roadmap, decided and
implemented. Each entry records the decision, what shipped, and what deliberately
remains open. Items needing the operator's keys, accounts, SDKs or a paid tier are
listed at the end — they are configuration, not code decisions.

## 1. AI output safety: deterministic lexicon, conservative by design

**Decision:** a mechanical post-validation check (`CoachOutputSafety`), not a model
classifier and not prompt-only trust. Five high-confidence pattern families are
withheld: definitive diagnosis, medication dosage (mg/mcg/ml with intake verbs or
frequency — gram-based nutrition advice is explicitly safe), self-prescription,
emergency negation ("no need to see a doctor", "push through chest pain"), and cure
claims. A hit replaces the whole payload with a generic withheld response before
anything is persisted or shown.

**Why not a broader classifier:** false positives on ordinary coaching language
("if pain persists, see a physio") would be worse than the residual risk of subtle
wording slipping through, and a learned classifier cannot be pinned by tests the way
a lexicon can (`CoachOutputSafetyTest` pins both the withhold cases and the safe
cases). The system instruction and structural validation remain the other layers.

## 2. Coach streaming: SSE lifecycle events, classic fallback

**Decision:** stream the request lifecycle, not tokens. The provider contract returns
a validated whole response, so token-by-token streaming would mean inventing partial
JSON. Instead both Coach surfaces gained SSE twins (`POST /coach/insights/stream`,
`POST /coach/conversations/{id}/messages/stream`) emitting `started`, 10-second
`working` heartbeats, then one `result` (byte-identical payload to the classic
endpoint) or `error` ({status, message} mirroring the classic contract). The web UI
streams the chat turn, shows the working status, and falls back to the classic
endpoint with the same idempotency key on transport failure only — safe because the
user turn is persisted before the provider call, so the retry replays.

## 3. Pro differentiation: AI ceilings + active programs; core tracking never gated

**Decision:** differentiation is about *metered/third-party-cost* features only.
Free: 5 food scans/day and 5 Coach insights/day (pre-existing entitlements), and —
new in this batch — **1 active guided program at a time** (`app.billing.free-active-programs-per-user`,
0 disables the gate). Pro: unlimited on all three. Per-minute/per-day token abuse
ceilings remain in force for everyone (they are anti-abuse bounds, not plan limits).
Manual logging, history, exports and reads are never gated on any plan.

## 4. Weekly reviews: in-app, deterministic, deduped

**Decision:** `WeeklyReviewService` produces one in-app notification per user per ISO
week (Mondays 08:05 server time, after the opt-in email digest), from the user's own
logged aggregates only — no AI call. Dormant accounts (no completed session or habit
check-in in 7 days) get nothing. The V38 `dedupe_key` unique partial index makes the
producer idempotent across re-runs/retries. This closes the producer gap for weekly
reviews; goal/PR notifications already existed.

## 5. Companion background sync + deletion reconciliation

**Decision:** both companions sync incrementally and in the background (source in
`native/health-connect-android/`, `native/healthkit-ios/`):

- Android: Health Connect changes API (upserts + deleted ids; token persisted only
  after a fully successful upload; 30-day full read as fallback) and a WorkManager
  periodic worker (6h, network-constrained, exponential backoff).
- iOS: HKAnchoredObjectQuery deltas (added + deleted samples, anchor persisted
  after success), HKObserverQuery with immediate background delivery, and a
  BGAppRefreshTask (~6h, iOS-discretionary).

Honest status unchanged in one respect: both are **uncompiled here** (no Android
SDK/Xcode on the build machine). First-build verification points are listed in each
README. Background timing is OS-discretionary on both platforms; delta reads make
any delayed run catch up exactly.

## 6. Garmin: not implemented (external blocker)

Garmin's Connect API is partner-approved only; there is no self-serve registration
for an arbitrary deployment. The integrations catalogue keeps describing it honestly
as needing server credentials. No code can close this from inside the repo.

## Addendum (2026-12-14, mobile completeness pass)

Implemented after store-readiness review, all pushed: native FCM push
(registration + env-gated delivery), biometric app lock (opt-in, native only),
verified deep links + `fittrack://` scheme, static shortcuts (Android) and App
Intents shortcuts (iOS), Android home-screen widget, on-device diagnostics
export, localized generic API errors, Android CI build + keep-warm workflows,
and captured store screenshots/feature graphic. Remaining operator items:
Firebase/APNs configuration for actual push delivery, Google signing SHA-256
in assetlinks after Play enrolment, Apple Team ID in the AASA file, iOS
WidgetKit extension target (Xcode GUI step), and a physical-device smoke pass.

## Still operator-owned (not code decisions)

- **Activation env vars on Render:** Brevo `MAIL_*`, AI provider key/model, VAPID +
  `FITTRACK_PUSH_ENABLED=true` (optional: Google, Fitbit, Stripe).
- **Toolchains/accounts:** Android SDK + JDK 17 and Xcode + Apple account to compile
  the companions and the Capacitor shell; signing/store accounts for distribution.
- **Render paid instance** to remove free-tier cold starts.
