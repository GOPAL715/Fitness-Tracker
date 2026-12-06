-- Account hardening and profile features:
--   * TOTP two-factor fields on app_users (secret stored AES-GCM encrypted, never plaintext)
--   * auth_provider distinguishes password accounts from Google-created ones (delete-account
--     password confirmation applies only where a usable password exists)
--   * avatar storage pointer (file itself lives in private object storage)
--   * refresh-token session metadata (user agent, created/last-used) for session management
--   * foods.barcode for barcode lookup; exercises.video_url for demo media when catalogued
--   * fitness_profile.units + leaderboard_opt_in (opt-in social leaderboard)
--   * weekly digest opt-in on notification preferences
ALTER TABLE app_users ADD COLUMN totp_secret_encrypted text;
ALTER TABLE app_users ADD COLUMN totp_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE app_users ADD COLUMN auth_provider varchar(16) NOT NULL DEFAULT 'password';
ALTER TABLE app_users ADD COLUMN avatar_storage_key varchar(256);
ALTER TABLE app_users ADD COLUMN avatar_content_type varchar(64);

ALTER TABLE refresh_tokens ADD COLUMN user_agent varchar(256);
ALTER TABLE refresh_tokens ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE refresh_tokens ADD COLUMN last_used_at timestamptz;

ALTER TABLE foods ADD COLUMN barcode varchar(64);
CREATE UNIQUE INDEX uq_foods_barcode ON foods (barcode) WHERE barcode IS NOT NULL;

ALTER TABLE exercises ADD COLUMN video_url text;

ALTER TABLE fitness_profile ADD COLUMN units varchar(16) NOT NULL DEFAULT 'imperial';
ALTER TABLE fitness_profile ADD COLUMN leaderboard_opt_in boolean NOT NULL DEFAULT false;

ALTER TABLE user_notification_preferences ADD COLUMN weekly_digest_enabled boolean NOT NULL DEFAULT false;
