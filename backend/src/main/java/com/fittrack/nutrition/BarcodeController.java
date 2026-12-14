package com.fittrack.nutrition;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Barcode lookup against the shared food catalog, with an Open Food Facts fallback.
 *
 * <p>Scanning happens on the device (browser BarcodeDetector or manual entry). A catalog
 * hit answers immediately. On a miss, only a code with a valid GTIN check digit is fetched
 * from Open Food Facts; a found product is catalogued (macros per 100 g, source recorded)
 * so the next scan of the same code is a catalog hit and the new row can be logged in
 * meals like any other catalog food. Nothing is invented: unknown codes, invalid check
 * digits and products without usable nutrition data all stay a clean 404, and provider
 * outages surface as 502 rather than a misleading "check the digits".
 *
 * <p>UPC-A and EAN-13 forms of the same GTIN are aliased, since scanners and keyboards
 * disagree about the leading zero.
 */
@RestController
@RequestMapping("/api/v1/foods")
public class BarcodeController {

    private static final String COLUMNS =
            "id,name,category,serving_size,serving_unit,calories,protein_g,carbs_g,"
                    + "fat_g,fiber_g,sugar_g,sodium_mg,source,barcode,"
                    + "vitamin_c_mg,calcium_mg,iron_mg,potassium_mg,vitamin_a_ug";

    private final JdbcTemplate jdbc;
    private final OpenFoodFactsClient openFoodFacts;

    public BarcodeController(JdbcTemplate jdbc, OpenFoodFactsClient openFoodFacts) {
        this.jdbc = jdbc;
        this.openFoodFacts = openFoodFacts;
    }

    @GetMapping("/barcode/{code}")
    public Map<String, Object> byBarcode(@PathVariable String code,
                                         @AuthenticationPrincipal String principal) {
        UUID user = owner(principal);
        String digits = Gtin.normalize(code);
        if (digits != null) {
            Optional<Map<String, Object>> catalogued = findInCatalog(digits, user);
            if (catalogued.isPresent()) return catalogued.get();
            if (Gtin.isValid(digits)) {
                Optional<OpenFoodFactsClient.OffProduct> fetched;
                try {
                    fetched = openFoodFacts.fetchProduct(digits);
                } catch (OpenFoodFactsClient.ProviderUnavailableException e) {
                    throw new ResponseStatusException(HttpStatus.BAD_GATEWAY,
                            "Barcode lookup is temporarily unavailable. Please try again shortly.");
                }
                if (fetched.isPresent()) {
                    catalogue(digits, fetched.get());
                    Optional<Map<String, Object>> after = findInCatalog(digits, user);
                    if (after.isPresent()) return after.get();
                }
            }
        }
        throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No food found for that barcode");
    }

    /**
     * Visible-catalog hit across the GTIN width aliases of the scanned code: shared rows
     * plus the caller's own custom foods (V24), never another user's custom row.
     */
    private Optional<Map<String, Object>> findInCatalog(String digits, UUID user) {
        for (String alias : Gtin.aliases(digits)) {
            List<Map<String, Object>> rows = jdbc.queryForList(
                    "select " + COLUMNS + " from foods where barcode=?"
                            + " and (user_id is null or user_id=CAST(? AS uuid))", alias, user);
            if (!rows.isEmpty()) return Optional.of(rows.get(0));
        }
        return Optional.empty();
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

    /**
     * Inserts the fetched product into the shared catalog. The partial unique index on
     * barcode (catalog scope since V24: user_id IS NULL) makes concurrent first-scans
     * idempotent: the loser inserts nothing and the re-select in {@link #byBarcode}
     * returns the winner's row. The conflict predicate must match that index exactly or
     * PostgreSQL refuses the inference. Macros are per 100 g, which is the catalog's
     * stored basis (serving_size is display metadata only). name_normalized is a
     * generated column and is never written explicitly.
     */
    private void catalogue(String digits, OpenFoodFactsClient.OffProduct product) {
        jdbc.update("insert into foods(id,name,category,serving_size,serving_unit,calories,"
                        + "protein_g,carbs_g,fat_g,fiber_g,sugar_g,sodium_mg,source,barcode,"
                        + "vitamin_c_mg,calcium_mg,iron_mg,potassium_mg,vitamin_a_ug) "
                        + "values (gen_random_uuid(),?,?,100,'g',?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
                        + "on conflict (barcode) where barcode is not null and user_id is null do nothing",
                product.name(), product.category(),
                product.calories(), product.proteinG(), product.carbsG(), product.fatG(),
                product.fiberG(), product.sugarG(), product.sodiumMg(),
                "Open Food Facts", digits,
                product.vitaminCMg(), product.calciumMg(), product.ironMg(),
                product.potassiumMg(), product.vitaminAUg());
    }
}
