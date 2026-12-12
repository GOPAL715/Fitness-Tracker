package com.fittrack.nutrition;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.util.Optional;

/**
 * Minimal Open Food Facts product lookup (public dataset, no API key), used only when the
 * shared catalog has no row for a scanned barcode. Nutriments arrive per 100 g, which is
 * exactly the catalog's stored basis, so mapping is direct.
 *
 * <p>Failures are split deliberately: "no such product" (HTTP 404 or a status-0 payload)
 * is an empty result the caller answers as a clean 404, while transport/server failures
 * raise {@link ProviderUnavailableException} so an outage is not misreported to the
 * user as a mistyped barcode. Provider payloads are never echoed in either case.
 */
@Component
public class OpenFoodFactsClient {

    /** One mapped product, macros per 100 g, every field as stored in the catalog. */
    public record OffProduct(
            String name,
            String category,
            BigDecimal calories,
            BigDecimal proteinG,
            BigDecimal carbsG,
            BigDecimal fatG,
            BigDecimal fiberG,
            BigDecimal sugarG,
            BigDecimal sodiumMg) {}

    /** The provider could not be reached or answered with a server error. */
    public static class ProviderUnavailableException extends RuntimeException {
        public ProviderUnavailableException(String message) { super(message); }
    }

    private final RestClient client;
    private final ObjectMapper mapper = new ObjectMapper();

    @Autowired
    public OpenFoodFactsClient(@Value("${app.openfoodfacts.base-url:https://world.openfoodfacts.org}") String baseUrl) {
        this(client(baseUrl));
    }

    OpenFoodFactsClient(RestClient client) {
        this.client = client;
    }

    static RestClient client(String baseUrl) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(3));
        factory.setReadTimeout(Duration.ofSeconds(8));
        return RestClient.builder()
                .baseUrl(baseUrl)
                .requestFactory(factory)
                .defaultHeader("User-Agent", "FitTrack/1.0 (barcode lookup; https://github.com/GOPAL715/Fitness-Tracker)")
                .build();
    }

    /**
     * Fetches one product by its (already normalized) code. Empty when Open Food Facts has
     * no such product, or has it without a usable name/energy value to catalogue.
     */
    public Optional<OffProduct> fetchProduct(String code) {
        JsonNode root;
        try {
            root = client.get()
                    .uri("/api/v2/product/{code}.json", code)
                    .accept(MediaType.APPLICATION_JSON)
                    .retrieve()
                    .body(JsonNode.class);
        } catch (RestClientResponseException e) {
            if (e.getStatusCode().value() == 404) return Optional.empty();
            throw new ProviderUnavailableException("Open Food Facts answered HTTP " + e.getStatusCode().value());
        } catch (RuntimeException e) {
            throw new ProviderUnavailableException("Open Food Facts request failed");
        }
        if (root == null || root.path("status").asInt(0) != 1) {
            return Optional.empty();
        }
        return map(root.path("product"));
    }

    private Optional<OffProduct> map(JsonNode product) {
        if (product == null || product.isMissingNode()) return Optional.empty();
        String name = firstText(product, "product_name", "generic_name");
        if (name == null || name.isBlank()) {
            String brands = firstText(product, "brands");
            name = brands == null ? null : brands.trim();
        }
        if (name == null || name.isBlank()) return Optional.empty();
        name = name.trim();
        if (name.length() > 160) name = name.substring(0, 160);

        JsonNode nutriments = product.path("nutriments");
        BigDecimal calories = decimal(nutriments, "energy-kcal_100g");
        if (calories == null) {
            BigDecimal kj = decimal(nutriments, "energy_100g");
            if (kj != null) {
                calories = kj.divide(new BigDecimal("4.184"), 2, RoundingMode.HALF_UP);
            }
        }
        if (calories == null) return Optional.empty();

        BigDecimal sodiumMg = null;
        BigDecimal sodiumG = decimal(nutriments, "sodium_100g");
        if (sodiumG != null) {
            sodiumMg = sodiumG.multiply(new BigDecimal("1000"));
        } else {
            BigDecimal saltG = decimal(nutriments, "salt_100g");
            if (saltG != null) sodiumMg = saltG.multiply(new BigDecimal("400"));
        }

        return Optional.of(new OffProduct(
                name,
                categoryOf(product),
                calories,
                decimal(nutriments, "proteins_100g"),
                decimal(nutriments, "carbohydrates_100g"),
                decimal(nutriments, "fat_100g"),
                decimal(nutriments, "fiber_100g"),
                decimal(nutriments, "sugars_100g"),
                sodiumMg));
    }

    private String categoryOf(JsonNode product) {
        JsonNode tags = product.path("categories_tags");
        if (tags.isArray()) {
            for (JsonNode tag : tags) {
                String t = tag.asText("").toLowerCase();
                if (t.contains("beverage") || t.contains("drink")) return "Beverages";
            }
        }
        return "Packaged";
    }

    private String firstText(JsonNode node, String... fields) {
        for (String field : fields) {
            String v = node.path(field).asText(null);
            if (v != null && !v.isBlank()) return v;
        }
        return null;
    }

    private BigDecimal decimal(JsonNode node, String field) {
        JsonNode v = node.path(field);
        if (v == null || v.isMissingNode() || v.isNull()) return null;
        try {
            return v.isNumber() ? v.decimalValue() : new BigDecimal(v.asText().trim());
        } catch (RuntimeException e) {
            return null;
        }
    }
}
