-- V41: per-user token version for global sign-out ("sign out of all devices").
--
-- Every access token carries the user's token_version at issuance (JWT claim "ver");
-- the authentication filter compares it against the current value on each request.
-- Sign-out-everywhere increments the version, which instantly invalidates every
-- access token issued before it, and additionally revokes all refresh-token rows
-- in bulk (SessionController revoke-all). Per-session revocation (single family)
-- is unchanged and still only kills refresh tokens.
--
-- Default 0 keeps pre-V41 access tokens valid until the user signs out everywhere
-- once: they carry no "ver" claim, which the filter reads as 0.

ALTER TABLE app_users ADD COLUMN token_version integer NOT NULL DEFAULT 0;
ALTER TABLE app_users ADD CONSTRAINT chk_app_users_token_version CHECK (token_version >= 0);
