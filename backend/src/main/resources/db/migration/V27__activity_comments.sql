-- V27: comments on friends' workout activity.
--
-- A comment belongs to one completed workout session and one author. Visibility and
-- posting are limited to the session owner and their accepted friends (enforced in
-- SocialService, same 404-not-403 rule as challenge comments, so a stranger cannot
-- distinguish a real activity from a missing one). Deleting the session or the
-- author's account cascades their comments away.

CREATE TABLE activity_comments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
    author_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_activity_comments_session ON activity_comments (session_id, created_at);
