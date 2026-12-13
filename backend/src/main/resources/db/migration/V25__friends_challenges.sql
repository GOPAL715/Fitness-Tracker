-- V25: friendships and challenges (social layer).
--
-- friendships: one row per unordered pair in practice (the service checks both
-- directions before inserting; the unique key covers the stored direction).
-- declined rows are kept so a re-request can revive the pair instead of
-- duplicating it.
--
-- challenges: a time-boxed goal over existing tracked data. metric is one of
-- WORKOUTS (completed workout_sessions in window), MINUTES (summed
-- workout_sessions.duration_minutes), STEPS (daily steps, canonical view).
-- Progress is computed on read from those tables; nothing is denormalized.
--
-- challenge_participants: membership (creator auto-joins). challenge_invites:
-- a participant invites an accepted friend; the invitee accepts to join.

CREATE TABLE friendships (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    requester_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    addressee_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    status varchar(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'declined')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (requester_id <> addressee_id),
    UNIQUE (requester_id, addressee_id)
);
CREATE INDEX idx_friendships_addressee ON friendships (addressee_id, status);
CREATE INDEX idx_friendships_requester ON friendships (requester_id, status);

CREATE TABLE challenges (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    creator_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    title varchar(160) NOT NULL,
    description text,
    metric varchar(20) NOT NULL CHECK (metric IN ('WORKOUTS', 'MINUTES', 'STEPS')),
    target numeric NOT NULL CHECK (target > 0),
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (ends_on >= starts_on)
);

CREATE TABLE challenge_participants (
    challenge_id uuid NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    joined_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (challenge_id, user_id)
);

CREATE TABLE challenge_invites (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    challenge_id uuid NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
    invitee_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    invited_by uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    status varchar(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'declined')),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (challenge_id, invitee_id)
);
CREATE INDEX idx_challenge_invites_invitee ON challenge_invites (invitee_id, status);
