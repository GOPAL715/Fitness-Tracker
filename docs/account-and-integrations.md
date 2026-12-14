# Account features and optional integrations — activation guide

Everything below is implemented in code and covered by tests. Features marked
**configure-to-activate** follow the same pattern as the AI providers and web push:
unset safely degrades (the UI hides the entry point or explains itself), set enables it.
No secret belongs in `VITE_*` variables — Vite inlines those into the browser bundle.

## Password reset & email verification

- **Endpoints:** `POST /auth/forgot-password` (enumeration-safe: same 200 either way),
  `POST /auth/reset-password`, `POST /auth/verify-email`, `POST /auth/resend-verification` (auth).
- **Tokens:** SHA-256-hashed, single-use, purpose-scoped (`auth_action_tokens`, V17);
  reset tokens live 30 min and revoke every refresh token on use; verification tokens 24 h.
- **Mail:** set `MAIL_ENABLED=true` + `MAIL_HOST/PORT/USERNAME/PASSWORD/FROM` and
  `FRONTEND_BASE_URL` to the public app origin (emailed links are built from it).
  Without SMTP, production logs a startup warning and links are never delivered;
  `MAIL_LOG_LINKS=true` (development only) logs the full body locally.
- **Reference provider: Brevo.** The mailer is plain SMTP, so Brevo needs no code change:
  1. Create a Brevo account and verify a sender address (or authenticate your domain —
     SPF/DKIM/DMARC records from Brevo's Domains page; strongly recommended so reset
     mail does not land in spam).
  2. Generate an SMTP key (Settings → SMTP & API → SMTP). Note the **SMTP login** shown
     there (newer accounts look like `xxxxx@smtp-brevo.com`) — it is not always your
     account email.
  3. Set on the backend: `MAIL_ENABLED=true`, `MAIL_HOST=smtp-relay.brevo.com`,
     `MAIL_PORT=587`, `MAIL_USERNAME=<SMTP login>`,
     `MAIL_PASSWORD=<SMTP key>` (the key, not your password or an API v3 key),
     `MAIL_FROM=<a sender Brevo has verified for this account>`.
  4. If the host blocks outbound 587, use port `2525` (same STARTTLS), or `465` with
     `MAIL_SMTP_SSL=true` and `MAIL_SMTP_STARTTLS=false`.
  5. Test: register a throwaway account with a real inbox, or use Profile → resend
     verification. Delivery shows in Brevo's activity log; failures log
     `Auth mail ... could not be sent` in the backend logs (the API still answers
     success by design, so the log/dashboard are the proof, not the response).
- Registration automatically sends the verification mail; Profile shows a resend action
  while `emailVerified` is false.

## Google sign-in

- Set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (OAuth **Web** client in Google Cloud Console).
- Register the redirect URI `<FRONTEND_BASE_URL>/auth/callback`.
- Accounts are find-or-create by verified email; `/auth/oauth/google/config` reports
  `enabled:false` (button hidden) until both values are set.

## Fitbit sync

- Register an app at dev.fitbit.com with redirect URI
  `<FRONTEND_BASE_URL>/health/fitbit/callback`; set `FITBIT_CLIENT_ID/SECRET`.
- Connect (Profile → Health integrations → Fitbit → Connect) runs OAuth with a
  per-user single-use `state`; tokens are stored AES-GCM-encrypted (`provider_oauth_tokens`, V18).
- Sync pulls the last 7 days of activity + sleep into `daily_metrics` as
  `source='fitbit'` provider rows (the canonical view ranks them); Disconnect deletes
  the stored credentials and the device row. Imported history stays in `daily_metrics`.

## Billing (Pro subscription, Stripe)

- Set `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` (a recurring Price), `STRIPE_WEBHOOK_SECRET`.
- Point a Stripe webhook at `<backend>/api/v1/billing/webhook` for
  `checkout.session.completed`, `customer.subscription.updated`,
  `customer.subscription.deleted`, `invoice.payment_failed`.
  Signatures are verified (HMAC, 5-minute tolerance) before any event is trusted.
- `app_users.plan/subscription_status/...` (V19) mirrors Stripe; the Profile
  Subscription card appears only when billing is enabled, Upgrade goes to hosted Checkout.

## Admin panel

- Set `ADMIN_EMAILS=you@example.com,...` (validated at production startup), or insert an
  `ADMIN` row into `user_roles` for the user. The Admin tab appears only for admins;
  `/api/v1/admin/*` re-checks on every request. No endpoint grants admin.

## Web push activation

`npm run generate-vapid` prints a self-verified P-256 key pair as ready-to-paste env
lines. Set `FITTRACK_PUSH_ENABLED=true` plus the keys and `FITTRACK_VAPID_SUBJECT`;
delivery also needs HTTPS and browser notification permission.

## Native companion apps — source delivered 2026-12-14, build pending SDKs

Android Health Connect and Apple HealthKit companions now exist as **source** in
this repo (`native/health-connect-android/`, `native/healthkit-ios/`), implementing
the ingest contract below — including delta sync (Health Connect changes API /
HKAnchoredObjectQuery with deletion reconciliation) and background wakes
(WorkManager periodic worker / HKObserverQuery + BGAppRefreshTask). They are
**not compiled here** — this environment has no
Android SDK/Xcode and no Apple Developer account — so the first build happens on a
machine with those toolchains (see each README for the exact steps and the honest
limitations of the design):

- The server halves were already done and contract-tested: device registration, record ingest
  (`POST /health/devices/{id}/records`: steps, active calories, weight, body fat for Health
  Connect), timezone handling and sync. The companions implement exactly that contract;
  nothing server-side was waiting on them.
- Fitbit (implemented) covers the "automatic sync" need for users who have one; manual entry
  remains the universal fallback, and Apple Health export import needs no companion at all.

Until the companions are built and run on real phones, the integrations catalogue keeps
describing them honestly as needing the mobile app (source in-repo, build pending).

## Not implementable inside this repo (external prerequisites)

| Feature | Blocker |
|---|---|
| Garmin sync | Garmin Connect API is partner-approved only; there is no self-serve OAuth app registration for arbitrary deployments. The catalogue entry remains honestly "needs server credentials". |
| Apple Health | No web API exists; it needs a native iOS app (HealthKit) that posts to the same ingest contract a companion app would use. |
| Android Health Connect (phone side) | The server ingest/sync endpoints are ready and tested, but the Android app that reads Health Connect and pushes records is a separate project (not in this repo). Metrics accepted: steps, active calories, weight, body fat. |
| AI Coach / photo scan activation | Code-complete; needs `OPENAI_API_KEY` (with a supported `AI_MODEL`) or `AI_PROVIDER=gemini` + `GEMINI_API_KEY`. Without a key the Coach tab falls back to a labelled local summary and the scanner shows a safe configuration message. |
