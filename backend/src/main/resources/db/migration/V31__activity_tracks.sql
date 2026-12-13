-- V31: GPS outdoor activity tracks.
--
-- One row per recorded outdoor session. The route itself is stored as a jsonb
-- array of points ({lat,lng,t} with t in epoch seconds) — bounded by the API
-- (max 5000 points) because a phone browser track, not a turn-by-turn file, is
-- what the web recorder produces. distance_m is computed by the server from the
-- points (haversine), never trusted from the client.

CREATE TABLE activity_tracks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    activity_type varchar(20) NOT NULL
        CHECK (activity_type IN ('run', 'walk', 'cycle', 'hike', 'other')),
    title varchar(120),
    started_at timestamptz NOT NULL,
    ended_at timestamptz NOT NULL,
    distance_m integer NOT NULL DEFAULT 0 CHECK (distance_m >= 0),
    points jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (ended_at >= started_at)
);
CREATE INDEX idx_activity_tracks_user_started
    ON activity_tracks (user_id, started_at DESC);
