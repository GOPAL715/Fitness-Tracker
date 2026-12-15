-- V42: collapse duplicate panel-registered Health Connect placeholder devices.
--
-- The integrations panel's Connect button registered health_devices rows WITHOUT an
-- external_device_id. HealthSyncController's registration upserts on
-- (user_id, provider, external_device_id) via the V5 partial unique index, which by
-- definition excludes NULL external ids — so every Connect tap inserted another
-- placeholder row for the same logical connection (first seen in the physical-device
-- smoke test: four identical "waiting for first sync" rows for one phone).
--
-- The panel now sends a stable external id ("health-connect-panel"). This migration
-- folds each user's pre-fix rows (NULL external, plus any already-migrated panel row)
-- down to the earliest survivor:
--   1. health_connect_records.device_id is ON DELETE CASCADE (V11), so ledger rows are
--      REPOINTED to the survivor before any duplicate is deleted.
--   2. daily_metrics/body_metrics.device_id are ON DELETE SET NULL (V10), so imported
--      history survives a duplicate's deletion with only its pointer dropped.
--   3. The survivor's external id is normalised to "health-connect-panel" so future
--      panel taps upsert onto it instead of creating yet another row.
-- Rows with any other non-null external id (in-shell "android-shell", companion
-- "android-<stableId>") are untouched: the unique index already prevents their
-- duplication, and they are distinct logical devices.

-- 1. Repoint the ingest ledger from duplicates to each user's survivor.
WITH ranked AS (
    SELECT id,
           FIRST_VALUE(id) OVER (PARTITION BY user_id ORDER BY created_at, id) AS survivor_id,
           ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at, id) AS rn
    FROM health_devices
    WHERE provider = 'health-connect'
      AND (external_device_id IS NULL OR external_device_id = 'health-connect-panel')
), duplicates AS (
    SELECT id, survivor_id FROM ranked WHERE rn > 1
)
UPDATE health_connect_records r
SET device_id = d.survivor_id
FROM duplicates d
WHERE r.device_id = d.id;

-- 2. Delete the duplicates, keeping the earliest row per user.
WITH ranked AS (
    SELECT id,
           ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at, id) AS rn
    FROM health_devices
    WHERE provider = 'health-connect'
      AND (external_device_id IS NULL OR external_device_id = 'health-connect-panel')
)
DELETE FROM health_devices h
USING ranked
WHERE h.id = ranked.id AND ranked.rn > 1;

-- 3. Normalise the survivor's external id so future panel registrations upsert onto it.
WITH ranked AS (
    SELECT id,
           ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at, id) AS rn
    FROM health_devices
    WHERE provider = 'health-connect'
      AND (external_device_id IS NULL OR external_device_id = 'health-connect-panel')
)
UPDATE health_devices h
SET external_device_id = 'health-connect-panel'
FROM ranked
WHERE h.id = ranked.id AND ranked.rn = 1 AND h.external_device_id IS NULL;
