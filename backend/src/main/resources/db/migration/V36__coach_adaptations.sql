-- V36: closed-loop, user-confirmed target adaptations.
--
-- The deterministic review (CoachAdaptationEngine) reads the user's own recent records and proposes
-- small changes to the targets already stored on fitness_profile. Nothing is ever written to the
-- profile by the review itself: a proposal is persisted here with status 'pending', the user sees
-- every from -> to value and the rule that produced it, and only an explicit apply writes targets.
--
-- changes       array of {target, from, to, rule, vars, reason}; target is a closed allowlist and
--               is re-validated at apply time, so a stored row can never widen what may be written.
-- basis         the aggregates the review used (window, weigh-ins, sessions, steps, ...). Kept so a
--               proposal can be explained after the fact without re-reading the raw history.
-- gaps          stable codes for data that was missing, so the UI can say what to log instead of
--               inventing an adjustment from thin data.
-- applied_values what was actually written on apply. Empty/null for dismissed proposals.
--
-- The partial unique index makes "at most one pending proposal per user" a database guarantee, so a
-- double-tapped review returns the existing proposal rather than creating a second one.
CREATE TABLE coach_adaptations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    status varchar(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'applied', 'dismissed')),
    window_days int NOT NULL CHECK (window_days BETWEEN 7 AND 90),
    changes jsonb NOT NULL,
    basis jsonb NOT NULL DEFAULT '{}'::jsonb,
    gaps jsonb NOT NULL DEFAULT '[]'::jsonb,
    applied_values jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    decided_at timestamptz
);

CREATE INDEX idx_coach_adaptations_user ON coach_adaptations (user_id, created_at DESC);
CREATE UNIQUE INDEX idx_coach_adaptations_one_pending
    ON coach_adaptations (user_id) WHERE status = 'pending';
