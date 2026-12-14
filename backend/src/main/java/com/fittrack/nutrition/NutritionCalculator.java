package com.fittrack.nutrition;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * The one nutrition calculation contract in the system.
 *
 * <p>Every nutrition number the product shows is derived here, from the food catalog and a portion
 * weight. There is no second implementation, and no caller may pass a total in.
 *
 * <p><b>The basis is per 100 g.</b> The {@code foods} table stores calories and every macro per
 * 100 g, so a portion is simply
 *
 * <pre>portion = value_per_100g * grams / 100</pre>
 *
 * {@code serving_size} is display metadata (the label a catalog entry happens to use) and is
 * deliberately <em>not</em> a denominator. An earlier version divided by {@code serving_size} while
 * the browser divided by 100, so the same 200 g portion was stored as one number and displayed as
 * another whenever a food was not catalogued at exactly 100 g. With one basis there is nothing left
 * to disagree about.
 *
 * <p>Intermediate multiplication runs at extra precision and only the final result is rounded, so
 * summing many small items does not accumulate the error per-item rounding would introduce.
 */
@Service
public class NutritionCalculator {

    /** The weight the catalog's nutrition values are expressed per. */
    public static final BigDecimal BASIS_GRAMS = new BigDecimal("100");

    /** Scale of every persisted or returned total. */
    public static final int SCALE = 2;

    /** Guard digits kept during division, discarded by the final rounding. */
    private static final int GUARD_SCALE = SCALE + 6;

    private final JdbcTemplate jdbc;

    public NutritionCalculator(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * One food's nutrition, exactly as the catalog holds it: every value per 100 g.
     *
     * <p>A missing value is treated as zero rather than propagated, so a partially populated
     * catalog entry contributes what it does know instead of nulling the whole meal.
     */
    public record FoodNutrition(BigDecimal calories, BigDecimal proteinG, BigDecimal carbsG,
                                BigDecimal fatG, BigDecimal fiberG, BigDecimal sugarG,
                                BigDecimal sodiumMg, BigDecimal vitaminCMg, BigDecimal calciumMg,
                                BigDecimal ironMg, BigDecimal potassiumMg, BigDecimal vitaminAUg) {}

    /** The nutrition of one portion of a food, rounded to {@link #SCALE}. */
    public record Portion(BigDecimal calories, BigDecimal proteinG, BigDecimal carbsG,
                          BigDecimal fatG, BigDecimal fiberG, BigDecimal sugarG,
                          BigDecimal sodiumMg, BigDecimal vitaminCMg, BigDecimal calciumMg,
                          BigDecimal ironMg, BigDecimal potassiumMg, BigDecimal vitaminAUg) {

        /**
         * Empty totals. Macros are zero because a meal with no items has zero macros; the
         * micronutrients are null because "no food contributed one" means "not recorded", which
         * must not render as a confident zero.
         */
        public static Portion zero() {
            BigDecimal z = BigDecimal.ZERO.setScale(SCALE);
            return new Portion(z, z, z, z, z, z, z, null, null, null, null, null);
        }
    }

    /**
     * The single formula: a per-100 g value scaled to the requested portion weight.
     *
     * <p>Null inputs read as zero, so a food missing a macro yields zero for that macro rather than
     * a null that would poison every total it is added to.
     */
    public static BigDecimal portion(BigDecimal per100g, BigDecimal grams) {
        BigDecimal value = per100g == null ? BigDecimal.ZERO : per100g;
        BigDecimal weight = grams == null ? BigDecimal.ZERO : grams;
        return value.multiply(weight)
                .divide(BASIS_GRAMS, GUARD_SCALE, RoundingMode.HALF_UP)
                .setScale(SCALE, RoundingMode.HALF_UP);
    }

    /** The nutrition of a portion of the given food. */
    public static Portion forGrams(FoodNutrition food, BigDecimal grams) {
        if (food == null) return Portion.zero();
        return new Portion(
                portion(food.calories(), grams),
                portion(food.proteinG(), grams),
                portion(food.carbsG(), grams),
                portion(food.fatG(), grams),
                portion(food.fiberG(), grams),
                portion(food.sugarG(), grams),
                portion(food.sodiumMg(), grams),
                portionNullable(food.vitaminCMg(), grams),
                portionNullable(food.calciumMg(), grams),
                portionNullable(food.ironMg(), grams),
                portionNullable(food.potassiumMg(), grams),
                portionNullable(food.vitaminAUg(), grams));
    }

    /** Adds two portions. Both sides are already at {@link #SCALE}. */
    public static Portion add(Portion a, Portion b) {
        Portion left = a == null ? Portion.zero() : a;
        Portion right = b == null ? Portion.zero() : b;
        return new Portion(
                sum(left.calories(), right.calories()),
                sum(left.proteinG(), right.proteinG()),
                sum(left.carbsG(), right.carbsG()),
                sum(left.fatG(), right.fatG()),
                sum(left.fiberG(), right.fiberG()),
                sum(left.sugarG(), right.sugarG()),
                sum(left.sodiumMg(), right.sodiumMg()),
                sumNullable(left.vitaminCMg(), right.vitaminCMg()),
                sumNullable(left.calciumMg(), right.calciumMg()),
                sumNullable(left.ironMg(), right.ironMg()),
                sumNullable(left.potassiumMg(), right.potassiumMg()),
                sumNullable(left.vitaminAUg(), right.vitaminAUg()));
    }

    private static BigDecimal sum(BigDecimal a, BigDecimal b) {
        return nz(a).add(nz(b)).setScale(SCALE, RoundingMode.HALF_UP);
    }

    /**
     * Adds micronutrient values while preserving "not recorded". Unknown plus unknown stays
     * unknown; unknown plus a recorded value is the recorded value, because the meal total is
     * then a partial total over the foods that did record it (the UI labels it as such).
     */
    private static BigDecimal sumNullable(BigDecimal a, BigDecimal b) {
        if (a == null) return b;
        if (b == null) return a;
        return a.add(b).setScale(SCALE, RoundingMode.HALF_UP);
    }

    /** Like {@link #portion} but null in, null out, so a missing value never reads as zero. */
    private static BigDecimal portionNullable(BigDecimal per100g, BigDecimal grams) {
        return per100g == null ? null : portion(per100g, grams);
    }

    private static BigDecimal nz(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    /**
     * Reads a food row's per-100 g values, or null when it is not visible to this user.
     * Visibility is the shared catalog plus the user's own custom foods (V24): another
     * account's custom food must never resolve through a guessed or leaked id.
     */
    public FoodNutrition readFood(UUID foodId, UUID userId) {
        List<FoodNutrition> rows = jdbc.query(
                "SELECT calories, protein_g, carbs_g, fat_g, fiber_g, sugar_g, sodium_mg,"
                        + " vitamin_c_mg, calcium_mg, iron_mg, potassium_mg, vitamin_a_ug"
                        + " FROM foods WHERE id=CAST(? AS uuid)"
                        + " AND (user_id IS NULL OR user_id=CAST(? AS uuid))",
                (rs, n) -> new FoodNutrition(rs.getBigDecimal("calories"), rs.getBigDecimal("protein_g"),
                        rs.getBigDecimal("carbs_g"), rs.getBigDecimal("fat_g"),
                        rs.getBigDecimal("fiber_g"), rs.getBigDecimal("sugar_g"),
                        rs.getBigDecimal("sodium_mg"), rs.getBigDecimal("vitamin_c_mg"),
                        rs.getBigDecimal("calcium_mg"), rs.getBigDecimal("iron_mg"),
                        rs.getBigDecimal("potassium_mg"), rs.getBigDecimal("vitamin_a_ug")),
                foodId, userId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    /** Looks a food up by name through the indexed generated column, not a function on the row. */
    public UUID findFoodIdByName(String name, UUID userId) {
        if (name == null || name.isBlank()) return null;
        String normalized = normalizeFoodName(name);
        UUID exact = findExactFoodId(normalized, userId);
        if (exact != null) return exact;

        String canonical = FoodNameMatcher.canonical(normalized);
        if (!canonical.equals(normalized)) {
            exact = findExactFoodId(canonical, userId);
            if (exact != null) return exact;
        }

        // Vision models return descriptive names ("banana slices", "egg white", "blueberries").
        // Match conservatively: only a unique candidate with no guessed nutrition-significant
        // qualifier wins. An ambiguous or unknown name stays unmatched so the user chooses it.
        // Candidates are the shared catalog plus the scan owner's own custom foods.
        List<FoodNameMatcher.Candidate> catalog = jdbc.query(
                "SELECT id, name FROM foods WHERE user_id IS NULL OR user_id=CAST(? AS uuid)",
                (rs, n) -> new FoodNameMatcher.Candidate(
                        rs.getObject("id", UUID.class), rs.getString("name")), userId);
        return FoodNameMatcher.match(name, catalog);
    }

    private UUID findExactFoodId(String normalized, UUID userId) {
        List<UUID> rows = jdbc.query(
                "SELECT id FROM foods WHERE name_normalized=lower(btrim(?))"
                        + " AND (user_id IS NULL OR user_id=CAST(? AS uuid)) LIMIT 1",
                (rs, n) -> rs.getObject("id", UUID.class), normalized, userId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    static String normalizeFoodName(String name) {
        return name.toLowerCase(java.util.Locale.ROOT)
                .replaceAll("[^a-z0-9 ]", " ")
                .replaceAll("\\s+", " ")
                .trim();
    }

    /**
     * Recomputes a meal's stored totals from the foods and portion weights of its items.
     *
     * <p>This is what makes a meal's macros trustworthy no matter which endpoint wrote the items:
     * the numbers on the meal row are always derived here rather than taken from a request body. An
     * item whose food no longer exists contributes zero rather than being silently attributed, and
     * the item rows are refreshed to agree with the meal so the two can never drift apart.
     */
    public Portion recomputeMeal(UUID mealId) {
        List<Object[]> items = jdbc.query(
                "SELECT mi.food_id, mi.grams, f.calories, f.protein_g, f.carbs_g, f.fat_g,"
                        + " f.fiber_g, f.sugar_g, f.sodium_mg, f.vitamin_c_mg, f.calcium_mg,"
                        + " f.iron_mg, f.potassium_mg, f.vitamin_a_ug"
                        + " FROM meal_items mi LEFT JOIN foods f ON f.id=mi.food_id"
                        + " WHERE mi.meal_id=CAST(? AS uuid)",
                (rs, n) -> new Object[]{
                        rs.getObject("food_id", UUID.class), rs.getBigDecimal("grams"),
                        rs.getBigDecimal("calories"), rs.getBigDecimal("protein_g"),
                        rs.getBigDecimal("carbs_g"), rs.getBigDecimal("fat_g"),
                        rs.getBigDecimal("fiber_g"), rs.getBigDecimal("sugar_g"),
                        rs.getBigDecimal("sodium_mg"), rs.getBigDecimal("vitamin_c_mg"),
                        rs.getBigDecimal("calcium_mg"), rs.getBigDecimal("iron_mg"),
                        rs.getBigDecimal("potassium_mg"), rs.getBigDecimal("vitamin_a_ug")},
                mealId);

        Portion total = Portion.zero();
        for (Object[] row : items) {
            UUID foodId = (UUID) row[0];
            BigDecimal grams = (BigDecimal) row[1];
            if (foodId == null) continue;
            Portion portion = forGrams(new FoodNutrition(
                    (BigDecimal) row[2], (BigDecimal) row[3], (BigDecimal) row[4],
                    (BigDecimal) row[5], (BigDecimal) row[6], (BigDecimal) row[7],
                    (BigDecimal) row[8], (BigDecimal) row[9], (BigDecimal) row[10],
                    (BigDecimal) row[11], (BigDecimal) row[12], (BigDecimal) row[13]), grams);
            total = add(total, portion);
            jdbc.update("UPDATE meal_items SET calories=?,protein_g=?,carbs_g=?,fat_g=?,fiber_g=?,"
                            + "vitamin_c_mg=?,calcium_mg=?,iron_mg=?,potassium_mg=?,vitamin_a_ug=?"
                            + " WHERE meal_id=CAST(? AS uuid) AND food_id=CAST(? AS uuid)",
                    portion.calories(), portion.proteinG(), portion.carbsG(),
                    portion.fatG(), portion.fiberG(), portion.vitaminCMg(), portion.calciumMg(),
                    portion.ironMg(), portion.potassiumMg(), portion.vitaminAUg(),
                    mealId, foodId);
        }
        jdbc.update("UPDATE meals SET calories=?,protein_g=?,carbs_g=?,fat_g=?,fiber_g=?,"
                        + "vitamin_c_mg=?,calcium_mg=?,iron_mg=?,potassium_mg=?,vitamin_a_ug=?"
                        + " WHERE id=CAST(? AS uuid)",
                total.calories(), total.proteinG(), total.carbsG(), total.fatG(),
                total.fiberG(), total.vitaminCMg(), total.calciumMg(), total.ironMg(),
                total.potassiumMg(), total.vitaminAUg(), mealId);
        return total;
    }
}
