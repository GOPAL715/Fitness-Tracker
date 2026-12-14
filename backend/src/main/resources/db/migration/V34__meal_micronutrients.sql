-- V34: micronutrient totals on meals and per-portion values on meal items.
--
-- V33 added micronutrients to the food catalog (per 100 g). These columns carry
-- the derived per-portion value on each meal item and the summed value on the
-- meal, exactly like the macro columns (V1). All nullable: a meal logged before
-- this migration, or one made only of foods without micronutrient data, has no
-- recorded value — the UI shows "not recorded", never zero.

ALTER TABLE meals ADD COLUMN vitamin_c_mg numeric;
ALTER TABLE meals ADD COLUMN calcium_mg numeric;
ALTER TABLE meals ADD COLUMN iron_mg numeric;
ALTER TABLE meals ADD COLUMN potassium_mg numeric;
ALTER TABLE meals ADD COLUMN vitamin_a_ug numeric;

ALTER TABLE meal_items ADD COLUMN vitamin_c_mg numeric;
ALTER TABLE meal_items ADD COLUMN calcium_mg numeric;
ALTER TABLE meal_items ADD COLUMN iron_mg numeric;
ALTER TABLE meal_items ADD COLUMN potassium_mg numeric;
ALTER TABLE meal_items ADD COLUMN vitamin_a_ug numeric;
