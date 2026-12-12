package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

import org.springframework.test.web.servlet.MvcResult;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Barcode fallback: a valid-GTIN catalog miss is fetched from Open Food Facts (stubbed
 * here, never the network) and catalogued, so the next scan is a catalog hit; invalid
 * check digits and provider misses never reach the provider or the catalog.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class BarcodeOffAcceptanceTest extends AbstractAcceptanceTest {

    private static final AtomicInteger OFF_CALLS = new AtomicInteger();
    private static final HttpServer OFF_STUB = startStub();
    private static final int OFF_PORT = OFF_STUB.getAddress().getPort();

    private static HttpServer startStub() {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/api/v2/product", exchange -> {
                OFF_CALLS.incrementAndGet();
                String path = exchange.getRequestURI().getPath();
                String code = path.substring(path.lastIndexOf('/') + 1).replace(".json", "");
                String body = switch (code) {
                    case "3017620422003" -> """
                            {"code":"3017620422003","status":1,"product":{"product_name":"Stubella Spread",
                             "nutriments":{"energy-kcal_100g":539,"proteins_100g":6.3,"carbohydrates_100g":57.5,
                             "fat_100g":31.8,"fiber_100g":1.1,"sugars_100g":56.3,"sodium_100g":0.107}}}
                            """;
                    case "4006381333931" -> "{\"status\":0,\"status_verbose\":\"product not found\"}";
                    default -> null;
                };
                int status = body == null ? 404 : 200;
                byte[] bytes = (body == null ? "{}" : body).getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(status, bytes.length);
                try (OutputStream os = exchange.getResponseBody()) {
                    os.write(bytes);
                }
            });
            server.setExecutor(Executors.newCachedThreadPool());
            server.start();
            return server;
        } catch (IOException e) {
            throw new IllegalStateException("barcode stub server failed to start", e);
        }
    }

    @DynamicPropertySource
    static void offUrl(DynamicPropertyRegistry registry) {
        registry.add("app.openfoodfacts.base-url", () -> "http://127.0.0.1:" + OFF_PORT);
    }

    @Test
    @DisplayName("a catalog miss is fetched from Open Food Facts once and then catalogued")
    void missIsFetchedAndCatalogued() throws Exception {
        Session session = register("barcode-off-");
        int callsBefore = OFF_CALLS.get();

        MvcResult found = getAs(session, "/api/v1/foods/barcode/3017620422003");
        assertStatus(found, 200);
        assertThat(json(found).path("name").asText()).isEqualTo("Stubella Spread");
        assertThat(json(found).path("source").asText()).isEqualTo("Open Food Facts");
        assertThat(json(found).path("calories").asText()).isEqualTo("539");
        assertThat(OFF_CALLS.get()).as("first scan consults the provider once").isEqualTo(callsBefore + 1);

        String id = json(found).path("id").asText();
        assertThat(jdbc.queryForObject("select count(*) from foods where barcode=?",
                Integer.class, "3017620422003")).isEqualTo(1);

        // Second scan: catalog hit, no new provider call, same row.
        MvcResult again = getAs(session, "/api/v1/foods/barcode/3017620422003");
        assertStatus(again, 200);
        assertThat(json(again).path("id").asText()).isEqualTo(id);
        assertThat(OFF_CALLS.get()).as("second scan must not re-consult the provider").isEqualTo(callsBefore + 1);
    }

    @Test
    @DisplayName("the EAN-13 alias of a catalogued UPC-A resolves without provider calls")
    void aliasResolvesFromCatalog() throws Exception {
        Session session = register("barcode-alias-");
        // A UPC-A no other suite uses (shared container DB): 036000291452, alias 0036000291452.
        jdbc.update("insert into foods(id,name,barcode,calories,protein_g,carbs_g,fat_g) "
                        + "values (?,?,?,100,1,20,2)",
                UUID.randomUUID(), "Alias Oats", "036000291452");
        int callsBefore = OFF_CALLS.get();

        assertStatus(getAs(session, "/api/v1/foods/barcode/0036000291452"), 200);
        assertThat(json(getAs(session, "/api/v1/foods/barcode/0036000291452")).path("name").asText())
                .isEqualTo("Alias Oats");
        assertThat(OFF_CALLS.get()).as("alias hits must stay in the catalog").isEqualTo(callsBefore);
    }

    @Test
    @DisplayName("an invalid GTIN check digit is a 404 and never reaches the provider")
    void invalidCheckDigitSkipsProvider() throws Exception {
        Session session = register("barcode-badgtin-");
        int callsBefore = OFF_CALLS.get();

        assertStatus(getAs(session, "/api/v1/foods/barcode/999999999999"), 404);
        assertThat(OFF_CALLS.get()).isEqualTo(callsBefore);
    }

    @Test
    @DisplayName("a provider miss stays a clean 404 and catalogues nothing")
    void providerMissCataloguesNothing() throws Exception {
        Session session = register("barcode-offmiss-");

        assertStatus(getAs(session, "/api/v1/foods/barcode/4006381333931"), 404);
        assertThat(jdbc.queryForObject("select count(*) from foods where barcode=?",
                Integer.class, "4006381333931")).isZero();
    }
}
