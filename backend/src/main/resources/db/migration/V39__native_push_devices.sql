-- V39: native (FCM/APNs) push device tokens for the store shells.
--
-- Web Push subscriptions live in push_subscriptions (V12, VAPID-encrypted endpoints).
-- The Capacitor shells receive pushes through Firebase Cloud Messaging (Android) and
-- APNs (iOS) instead, so their registration tokens are stored here: one row per token,
-- owned by the signed-in user, upserted on app start. A token that changes accounts
-- (shared/family device) moves to the new owner via the unique token key.
-- Delivery is env-gated (FCM_PROJECT_ID + FCM_SERVICE_ACCOUNT_JSON); with nothing
-- configured this table simply stays empty and web push behaves exactly as before.

CREATE TABLE native_push_devices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    token text NOT NULL UNIQUE,
    platform varchar(20) NOT NULL DEFAULT 'android',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_native_push_devices_user ON native_push_devices (user_id);
