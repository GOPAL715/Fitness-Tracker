-- V40: calendar subscription tokens for ICS feeds.
--
-- A token is a long random secret the user pastes into Google/Apple Calendar as a
-- subscription URL. Only its SHA-256 hash is stored, so a database leak does not hand
-- out feed URLs. Tokens are bearer credentials for read-only calendar data: the feed
-- endpoint is public (no session) and resolves the owner from the hash alone, rotates
-- by delete+create, and is revocable at any time from Profile.

CREATE TABLE calendar_tokens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    token_hash char(64) NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz
);
CREATE INDEX idx_calendar_tokens_user ON calendar_tokens (user_id);
