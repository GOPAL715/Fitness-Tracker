-- V24: user-owned custom foods.
--
-- foods carried only shared catalog rows (user_id NULL): the seeded USDA catalog
-- and, since V23's predecessor barcode work, Open Food Facts products catalogued
-- on first scan. Users could not log a food that exists in neither. This adds
-- an owner column so a user can catalogue their own foods through
-- POST /api/v1/foods/custom; such rows are visible (app-data, lists, barcode
-- lookup, meal composition) only to their owner, while catalog rows
-- (user_id IS NULL) remain shared exactly as before.
--
-- Barcode uniqueness becomes ownership-scoped: the catalog keeps one row per
-- barcode globally, and each user may hold one row per barcode among their own
-- foods. name_normalized stays a generated column and is never written.

ALTER TABLE foods ADD COLUMN user_id uuid REFERENCES app_users(id) ON DELETE CASCADE;

DROP INDEX uq_foods_barcode;
CREATE UNIQUE INDEX uq_foods_barcode_catalog ON foods (barcode) WHERE barcode IS NOT NULL AND user_id IS NULL;
CREATE UNIQUE INDEX uq_foods_barcode_owned ON foods (barcode, user_id) WHERE barcode IS NOT NULL AND user_id IS NOT NULL;
CREATE INDEX idx_foods_user ON foods (user_id) WHERE user_id IS NOT NULL;
