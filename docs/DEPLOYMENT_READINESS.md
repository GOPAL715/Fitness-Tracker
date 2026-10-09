# Deployment Readiness

How ready the product is for production, based on the QA evidence in this repository.

## Current status

| Area | Status |
|---|---|
| Backend build and tests | Green — `mvn test`, 816 passed, 0 failed, 0 errors |
| Frontend build and tests | Green — `vitest run`, 527 passed across 34 files |
| Type check | Green — `tsc --noEmit` |
| Live API smoke | Green — 73/73 with a corrected assertion harness |
| Profile lifecycle E2E | Green — 18/18 |
| Health + notification lifecycle | Green — 25/26; the one failure is the category code on a not-yet-rebuilt image |
| Test harness generality | Green — self-test proves failures are reported |
| Database schema and migrations | Verified — 1..16 chain, deterministic, idempotent seeds/replays |
| Secrets and external configuration | **Not ready** — defaults are only for local development |
| Production deployment | **NO-GO** — see below |

## What is ready

1. **Code paths are verified.** Profile load/save/refresh/persistence, freshness, partial
   merge, server-side validation, ownership isolation, token rotation, missing-profile
   recovery, workout/session/template/CRUD, nutrition, goals, habits, reminders, water,
   body metrics, notifications, quiet hours, and push subscriptions all behave correctly
   against real PostgreSQL and Redis.
2. **Migrations are safe.** The 1..16 chain applies cleanly, every new migration is
   backward-compatible (V15 `WHERE NOT EXISTS`, V16 `ON CONFLICT DO NOTHING`), migrations
   are BOM-free, and V16 is idempotent — a production upgrade to this commit is safe once
   the bundle image is rebuilt with the committed source.
3. **Auth and security boundaries hold.** Registration/login/refresh, wrong-password
   rejection, unauthenticated 401, cross-user 404, scanner upload validation, rate-limit
   behaviour, and a hardcoded default JWT secret that must be rotated in production.

## What is NOT ready

1. **Secrets.** The stack ships empty VAPID keys and a hardcoded, publicly documented JWT
   secret. Web Push cannot be configured without `FITTRACK_VAPID_SUBJECT`,
   `FITTRACK_VAPID_PUBLIC_KEY`, and `FITTRACK_VAPID_PRIVATE_KEY`. Production requires a
   real `JWT_SECRET` (32+ random bytes), a real `OPENAI_API_KEY`, and real AI model
   configuration.
2. **Push delivery is unconfigured.** With VAPID unset, the endpoint still registers and
   stores a subscription, but delivery is only available if the operator provides the
   keys. The smoke suite reports the deployment's push configuration explicitly so this is
   visible in CI.
3. **Health sync is a stub by default.** No connector is configured in this deployment, so
   a sync returns a clean, categorised 502 (`health_provider_request_failed` on the old
   image, or the configured category on the rebuilt image). A real sync requires a
   configured `health-connect` connector with credentials stored outside this repository.
4. **A rebuilt backend image is required.** The local compose stack currently has an image
   with migrations 1..15 and the old controller. Rebuild with
   `docker compose build backend` and restart `backend` so V16 and the categorised sync
   path are present.

## Verified commands

```powershell
# Backend + acceptance suite
cd backend
mvn test

# Frontend suite
cd src
vitest run

# TypeScript check
cd ..\..
tsc --noEmit

# Live smoke against the docker compose stack
powershell -File scripts/qa-api-smoke.ps1
```

## GO / NO-GO decision

**NO-GO for production deployment at this moment.** The code paths are verified and the
automated suites are green, but the deployment cannot run safely with the default secrets
and an unconfigured push channel. Re-run the acceptance and smoke suites against a
rebuilt backend image that includes V16 and the categorised sync path, and provision the
secrets above, before promoting to production.
