package com.fittrack.nutrition;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.UUID;

/**
 * User-owned custom foods ({@code POST /api/v1/foods/custom}).
 *
 * <p>The shared catalog stays read-only through the generic API; this endpoint is the one
 * sanctioned write into {@code foods}, scoped to the caller: the new row carries the
 * caller's user id and is visible only to them (app-data, lists, barcode lookup and meal
 * composition all scope owned rows to their owner). Macros are per 100 g, the catalog's
 * stored basis. A supplied barcode must be a valid GTIN and unique among the caller's own
 * foods; the shared catalog's barcode space is unaffected.
 */
@RestController
@RequestMapping("/api/v1/foods")
public class CustomFoodController {

    private final JdbcTemplate jdbc;

    public CustomFoodController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record CreateCustomFoodRequest(
            @NotBlank @Size(max = 160) String name,
            @Size(max = 60) String category,
            @NotNull @DecimalMin("0") @DecimalMax("1000") BigDecimal calories,
            @DecimalMin("0") @DecimalMax("100") BigDecimal proteinG,
            @DecimalMin("0") @DecimalMax("100") BigDecimal carbsG,
            @DecimalMin("0") @DecimalMax("100") BigDecimal fatG,
            @DecimalMin("0") @DecimalMax("100") BigDecimal fiberG,
            @DecimalMin("0") @DecimalMax("100") BigDecimal sugarG,
            @DecimalMin("0") @DecimalMax("100000") BigDecimal sodiumMg,
            // Explicit names: the snake-case strategy treats the trailing capital as part of an
            // acronym ("vitamin_cmg"), so the JSON key is pinned rather than inferred.
            @JsonProperty("vitamin_c_mg") @DecimalMin("0") @DecimalMax("100000") BigDecimal vitaminCMg,
            @DecimalMin("0") @DecimalMax("100000") BigDecimal calciumMg,
            @DecimalMin("0") @DecimalMax("100000") BigDecimal ironMg,
            @DecimalMin("0") @DecimalMax("100000") BigDecimal potassiumMg,
            @JsonProperty("vitamin_a_ug") @DecimalMin("0") @DecimalMax("100000") BigDecimal vitaminAUg,
            @Size(max = 64) String barcode) {}

    @PostMapping("/custom")
    public Map<String, Object> create(@Valid @RequestBody CreateCustomFoodRequest body,
                                      @AuthenticationPrincipal String principal) {
        UUID user = owner(principal);
        String barcode = null;
        if (body.barcode() != null && !body.barcode().isBlank()) {
            barcode = Gtin.normalize(body.barcode());
            if (barcode == null || !Gtin.isValid(barcode)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "barcode must be a valid GTIN (digits with a correct check digit)");
            }
        }
        UUID id = UUID.randomUUID();
        try {
            jdbc.update("insert into foods(id,user_id,name,category,serving_size,serving_unit,calories,"
                            + "protein_g,carbs_g,fat_g,fiber_g,sugar_g,sodium_mg,source,barcode,"
                            + "vitamin_c_mg,calcium_mg,iron_mg,potassium_mg,vitamin_a_ug) "
                            + "values (CAST(? AS uuid),CAST(? AS uuid),?,?,100,'g',?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    id, user, body.name().trim(), body.category(),
                    body.calories(), body.proteinG(), body.carbsG(), body.fatG(),
                    body.fiberG(), body.sugarG(), body.sodiumMg(), "custom", barcode,
                    body.vitaminCMg(), body.calciumMg(), body.ironMg(),
                    body.potassiumMg(), body.vitaminAUg());
        } catch (DuplicateKeyException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "You already have a custom food with that barcode");
        }
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select id,name,category,serving_size,serving_unit,calories,protein_g,carbs_g,"
                        + "fat_g,fiber_g,sugar_g,sodium_mg,source,barcode,"
                        + "vitamin_c_mg,calcium_mg,iron_mg,potassium_mg,vitamin_a_ug from foods where id=?", id);
        return rows.get(0);
    }

    /**
     * Replaces an owned custom food's editable fields. Unlike delete, editing a food that
     * logged meals reference is allowed: meal_items carry denormalized macros from when
     * they were logged, so history stays as recorded until a meal is itself edited (at
     * which point recomputation uses the current food definition, as it does for every
     * meal). Foreign and catalog ids are a plain 404, as with delete.
     */
    @PutMapping("/custom/{id}")
    public Map<String, Object> update(@PathVariable UUID id,
                                      @Valid @RequestBody CreateCustomFoodRequest body,
                                      @AuthenticationPrincipal String principal) {
        UUID user = owner(principal);
        String barcode = null;
        if (body.barcode() != null && !body.barcode().isBlank()) {
            barcode = Gtin.normalize(body.barcode());
            if (barcode == null || !Gtin.isValid(barcode)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "barcode must be a valid GTIN (digits with a correct check digit)");
            }
        }
        int updated;
        try {
            updated = jdbc.update("update foods set name=?, category=?, calories=?, protein_g=?, carbs_g=?,"
                            + " fat_g=?, fiber_g=?, sugar_g=?, sodium_mg=?, barcode=?,"
                            + " vitamin_c_mg=?, calcium_mg=?, iron_mg=?, potassium_mg=?, vitamin_a_ug=?"
                            + " where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)",
                    body.name().trim(), body.category(), body.calories(), body.proteinG(), body.carbsG(),
                    body.fatG(), body.fiberG(), body.sugarG(), body.sodiumMg(), barcode,
                    body.vitaminCMg(), body.calciumMg(), body.ironMg(),
                    body.potassiumMg(), body.vitaminAUg(), id, user);
        } catch (DuplicateKeyException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "You already have a custom food with that barcode");
        }
        if (updated == 0) throw new NoSuchElementException("Food not found");
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select id,name,category,serving_size,serving_unit,calories,protein_g,carbs_g,"
                        + "fat_g,fiber_g,sugar_g,sodium_mg,source,barcode,"
                        + "vitamin_c_mg,calcium_mg,iron_mg,potassium_mg,vitamin_a_ug from foods where id=?", id);
        return rows.get(0);
    }

    /**
     * Deletes one of the caller's own custom foods. Other accounts' foods and shared
     * catalog rows are indistinguishable from a missing id (404), and a food already
     * logged in meals cannot be deleted under them (409) — meal history keeps its
     * reference rather than silently losing the food behind its stored macros.
     */
    @DeleteMapping("/custom/{id}")
    public Map<String, Object> delete(@PathVariable UUID id, @AuthenticationPrincipal String principal) {
        UUID user = owner(principal);
        Integer referenced = jdbc.queryForObject(
                "select count(*) from meal_items where food_id=CAST(? AS uuid)", Integer.class, id);
        if (referenced != null && referenced > 0) {
            Integer owned = jdbc.queryForObject(
                    "select count(*) from foods where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)",
                    Integer.class, id, user);
            if (owned != null && owned > 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "This food is used in logged meals and cannot be deleted");
            }
            throw new NoSuchElementException("Food not found");
        }
        int removed = jdbc.update("delete from foods where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)", id, user);
        if (removed == 0) throw new NoSuchElementException("Food not found");
        return Map.of("deleted", true);
    }

    private static UUID owner(String principal) {
        if (principal == null || principal.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        try {
            return UUID.fromString(principal);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
    }
}
