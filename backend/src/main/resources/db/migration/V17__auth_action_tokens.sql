-- Password-reset and email-verification tokens. Only a SHA-256 hash of each
-- token is ever stored (same treatment as refresh tokens), tokens are
-- single-use (used_at), expiring, and scoped by purpose so a verification
-- token can never be replayed as a password reset.
ALTER TABLE app_users ADD COLUMN email_verified boolean NOT NULL DEFAULT false;

CREATE TABLE auth_action_tokens (
    id         uuid PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    purpose    varchar(32) NOT NULL,
    token_hash varchar(64) NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL,
    used_at    timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_auth_action_tokens_user_purpose
    ON auth_action_tokens (user_id, purpose);
