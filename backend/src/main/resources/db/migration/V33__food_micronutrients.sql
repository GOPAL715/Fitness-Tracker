-- V33: micronutrients on the food catalog (per 100 g, like every other column).
--
-- vitamin_c_mg, calcium_mg, iron_mg, potassium_mg in milligrams and
-- vitamin_a_ug in micrograms (vitamin A RAE). All nullable: legacy rows and
-- user custom foods simply have no micronutrient data, which the UI reads as
-- "not recorded", never as zero.

ALTER TABLE foods ADD COLUMN vitamin_c_mg numeric;
ALTER TABLE foods ADD COLUMN calcium_mg numeric;
ALTER TABLE foods ADD COLUMN iron_mg numeric;
ALTER TABLE foods ADD COLUMN potassium_mg numeric;
ALTER TABLE foods ADD COLUMN vitamin_a_ug numeric;
