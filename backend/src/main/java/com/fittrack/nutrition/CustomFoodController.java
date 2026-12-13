package com.fittrack.nutrition;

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
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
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
                            + "protein_g,carbs_g,fat_g,fiber_g,sugar_g,sodium_mg,source,barcode) "
                            + "values (CAST(? AS uuid),CAST(? AS uuid),?,?,100,'g',?,?,?,?,?,?,?,?,?)",
                    id, user, body.name().trim(), body.category(),
                    body.calories(), body.proteinG(), body.carbsG(), body.fatG(),
                    body.fiberG(), body.sugarG(), body.sodiumMg(), "custom", barcode);
        } catch (DuplicateKeyException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "You already have a custom food with that barcode");
        }
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select id,name,category,serving_size,serving_unit,calories,protein_g,carbs_g,"
                        + "fat_g,fiber_g,sugar_g,sodium_mg,source,barcode from foods where id=?", id);
        return rows.get(0);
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
