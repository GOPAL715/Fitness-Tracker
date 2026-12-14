-- V38: idempotency key for server-produced coach notifications.
--
-- Weekly review notifications (WeeklyReviewService) are produced on a schedule, so a
-- re-run, a retry or two overlapping ticks must not double-notify. dedupe_key carries a
-- stable per-user-per-purpose key (e.g. 'weekly_review:2026-W51'); the partial unique
-- index makes "one row per key" a database guarantee and the producer inserts
-- ON CONFLICT DO NOTHING. Existing notification rows keep NULL (goal/PR notifications
-- are event-driven and never deduped).

ALTER TABLE coach_notifications ADD COLUMN dedupe_key varchar(120);
CREATE UNIQUE INDEX idx_coach_notifications_dedupe
    ON coach_notifications (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
