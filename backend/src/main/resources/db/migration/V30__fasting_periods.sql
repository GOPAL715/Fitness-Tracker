-- V30: intermittent-fasting periods.
--
-- One row per fast: when it started, when it ended (null while running), and the
-- target length the user picked (default 16h). The partial unique index enforces
-- at most one running fast per account at the database level, so two devices or a
-- retried tap can never create overlapping timers.

CREATE TABLE fasting_periods (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    started_at timestamptz NOT NULL,
    ended_at timestamptz,
    target_hours integer NOT NULL DEFAULT 16 CHECK (target_hours BETWEEN 1 AND 72),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (ended_at IS NULL OR ended_at > started_at)
);
CREATE INDEX idx_fasting_user_started ON fasting_periods (user_id, started_at DESC);
CREATE UNIQUE INDEX idx_fasting_one_active_per_user
    ON fasting_periods (user_id) WHERE ended_at IS NULL;
