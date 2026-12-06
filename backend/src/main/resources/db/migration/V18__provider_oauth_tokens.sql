-- OAuth tokens for health providers (Fitbit today). Tokens are stored
-- AES-GCM encrypted (see TokenCipher); only ciphertext ever rests in the DB.
CREATE TABLE provider_oauth_tokens (
    user_id          uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    provider         varchar(32) NOT NULL,
    external_user_id varchar(128),
    access_token     text NOT NULL,
    refresh_token    text,
    expires_at       timestamptz,
    updated_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, provider)
);
