-- V26: comments on challenges.
--
-- A comment belongs to one challenge and one author. Visibility and posting are
-- participant-only (enforced in SocialService, same 404-not-403 rule as challenge
-- detail, so a non-participant cannot distinguish a real challenge from a missing
-- one). Deleting a challenge or an author account cascades their comments away.

CREATE TABLE challenge_comments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    challenge_id uuid NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
    author_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_challenge_comments_challenge ON challenge_comments (challenge_id, created_at);
