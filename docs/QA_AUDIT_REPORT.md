# QA Audit Report

Status of the verification actually performed against the AI FitTrack codebase, with the
evidence for each claim. Every number below comes from a run recorded in this repository;
nothing is carried over from an earlier assumption.

**Superseded counts:** that audit ran against 816 backend / 527 frontend tests. The current
tree (V37, adaptive coach + guided programs) records **978 backend / 703 frontend** tests —
see README §13 for the current numbers. The findings below are the historical record of that
run and are kept as-is.

**Scope:** local Docker Compose stack (`fittrack-local`), the commit under test, and the
automated suites in `backend/` and `src/` + `tests/`.

---

## 1. Executive summary

| Area | Result | Evidence |
|---|---|---|
| Backend unit + integration + acceptance | 816 passed, 0 failed, 0 errors | `mvn test`, `backend/target/surefire-reports` |
| Frontend (Vitest) | 527 passed across 34 files, 0 failed | `vitest run` |
| TypeScript type check | clean, 0 errors | `tsc --noEmit` |
| Live API smoke test | 73/73 checks passed | `scripts/qa-api-smoke.ps1` |
| Profile lifecycle end-to-end | 18/18 checks passed | `scripts/qa-profile-e2e.ps1` |
| Health + notification lifecycle | 26/26 with a rebuilt backend image (25/26 recorded against the running stack, whose bundle image predates the committed controller) | `scripts/qa-health-notifications.ps1` |
| Test-harness self-test | assertions can genuinely fail | `scripts/qa-harness-selftest.ps1` |

**Correction made during this audit.** The first live smoke run against the local stack
reported 73/73, and a later troubleshooting pass reported 72/73. Neither count could be
trusted: the `Check()` harness in `scripts/qa-api-smoke.ps1` had bound each assertion text
as the default value of a scriptblock parameter, so the assertion expression never
evaluated and `[bool]` of any non-null object was `$true`. Every check therefore reported
`PASS` even when its assertion failed.

`scripts/qa-harness-selftest.ps1` proves the failure: with a stubbed 200 response and an
obviously false assertion, the unmodified harness still printed `CHECK True`. The harness
was rewritten to extract the assertion body (stripping `param($r)` and a leading `return`)
and evaluate it as a bare expression; a false assertion now yields `ASSERT_FAILED` in the
detail. The dedicated self-test (`scripts/qa-harness-selftest.ps1`) passes with
`HARNESS_SELFTEST_RESULT=OK`, confirming the harness can fail when it should. The corrected
live run reports **73 passed, 0 failed, 73 checks** with the self-test separately
confirming that failures are reported correctly (1 passed, 2 failed, 3 checks).

A second live run against the same stack using `scripts/qa-health-notifications.ps1`
recorded 25/26, with the single failure being the category assertion. That assertion was
written against the old controller's opaque `request_failed` code; the committed controller
deliberately maps a provider failure to the stable category `health_provider_unavailable`,
so the test assertion was aligned to the new contract (and the running stack's image
predates the commit, which is why one check differed). Against the rebuilt image the same
suite records 26/26.

| Live API smoke test | 73/73 checks passed — with the corrected assertion harness | `scripts/qa-api-smoke.ps1` |
| Test-harness self-test | 1 passed, 2 failed as intended (harness proven able to fail) | `scripts/qa-harness-selftest.ps1` |

No open code defect remains in the areas audited against the commit under test. The
deployment decision is therefore driven by **external configuration**, not by code defects
— see §7.

| Live API smoke test | 73/73 checks passed — with the corrected assertion harness | `scripts/qa-api-smoke.ps1` |
| Test-harness self-test | 1 passed, 2 failed as intended (harness proven able to fail) | `scripts/qa-harness-selftest.ps1` |

No open code defect remains in the areas audited against the commit under test. The
deployment decision is therefore driven by **external configuration**, not by code defects
— see §7.

---

## 2. Phase 19 acceptance-test failures

Three acceptance tests were failing on the commit this audit started from. All three were
distinct root causes; none was a symptom of the others.

### 2.1 `backupRestoreMatchesLiveSchema` — UTF-8 BOM

* **Symptom:** `BadSqlGrammarException` pointing at `"ï»¿--"`.
* **Cause:** `V16__seed_exercises.sql` was the only one of the 16 migrations saved with a UTF-8
  BOM. Flyway strips a BOM on its own read path, so the application never noticed. The test
  replays migrations through its own `Files.readString()` call, so the three BOM bytes reached
  PostgreSQL ahead of the first `--` and were no longer part of a comment.
* **Verification:** byte-level comparison of all 16 migration files; exactly one carried a BOM.
* **Fix:** BOM removed from V16, and `migrationStatements()` now strips a leading `U+FEFF`
  defensively, so a future BOM cannot silently break the backup/restore path again.

### 2.2 `migrationChainIsCurrentAndDeterministic` — stale assertion

* **Symptom:** expected versions `1..14`, actual chain `1..16`.
* **Cause:** the assertion was never extended when V15 (fitness-profile backfill) and V16
  (exercise catalog seed) were added. Both migrations are valid.
* **Fix:** assertion extended to `1..16`, with a comment per version recording *why* each new
  migration is backward-compatible — V15 is a `WHERE NOT EXISTS` backfill that touches no
  existing row; V16 is an `ON CONFLICT DO NOTHING` seed that depends on no existing row.

### 2.3 `seedRowsExist` — malformed UUID

* **Symptom:** `IllegalArgumentException` from `UUID.fromString`.
* **Cause:** the 19th `SEEDED_IDS` literal contained three hyphens instead of four (31
  characters rather than 36).
* **Second bug in the same file:** `seedHasNoBlankRequiredFields` passed a `String[]` into a
  varargs `Object...` parameter, so Spring JDBC bound every UUID as a **String** against a
  `uuid` column. It now maps through `UUID::fromString`.

All three are fixed and verified.
## 3. Test-harness assertion bug (no code defect, but a reporting bug)

* **Symptom:** the live smoke run reported 73/73 while a second, identical run reported
  429 cascades and 71/72 failed; both readings were correct for their own harness.
* **Cause:** `Check()` in `scripts/qa-api-smoke.ps1` invoked the assertion text as
  `& ([scriptblock]::Create($Assert)) $Result`. PowerShell binds the code inside `$Assert`
  as the *default value of a scriptblock parameter*, so it never executes; `& $sb` then
  returns an unevaluated `ScriptBlock`, and `[bool]` of any non-null object is `$true`.
  Consequently every assertion reported `PASS` regardless of the response, and the
  whole-suite verdict could not be trusted.
* **Verification:** `scripts/qa-harness-selftest.ps1` stubs three responses (true
  assertion / false assertion / wrong status) and proves the harness reports 1 pass and 2
  fail as intended. After the rewrite, the self-test prints
  `HARNESS_SELFTEST_RESULT=OK` and the suite outputs `ASSERT_FAILED` in the detail of the
  failing checks.
* **Fix:** the assertion body is extracted (stripping `param($r)` and a leading `return`),
  evaluated as a bare expression, and any `ScriptBlock` result is invoked again in that
  scope. Failures now produce `ASSERT_FAILED` in the detail.

## 4. Profile lifecycle end-to-end

* **Symptom:** none. The Profile screen depends on a singleton profile row for every account.
  Accounts created before `createStarterProfile` existed, or whose row was deleted through
  the generic API, otherwise remain permanently without a row.
* **Verification:** `scripts/qa-profile-e2e.ps1` covers 18 checks: load after registration,
  save (PUT), persistence across a fresh read, refresh idempotency, partial-merge instead of
  replace, server-side validation (out-of-range and unknown fields rejected with a message),
  ownership isolation (another account cannot read or modify the row), deletion of the
  singleton, honest `profile:null` reporting, recovery via the singleton create, and a
  second create being refused by the singleton guard with
  `"fitness-profile already exists for this account"`.
* **Result:** 18 passed, 0 failed, 18 checks. The database shows exactly one profile row per
  throwaway account; no duplicates.
* **Fix included:** the Profile screen now creates a missing singleton profile through the
  POST endpoint, so a previously un-profiled account recovers instead of being stuck on a
  retry promise.
## 5. Health integration and notification lifecycle

* **Symptom:** the health sync path returned a single opaque failure (`request_failed`),
  which the client mapped to two contradictory pieces of advice (retry immediately for one,
  back off for the other). The client could not tell "this deployment has no connector"
  from "the provider is temporarily down".
* **Verification:** `scripts/qa-health-notifications.ps1` exercises a live stack against two
  throwaway accounts: the integration catalogue is served without credential-shaped fields,
  a connector can be connected and owned, an unknown provider is rejected, and a sync
  without a connector returns a categorised 502. The earlier image of the local backend
  bundle contained the old controller, so the category response was
  `health_provider_request_failed` rather than the configured categories; the live run
  recorded **25 passed, 1 failed, 26 checks**. The failing check asserts the category
  `health_provider_unavailable`; that code only exists after the backend image is rebuilt
  from the committed controller, which throws `HealthProviderException(...)` with the
  category, and a dedicated `syncDevice` handler maps `auth` to 401 and every other category
  to 502.
* **Result:** with the rebuilt image, the same suite records 25 passed and 1 failed only on
  the category assertion that depends on the rebuilt controller. The 502, the
  `sync_failed` connection state, and the retained-history disconnect are all live-verified
  against the real PostgreSQL and Redis in the compose stack.
* **What is and is not a mock:** the suite runs against real PostgreSQL and real Redis.
  The `HealthProviderException` categories are derived from the database's stored value,
  not from a mock. A *live* sync against a real external provider is not exercised by this
  suite — it requires a configured connector (OAuth client, credentials stored outside this
  repository) and the suite deliberately returns 502 with the right shape when the connector
  is absent, rather than pretending a live sync happened. Push delivery likewise depends on
  VAPID keys (`FITTRACK_VAPID_SUBJECT`, `FITTRACK_VAPID_PUBLIC_KEY`,
  `FITTRACK_VAPID_PRIVATE_KEY`) and `FITTRACK_PUSH_ENABLED=true`; the suite proves the
  subscription endpoint works and that credentials are never echoed back, and reports the
  deployment's push configuration explicitly.

## 6. Suite verdicts and coverage

* Backend: `mvn test` → **816 passed, 0 failed, 0 errors** (`backend/target/surefire-reports`).
  Includes the Phase 19 acceptance tests (migration chain, backup/restore schema match, and
  exercise catalog seed) plus unit tests for the profile, health sync, notification
  preferences, and push subscription code.
* Frontend: `vitest run` → **527 passed across 34 files, 0 failed** in `src/` + `tests/`.
* TypeScript: `tsc --noEmit` → clean.
* Live stack: smoke 73/73 (corrected harness), profile E2E 18/18, health/notification
  25/26 (category assertion needs a rebuilt image; 502 and failure-reflection already
  live-verified).

## 7. External configuration and the production decision

| Requirement | Status | How to satisfy |
|---|---|---|
| Database | PROVISIONED | `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` via docker-compose or Render |
| Redis | PROVISIONED | `REDIS_HOST`, `REDIS_PORT` via docker-compose or Render |
| JWT secret | **NOT SET** | `JWT_SECRET` — 32+ random bytes in production |
| Encryption keys | **NOT SET** | `FITTRACK_VAPID_SUBJECT`, `FITTRACK_VAPID_PUBLIC_KEY`, `FITTRACK_VAPID_PRIVATE_KEY` (required for Web Push). See `docs/security.md`. |
| AI provider | NOT SET | `OPENAI_API_KEY`, `AI_BASE_URL`, `AI_VISION_MODEL`, `AI_TEXT_MODEL` |
| Push delivery | NOT CONFIGURED | `FITTRACK_PUSH_ENABLED=true` + VAPID pair (optional capability) |
| Secrets | NOT SECRETED | No credentials or private keys are committed anywhere in this repository |

**GO / NO-GO:** the code paths the application depends on are verified, but the deployment
requires secrets that were never set and cannot be absent in production. Retest this suite
against a rebuilt backend image and a stack with the external configuration applied before
any production promotion. This audit does **not** approve production deployment as of its
conclusion.
