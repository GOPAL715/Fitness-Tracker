package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MvcResult;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

/**
 * User-owned custom foods (V24): creation, owner-only visibility across app-data, the
 * generic foods resource, barcode lookup and meal composition, and barcode uniqueness
 * scoped per owner. The Open Food Facts base URL points at a local stub that knows no
 * products, so a scoped miss deterministically ends in the provider 404.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class CustomFoodAcceptanceTest extends AbstractAcceptanceTest {

    private static final AtomicInteger OFF_CALLS = new AtomicInteger();
    private static final HttpServer OFF_STUB = startStub();
    private static final int OFF_PORT = OFF_STUB.getAddress().getPort();

    private static HttpServer startStub() {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/api/v2/product", exchange -> {
                OFF_CALLS.incrementAndGet();
                byte[] bytes = "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(404, bytes.length);
                try (java.io.OutputStream os = exchange.getResponseBody()) {
                    os.write(bytes);
                }
            });
            server.setExecutor(Executors.newCachedThreadPool());
            server.start();
            return server;
        } catch (IOException e) {
            throw new IllegalStateException("custom-food OFF stub failed to start", e);
        }
    }

    @DynamicPropertySource
    static void offUrl(DynamicPropertyRegistry registry) {
        registry.add("app.openfoodfacts.base-url", () -> "http://127.0.0.1:" + OFF_PORT);
    }

    private MvcResult postAs(Session s, String path, String body) throws Exception {
        return mvc.perform(post(path).header("Authorization", "Bearer " + s.access())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
    }

    private MvcResult createCustom(Session s, String body) throws Exception {
        return mvc.perform(post("/api/v1/foods/custom")
                .header("Authorization", "Bearer " + s.access())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
    }

    private static String customBody(String name, String barcode) {
        // Parentheses matter: .formatted binds tighter than +, so without them only the
        // last literal would be formatted and the %s placeholders would ship literally.
        return ("{\"name\":\"%s\",\"barcode\":\"%s\",\"calories\":120,\"protein_g\":3,"
                + "\"carbs_g\":15,\"fat_g\":5,\"sodium_mg\":300,\"vitamin_c_mg\":12.5,"
                + "\"calcium_mg\":40,\"iron_mg\":1.2,\"potassium_mg\":350,\"vitamin_a_ug\":80}").formatted(name, barcode);
    }

    @Test
    @DisplayName("a custom food is visible to its owner everywhere and to nobody else")
    void customFoodIsOwnerOnly() throws Exception {
        Session owner = register("custom-owner-");
        Session other = register("custom-other-");

        MvcResult created = createCustom(owner, customBody("Mom's Curry Sauce", "5901234123457"));
        assertStatus(created, 200);
        String id = json(created).path("id").asText();
        assertThat(json(created).path("source").asText()).isEqualTo("custom");
        assertThat(json(created).path("barcode").asText()).isEqualTo("5901234123457");
        assertThat(json(created).path("vitamin_c_mg").decimalValue()).isEqualByComparingTo("12.5");
        assertThat(json(created).path("calcium_mg").decimalValue()).isEqualByComparingTo("40");
        assertThat(json(created).path("iron_mg").decimalValue()).isEqualByComparingTo("1.2");
        assertThat(json(created).path("potassium_mg").decimalValue()).isEqualByComparingTo("350");
        assertThat(json(created).path("vitamin_a_ug").decimalValue()).isEqualByComparingTo("80");

        // Owner: app-data, single read and barcode lookup all resolve it.
        assertThat(json(getAs(owner, "/api/v1/app-data")).path("foods"))
                .anyMatch(f -> id.equals(f.path("id").asText()));
        assertStatus(getAs(owner, "/api/v1/foods/" + id), 200);
        assertStatus(getAs(owner, "/api/v1/foods/barcode/5901234123457"), 200);

        // Other account: invisible in app-data, unreadable by id, and its barcode lookup
        // is a scoped miss that falls through to the provider (stub: not found) -> 404.
        int callsBefore = OFF_CALLS.get();
        assertThat(json(getAs(other, "/api/v1/app-data")).path("foods"))
                .noneMatch(f -> id.equals(f.path("id").asText()));
        assertStatus(getAs(other, "/api/v1/foods/" + id), 404);
        assertStatus(getAs(other, "/api/v1/foods/barcode/5901234123457"), 404);
        assertThat(OFF_CALLS.get()).as("the scoped miss consulted the provider once").isEqualTo(callsBefore + 1);

        // The shared catalog is unaffected: both accounts still see catalog rows.
        assertThat(json(getAs(other, "/api/v1/app-data")).path("foods").size()).isGreaterThan(0);
    }

    @Test
    @DisplayName("a duplicate barcode among the caller's own foods is a 409, per-owner")
    void duplicateBarcodeConflictsPerOwner() throws Exception {
        Session owner = register("custom-dup-");
        Session other = register("custom-dup-other-");

        assertStatus(createCustom(owner, customBody("First Sauce", "5901234123457")), 200);
        MvcResult duplicate = createCustom(owner, customBody("Second Sauce", "5901234123457"));
        assertThat(duplicate.getResponse().getStatus()).isEqualTo(409);

        // Another account may hold the same barcode in its own list.
        assertStatus(createCustom(other, customBody("Other Sauce", "5901234123457")), 200);
    }

    @Test
    @DisplayName("an invalid GTIN barcode is rejected before anything is stored")
    void invalidBarcodeRejected() throws Exception {
        Session session = register("custom-badgtin-");
        MvcResult result = createCustom(session, customBody("Bad Code", "999999999999"));
        assertThat(result.getResponse().getStatus()).isEqualTo(400);
        assertThat(jdbc.queryForObject("select count(*) from foods where user_id=CAST(? AS uuid)",
                Integer.class, session.id())).isZero();
    }

    @Test
    @DisplayName("deleting a custom food: owner-only, gone afterwards, catalog rows refuse")
    void deleteCustomFood() throws Exception {
        Session owner = register("custom-del-owner-");
        Session other = register("custom-del-other-");
        String foodId = json(createCustom(owner, customBody("Disposable Sauce", "5901234123457")))
                .path("id").asText();

        // Another account cannot delete it, and the shared catalog cannot be deleted either.
        assertThat(mvc.perform(delete("/api/v1/foods/custom/" + foodId)
                .header("Authorization", "Bearer " + other.access())).andReturn()
                .getResponse().getStatus()).isEqualTo(404);
        String catalogId = json(getAs(owner, "/api/v1/app-data")).path("foods").get(0).path("id").asText();
        assertThat(mvc.perform(delete("/api/v1/foods/custom/" + catalogId)
                .header("Authorization", "Bearer " + owner.access())).andReturn()
                .getResponse().getStatus()).isEqualTo(404);

        assertStatus(mvc.perform(delete("/api/v1/foods/custom/" + foodId)
                .header("Authorization", "Bearer " + owner.access())).andReturn(), 200);
        assertThat(json(getAs(owner, "/api/v1/app-data")).path("foods"))
                .noneMatch(f -> foodId.equals(f.path("id").asText()));
        assertThat(mvc.perform(delete("/api/v1/foods/custom/" + foodId)
                .header("Authorization", "Bearer " + owner.access())).andReturn()
                .getResponse().getStatus()).isEqualTo(404);
    }

    @Test
    @DisplayName("a custom food referenced by logged meals cannot be deleted (409)")
    void deleteReferencedCustomFoodBlocked() throws Exception {
        Session owner = register("custom-delref-");
        String foodId = json(createCustom(owner, customBody("Logged Sauce", "5901234123457")))
                .path("id").asText();
        String meal = "{\"meal\":{\"meal_date\":\"2026-12-01\",\"meal_type\":\"DINNER\",\"name\":\"Saucy\",\"source\":\"manual\"},"
                + "\"items\":[{\"food_id\":\"" + foodId + "\",\"grams\":150,\"quantity\":1}]}";
        assertStatus(postAs(owner, "/api/v1/meals/complete", meal), 200);

        assertThat(mvc.perform(delete("/api/v1/foods/custom/" + foodId)
                .header("Authorization", "Bearer " + owner.access())).andReturn()
                .getResponse().getStatus()).isEqualTo(409);
    }

    @Test
    @DisplayName("editing an own custom food updates it everywhere; foreign edits 404, duplicate barcodes 409")
    void editCustomFood() throws Exception {
        Session owner = register("custom-edit-owner-");
        Session other = register("custom-edit-other-");
        String foodId = json(createCustom(owner, customBody("Edit Sauce", "5901234123457")))
                .path("id").asText();
        String secondId = json(createCustom(owner,
                "{\"name\":\"Second Sauce\",\"calories\":90,\"protein_g\":2,\"carbs_g\":9,\"fat_g\":4}"))
                .path("id").asText();

        // Owner edits name + macros and clears the barcode.
        MvcResult edited = mvc.perform(put("/api/v1/foods/custom/" + foodId)
                .header("Authorization", "Bearer " + owner.access())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Renamed Sauce\",\"calories\":200,\"protein_g\":10,\"carbs_g\":20,\"fat_g\":8}"))
                .andReturn();
        assertStatus(edited, 200);
        assertThat(json(edited).path("name").asText()).isEqualTo("Renamed Sauce");
        assertThat(json(edited).path("calories").asInt()).isEqualTo(200);
        assertThat(json(edited).path("barcode").isNull()).isTrue();

        // The cleared barcode no longer resolves to the edited food.
        assertStatus(getAs(owner, "/api/v1/foods/barcode/5901234123457"), 404);

        // Foreign edit and catalog-row edit are both plain 404s.
        assertThat(mvc.perform(put("/api/v1/foods/custom/" + foodId)
                .header("Authorization", "Bearer " + other.access())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Hijacked\",\"calories\":1}")).andReturn()
                .getResponse().getStatus()).isEqualTo(404);
        String catalogId = json(getAs(owner, "/api/v1/app-data")).path("foods").get(0).path("id").asText();
        assertThat(mvc.perform(put("/api/v1/foods/custom/" + catalogId)
                .header("Authorization", "Bearer " + owner.access())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Hijacked\",\"calories\":1}")).andReturn()
                .getResponse().getStatus()).isEqualTo(404);

        // Editing onto a barcode the owner already holds elsewhere conflicts.
        assertStatus(createCustom(owner, customBody("Barcode Holder", "036000291452")), 200);
        MvcResult conflict = mvc.perform(put("/api/v1/foods/custom/" + secondId)
                .header("Authorization", "Bearer " + owner.access())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Second Sauce\",\"barcode\":\"036000291452\",\"calories\":90}"))
                .andReturn();
        assertThat(conflict.getResponse().getStatus()).isEqualTo(409);
    }

    @Test
    @DisplayName("editing a referenced custom food is allowed and leaves logged meal totals as recorded")
    void editReferencedFoodKeepsHistory() throws Exception {
        Session owner = register("custom-editref-");
        String foodId = json(createCustom(owner, customBody("Logged Sauce", "5901234123457")))
                .path("id").asText();
        String meal = "{\"meal\":{\"meal_date\":\"2026-12-01\",\"meal_type\":\"DINNER\",\"name\":\"Saucy\",\"source\":\"manual\"},"
                + "\"items\":[{\"food_id\":\"" + foodId + "\",\"grams\":150,\"quantity\":1}]}";
        String mealId = json(postAs(owner, "/api/v1/meals/complete", meal)).path("id").asText();

        assertStatus(mvc.perform(put("/api/v1/foods/custom/" + foodId)
                .header("Authorization", "Bearer " + owner.access())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Logged Sauce\",\"calories\":200,\"protein_g\":3,\"carbs_g\":15,\"fat_g\":5}"))
                .andReturn(), 200);

        assertThat(jdbc.queryForObject("select calories from meals where id=CAST(? AS uuid)",
                java.math.BigDecimal.class, mealId))
                .as("the logged meal's stored total is history and does not move with the edit")
                .isEqualByComparingTo("180.00");
    }

    @Test
    @DisplayName("a custom food logs into meals for its owner and is refused for others")
    void customFoodLogsIntoMeals() throws Exception {
        Session owner = register("custom-meal-");
        Session other = register("custom-meal-other-");
        String foodId = json(createCustom(owner, customBody("Meal Sauce", "5901234123457"))).path("id").asText();

        String meal = "{\"meal\":{\"meal_date\":\"2026-12-01\",\"meal_type\":\"DINNER\",\"name\":\"Saucy\",\"source\":\"manual\"},"
                + "\"items\":[{\"food_id\":\"" + foodId + "\",\"grams\":150,\"quantity\":1}]}";
        MvcResult saved = mvc.perform(post("/api/v1/meals/complete")
                .header("Authorization", "Bearer " + owner.access())
                .contentType(MediaType.APPLICATION_JSON).content(meal)).andReturn();
        assertStatus(saved, 200);
        assertThat(jdbc.queryForObject("select calories from meals where id=CAST(? AS uuid)",
                java.math.BigDecimal.class, json(saved).path("id").asText()))
                .as("120 kcal/100g at 150 g is 180 kcal, per-100g basis as everywhere")
                .isEqualByComparingTo("180.00");

        MvcResult foreign = mvc.perform(post("/api/v1/meals/complete")
                .header("Authorization", "Bearer " + other.access())
                .contentType(MediaType.APPLICATION_JSON).content(meal)).andReturn();
        assertThat(foreign.getResponse().getStatus()).isEqualTo(404);
    }
}
