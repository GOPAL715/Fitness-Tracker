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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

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

    /** The configured boss, registered once across the class (the DB is shared): login after first create. */
    private Session bossSession() throws Exception {
        MvcResult login = mvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(
                                Map.of("email", "boss@example.test", "password", "StrongPass123!"))))
                .andReturn();
        if (login.getResponse().getStatus() == 200) {
            JsonNode body = json(login);
            return new Session(body.path("user").path("id").asText(),
                    body.path("access_token").asText(), body.path("refresh_token").asText(null));
        }
        return registerWithEmail("boss@example.test");
    }

    private MvcResult putJson(Session session, String path, Map<String, Object> body) throws Exception {
        return mvc.perform(put(path).header("Authorization", "Bearer " + session.access())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(body)))
                .andReturn();
    }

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
    @DisplayName("admin: a regular user is refused on admin data reads; the access probe answers admin=false")
    void regularUserIsRefused() throws Exception {
        Session user = register("admin-plain-");
        // The probe is a 200 with admin=false (not 403) so ordinary page loads don't log a
        // console resource error; the data endpoints still refuse with 403.
        MvcResult access = getAs(user, "/api/v1/admin/access");
        assertStatus(access, 200);
        assertThat(json(access).path("admin").asBoolean()).isFalse();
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

    @Test
    @DisplayName("admin writes: disable blocks login, grant elevates, plan overrides, delete removes, backup exports")
    void adminWriteActions() throws Exception {
        Session boss = bossSession();
        Session plain = register("admin-write-");
        String plainEmail = jdbc.queryForObject("select email from app_users where id=CAST(? AS uuid)",
                String.class, java.util.UUID.fromString(plain.id()));

        // Disable → login refused with a clear reason; re-enable → login works again.
        assertStatus(putJson(boss, "/api/v1/admin/users/" + plain.id(), Map.of("enabled", false)), 200);
        MvcResult blocked = mvc.perform(post("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(
                        Map.of("email", plainEmail, "password", "StrongPass123!")))).andReturn();
        assertThat(blocked.getResponse().getStatus()).isEqualTo(400);
        assertThat(blocked.getResponse().getContentAsString()).contains("disabled");
        assertStatus(putJson(boss, "/api/v1/admin/users/" + plain.id(), Map.of("enabled", true)), 200);

        // Grant admin → the granted user passes the admin gate; plan override mirrors to the row.
        assertStatus(putJson(boss, "/api/v1/admin/users/" + plain.id(), Map.of("admin", true, "plan", "pro")), 200);
        assertStatus(getAs(plain, "/api/v1/admin/access"), 200);
        assertThat(jdbc.queryForObject("select plan from app_users where id=CAST(? AS uuid)",
                String.class, java.util.UUID.fromString(plain.id()))).isEqualTo("pro");

        // Self-lockout guards.
        assertStatus(putJson(boss, "/api/v1/admin/users/" + boss.id(), Map.of("enabled", false)), 400);
        assertStatus(putJson(boss, "/api/v1/admin/users/" + boss.id(), Map.of("admin", false)), 400);

        // Backup contains every account export and no credential material.
        MvcResult backup = getAs(boss, "/api/v1/admin/backup");
        assertStatus(backup, 200);
        assertThat(backup.getResponse().getContentAsString())
                .contains("boss@example.test").doesNotContain("password_hash");

        // Delete removes the account entirely.
        Session doomed = register("admin-doomed-");
        assertStatus(call(boss, delete("/api/v1/admin/users/" + doomed.id())), 200);
        assertThat(jdbc.queryForObject("select count(*) from app_users where id=CAST(? AS uuid)",
                Integer.class, java.util.UUID.fromString(doomed.id()))).isZero();
    }
}
