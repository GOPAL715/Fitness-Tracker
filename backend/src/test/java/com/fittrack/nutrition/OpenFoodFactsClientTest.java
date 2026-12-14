package com.fittrack.nutrition;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import java.util.concurrent.Executors;
import java.util.function.Function;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Open Food Facts mapping against a local stub HTTP server: the nutriment conversions
 * (kcal direct, kJ conversion, salt-to-sodium) and the not-found vs unavailable split
 * are the contract the barcode controller depends on.
 */
class OpenFoodFactsClientTest {

    private static HttpServer server;
    private static volatile Function<String, String> bodyByCode = code -> null;
    private static volatile int statusByDefault = 404;

    private static OpenFoodFactsClient client;

    @BeforeAll
    static void startStub() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v2/product", exchange -> {
            String path = exchange.getRequestURI().getPath();
            String code = path.substring(path.lastIndexOf('/') + 1).replace(".json", "");
            String body = bodyByCode.apply(code);
            int status = body == null ? statusByDefault : 200;
            byte[] bytes = (body == null ? "{}" : body).getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.setExecutor(Executors.newCachedThreadPool());
        server.start();
        client = new OpenFoodFactsClient("http://127.0.0.1:" + server.getAddress().getPort());
    }

    @AfterAll
    static void stopStub() {
        if (server != null) server.stop(0);
    }

    @Test
    @DisplayName("kcal-present payload maps per-100g macros and converts sodium g to mg")
    void mapsKcalPayload() {
        bodyByCode = code -> """
                {"code":"3017620422003","status":1,"product":{"product_name":"Nutella","brands":"Ferrero",
                 "categories_tags":["en:spreads","en:sweet-spreads"],
                 "nutriments":{"energy-kcal_100g":539,"energy_100g":2252,"proteins_100g":6.3,
                 "carbohydrates_100g":57.5,"fat_100g":31.8,"fiber_100g":1.1,"sugars_100g":56.3,"sodium_100g":0.107,
                 "vitamin-c_100g":0.0024,"calcium_100g":0.108,"iron_100g":0.003,"potassium_100g":0.395,
                 "vitamin-a_100g":0.00008}}}
                """;
        statusByDefault = 404;

        Optional<OpenFoodFactsClient.OffProduct> product = client.fetchProduct("3017620422003");

        assertThat(product).isPresent();
        assertThat(product.get().name()).isEqualTo("Nutella");
        assertThat(product.get().category()).isEqualTo("Packaged");
        assertThat(product.get().calories()).isEqualByComparingTo("539");
        assertThat(product.get().proteinG()).isEqualByComparingTo("6.3");
        assertThat(product.get().carbsG()).isEqualByComparingTo("57.5");
        assertThat(product.get().fatG()).isEqualByComparingTo("31.8");
        assertThat(product.get().sodiumMg()).as("0.107 g sodium is 107 mg").isEqualByComparingTo("107.000");
        // Open Food Facts publishes micronutrients in grams per 100 g; the catalog stores mg
        // (µg for vitamin A), and the client converts before returning.
        assertThat(product.get().vitaminCMg()).as("0.0024 g is 2.4 mg").isEqualByComparingTo("2.4");
        assertThat(product.get().calciumMg()).as("0.108 g is 108 mg").isEqualByComparingTo("108");
        assertThat(product.get().ironMg()).as("0.003 g is 3 mg").isEqualByComparingTo("3");
        assertThat(product.get().potassiumMg()).as("0.395 g is 395 mg").isEqualByComparingTo("395");
        assertThat(product.get().vitaminAUg()).as("0.00008 g is 80 µg").isEqualByComparingTo("80");
    }

    @Test
    @DisplayName("kJ-only energy converts to kcal and salt converts to sodium mg")
    void convertsKjAndSalt() {
        bodyByCode = code -> """
                {"status":1,"product":{"product_name":"Salted Snack","categories_tags":["en:beverages"],
                 "nutriments":{"energy_100g":2000,"proteins_100g":10,"carbohydrates_100g":50,
                 "fat_100g":5,"salt_100g":1.25}}}
                """;

        Optional<OpenFoodFactsClient.OffProduct> product = client.fetchProduct("5901234123457");

        assertThat(product).isPresent();
        assertThat(product.get().category()).as("beverage tag wins over the default").isEqualTo("Beverages");
        assertThat(product.get().calories()).as("2000 kJ / 4.184 = 478.01 kcal").isEqualByComparingTo("478.01");
        assertThat(product.get().sodiumMg()).as("1.25 g salt is 500 mg sodium").isEqualByComparingTo("500.00");
    }

    @Test
    @DisplayName("status-0 payload and HTTP 404 both read as not found, not as failures")
    void notFoundReadsEmpty() {
        bodyByCode = code -> "{\"status\":0,\"status_verbose\":\"product not found\"}";
        assertThat(client.fetchProduct("4006381333931")).isEmpty();

        bodyByCode = code -> null;
        statusByDefault = 404;
        assertThat(client.fetchProduct("4006381333931")).isEmpty();
    }

    @Test
    @DisplayName("a product without energy data is not cataloguable")
    void missingEnergyReadsEmpty() {
        bodyByCode = code -> """
                {"status":1,"product":{"product_name":"Mystery Item",
                 "nutriments":{"proteins_100g":5}}}
                """;
        assertThat(client.fetchProduct("3017620422003")).isEmpty();
    }

    @Test
    @DisplayName("a provider 5xx raises unavailable instead of reading as not-found")
    void serverErrorRaisesUnavailable() {
        bodyByCode = code -> null;
        statusByDefault = 503;
        try {
            assertThatThrownBy(() -> client.fetchProduct("3017620422003"))
                    .isInstanceOf(OpenFoodFactsClient.ProviderUnavailableException.class);
        } finally {
            statusByDefault = 404;
        }
    }
}
