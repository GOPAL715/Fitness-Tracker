package com.fittrack.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Admin panel backend: only a configured admin email (or an ADMIN role row) may read
 * deployment-wide data; everyone else gets a flat 403 and no account material ever leaks.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.rate-limit.auth-requests=100000",
        "app.rate-limit.api-requests=100000",
        "app.rate-limit.ai-requests=100000",
        "app.admin-emails=boss@example.test"
})
class AdminAcceptanceTest extends AbstractAcceptanceTest {

    private Session registerWithEmail(String email) throws Exception {
        MvcResult result = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(
                                Map.of("email", email, "password", "StrongPass123!"))))
                .andReturn();
        assertStatus(result, 200);
        JsonNode body = json(result);
        return new Session(body.path("user").path("id").asText(),
                body.path("access_token").asText(), body.path("refresh_token").asText(null));
    }

    @Test
    @DisplayName("admin: a regular user is refused on every admin read")
    void regularUserIsRefused() throws Exception {
        Session user = register("admin-plain-");
        assertStatus(getAs(user, "/api/v1/admin/access"), 403);
        assertStatus(getAs(user, "/api/v1/admin/overview"), 403);
        assertStatus(getAs(user, "/api/v1/admin/users"), 403);
    }

    @Test
    @DisplayName("admin: the configured admin email sees overview counts and the user list")
    void configuredAdminSeesOverviewAndUsers() throws Exception {
        Session boss = registerWithEmail("boss@example.test");
        register("admin-other-");

        MvcResult access = getAs(boss, "/api/v1/admin/access");
        assertStatus(access, 200);
        assertThat(json(access).path("admin").asBoolean()).isTrue();

        MvcResult overview = getAs(boss, "/api/v1/admin/overview");
        assertStatus(overview, 200);
        JsonNode totals = json(overview);
        assertThat(totals.path("users").asLong()).isGreaterThanOrEqualTo(2);
        assertThat(totals.path("aiCostUsd").isNumber()).isTrue();

        MvcResult users = getAs(boss, "/api/v1/admin/users?limit=100");
        assertStatus(users, 200);
        boolean foundBoss = false;
        for (JsonNode row : json(users)) {
            assertThat(row.path("email").asText()).isNotBlank();
            assertThat(row.has("passwordHash")).as("no password material leaks").isFalse();
            assertThat(row.has("workoutSessions")).isTrue();
            if ("boss@example.test".equals(row.path("email").asText())) {
                foundBoss = true;
                assertThat(row.path("emailVerified").asBoolean()).isFalse();
            }
        }
        assertThat(foundBoss).isTrue();
    }
}
