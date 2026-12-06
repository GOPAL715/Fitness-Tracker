# Deploying AI FitTrack — Render (backend) + Vercel (frontend)

No custom domain is required: Render gives you an `*.onrender.com` backend URL and Vercel
gives you a `*.vercel.app` frontend URL. The sequence below avoids the chicken-and-egg
between `VITE_API_BASE_URL` (build-time, frontend) and `CORS_ALLOWED_ORIGINS` (backend).

## 0. Generate the local secrets (once)

```bash
node scripts/generate-production-secrets.mjs
```

Writes `.env.production.local` (gitignored, values never printed): JWT secret,
token-encryption secret and a VAPID key pair. Keep the other provider credentials
(OpenAI/Gemini, SMTP, Google, Fitbit, Stripe) ready to paste from their dashboards.

## 1. Backend on Render (Blueprint)

1. Push this repo to GitHub (already done — `main` is current).
2. Render Dashboard → **New → Blueprint** → select this repo. Render reads `render.yaml`:
   a Docker web service (`backend/Dockerfile`) + a free Postgres database, with
   `DATABASE_URL/USERNAME/PASSWORD` wired from the database and `JWT_SECRET` /
   `TOKEN_ENCRYPTION_SECRET` generated for you — or paste yours from
   `.env.production.local` instead (delete the `generateValue` entries first if so).
3. For every `sync: false` variable Render prompts you, paste values from
   `.env.production.local` or the provider dashboards. Leave provider secrets blank
   for now if you don't have them yet — the backend boots degraded-by-design
   (AI/mail/Google/Fitbit/Stripe/push simply report "not configured").
   Set `ADMIN_EMAILS` to your email so the Admin tab appears for you.
4. `CORS_ALLOWED_ORIGINS` and `FRONTEND_BASE_URL`: put a placeholder for now
   (e.g. `https://placeholder.vercel.app`) — you will update them in step 3.
5. Note the backend URL, e.g. `https://fittrack-backend.onrender.com`.
   First deploy takes a few minutes (Maven build inside Docker). Free web services
   sleep when idle — the first request after idle is slow; that is expected.

## 2. Frontend on Vercel

1. Vercel Dashboard → **Add New → Project** → import this repo. Root directory is the
   repo root; `vercel.json` already sets the build command, output directory and the
   SPA rewrite (extensionless routes → `index.html`, so `/privacy`, `/reset-password`
   etc. deep links work).
2. Environment variable (Production): `VITE_API_BASE_URL=https://<your-render-backend>/api/v1`
3. Deploy. Note the production domain, e.g. `https://fittrack.vercel.app`.

## 3. Wire the two together

1. Render → backend service → Environment: set
   - `CORS_ALLOWED_ORIGINS=https://<your-vercel-domain>`
   - `FRONTEND_BASE_URL=https://<your-vercel-domain>`
   Render redeploys on env change.
2. Smoke-test from your machine (backend must be awake):
   `powershell -File scripts/qa-live-providers.ps1 -BaseUrl https://<your-render-backend>/api/v1`
   Expect: account ENABLED, integrations ENABLED, everything else DEGRADED until
   provider credentials are added.
3. Open the Vercel URL, register, complete onboarding. Your Admin tab appears if
   `ADMIN_EMAILS` includes your email.

## 4. Turn features on, one at a time

Add credentials in Render env (each triggers a redeploy), re-run the smoke script:

| Feature | Env to add |
|---|---|
| AI Coach + food scan | `OPENAI_API_KEY` (or `AI_PROVIDER=gemini` + `GEMINI_API_KEY` + `AI_MODEL`) |
| Password-reset / verification mail | `MAIL_ENABLED=true` + `MAIL_*` (see `.env.example`) |
| Google sign-in | `GOOGLE_CLIENT_ID/SECRET`; register redirect `<vercel-domain>/auth/callback` in Google Console |
| Fitbit | `FITBIT_CLIENT_ID/SECRET`; register redirect `<vercel-domain>/health/fitbit/callback` |
| Stripe Pro | `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET` + webhook endpoint `<backend>/api/v1/billing/webhook` |
| Web push | `FITTRACK_PUSH_ENABLED=true` + VAPID values from `.env.production.local` |

## 5. Later: custom domain & scaling

- Vercel: add your domain to the project; Render: add it to the backend service and
  update `CORS_ALLOWED_ORIGINS` / `FRONTEND_BASE_URL` / `VITE_API_BASE_URL` to match.
- Render free Postgres expires after 30 days of inactivity — upgrade the database
  plan (or move off free) before real data matters. Backups: Profile → Security is
  account-level; database-level backup is `scripts/backup.sh` against a reachable pg_dump.
- Paid plan mirrors (Pro entitlements) are already enforced in code: free = 5 scans
  and 5 coach insights per day (`FREE_SCAN_LIMIT_PER_DAY` / `FREE_COACH_LIMIT_PER_DAY`).
