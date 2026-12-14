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
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Global sign-out (V41): POST /auth/sessions/revoke-all bumps users.token_version so
 * every live access token dies at the filter, and revokes all refresh tokens in bulk.
 * Other users are untouched; a fresh login afterwards works normally.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.rate-limit.auth-requests=100000",
        "app.rate-limit.api-requests=100000",
        "app.rate-limit.ai-requests=100000"
})
class SignOutAllAcceptanceTest extends AbstractAcceptanceTest {

    private record Reg(String email, Session session) {}

    private Reg registerUser(String prefix) throws Exception {
        String email = prefix + UUID.randomUUID() + "@example.test";
        MvcResult result = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(
                                Map.of("email", email, "password", "StrongPass123!"))))
                .andReturn();
        assertStatus(result, 200);
        JsonNode body = json(result);
        return new Reg(email, new Session(body.path("user").path("id").asText(),
                body.path("access_token").asText(), body.path("refresh_token").asText(null)));
    }

    private Session login(String email) throws Exception {
        MvcResult result = mvc.perform(post("/api/v1/auth/login")
                        .header("User-Agent", "OtherDevice/1.0")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(
                                Map.of("email", email, "password", "StrongPass123!"))))
                .andReturn();
        assertStatus(result, 200);
        JsonNode body = json(result);
        return new Session(body.path("user").path("id").asText(),
                body.path("access_token").asText(), body.path("refresh_token").asText(null));
    }

    private MvcResult refresh(String rawRefresh) throws Exception {
        return mvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("refreshToken", rawRefresh))))
                .andReturn();
    }

    @Test
    @DisplayName("sign-out-everywhere: all access tokens die, all refresh tokens are revoked, fresh login works")
    void revokeAllKillsEverySession() throws Exception {
        Reg reg = registerUser("sao-");
        Session first = reg.session();
        Session otherDevice = login(reg.email());
        assertStatus(getAs(otherDevice, "/api/v1/auth/sessions"), 200);

        MvcResult revoked = call(first, post("/api/v1/auth/sessions/revoke-all"));
        assertStatus(revoked, 200);
        assertThat(json(revoked).path("revokedAll").asBoolean()).isTrue();

        // The other device's access token is dead at the filter despite valid signature/expiry...
        assertStatus(getAs(otherDevice, "/api/v1/auth/sessions"), 401);
        // ...and so is the session that performed the sign-out (client clears locally).
        assertStatus(getAs(first, "/api/v1/auth/sessions"), 401);
        // Refresh tokens were revoked in bulk too.
        assertStatus(refresh(otherDevice.refresh()), 400);
        assertStatus(refresh(first.refresh()), 400);

        // A fresh login works normally.
        Session again = login(reg.email());
        assertStatus(getAs(again, "/api/v1/auth/sessions"), 200);
        assertStatus(refresh(again.refresh()), 200);
    }

    @Test
    @DisplayName("sign-out-everywhere: requires authentication")
    void revokeAllRequiresAuth() throws Exception {
        assertStatus(mvc.perform(post("/api/v1/auth/sessions/revoke-all")).andReturn(), 401);
    }

    @Test
    @DisplayName("sign-out-everywhere: another user's sessions are untouched")
    void revokeAllLeavesOtherUsersAlone() throws Exception {
        Session mine = registerUser("sao-mine-").session();
        Session theirs = registerUser("sao-theirs-").session();

        assertStatus(call(mine, post("/api/v1/auth/sessions/revoke-all")), 200);

        assertStatus(getAs(theirs, "/api/v1/auth/sessions"), 200);
        assertStatus(refresh(theirs.refresh()), 200);
    }
}
