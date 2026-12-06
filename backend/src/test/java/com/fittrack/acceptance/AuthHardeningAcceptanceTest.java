package com.fittrack.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.fittrack.auth.TotpService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Account hardening: TOTP enrolment + login challenge, authenticated password change with
 * other-session revocation, session listing/revocation, and password-confirmed deletion.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.rate-limit.auth-requests=100000",
        "app.rate-limit.api-requests=100000",
        "app.rate-limit.ai-requests=100000"
})
class AuthHardeningAcceptanceTest extends AbstractAcceptanceTest {

    @Autowired
    private TotpService totp;

    private MvcResult postJson(Session session, String path, Map<String, String> body) throws Exception {
        return call(session, post(path).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(body)));
    }

    private MvcResult postPublic(String path, Map<String, String> body) throws Exception {
        return mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(body))).andReturn();
    }

    private String wrongCodeFor(String secret) {
        String valid = totp.codeFor(secret, Instant.now());
        char first = valid.charAt(0) == '0' ? '1' : '0';
        return first + valid.substring(1);
    }

    private String enableTotp(Session session) throws Exception {
        MvcResult setup = postJson(session, "/api/v1/auth/2fa/setup", Map.of());
        assertStatus(setup, 200);
        String secret = json(setup).path("secret").asText();
        assertThat(json(setup).path("otpauthUrl").asText()).startsWith("otpauth://totp/");
        assertStatus(postJson(session, "/api/v1/auth/2fa/confirm",
                Map.of("code", wrongCodeFor(secret))), 400);
        assertStatus(postJson(session, "/api/v1/auth/2fa/confirm",
                Map.of("code", totp.codeFor(secret, Instant.now()))), 200);
        return secret;
    }

    @Test
    @DisplayName("2FA: login parks on a challenge token until the authenticator code verifies")
    void totpLoginChallenge() throws Exception {
        Session session = register("totp-");
        String secret = enableTotp(session);
        String email = jdbc.queryForObject("select email from app_users where id=CAST(? AS uuid)",
                String.class, UUID.fromString(session.id()));

        MvcResult parked = postPublic("/api/v1/auth/login",
                Map.of("email", email, "password", "StrongPass123!"));
        assertStatus(parked, 200);
        assertThat(json(parked).path("requiresTotp").asBoolean()).isTrue();
        assertThat(json(parked).path("access_token").isMissingNode()).isTrue();
        String tempToken = json(parked).path("tempToken").asText();
        assertThat(tempToken).isNotBlank();

        // A wrong code is rejected but does not burn the challenge (peek-then-consume).
        assertStatus(postPublic("/api/v1/auth/login/totp",
                Map.of("tempToken", tempToken, "code", wrongCodeFor(secret))), 400);

        MvcResult completed = postPublic("/api/v1/auth/login/totp",
                Map.of("tempToken", tempToken, "code", totp.codeFor(secret, Instant.now())));
        assertStatus(completed, 200);
        assertThat(json(completed).path("access_token").asText()).isNotBlank();

        // The challenge is single-use once spent successfully.
        assertStatus(postPublic("/api/v1/auth/login/totp",
                Map.of("tempToken", tempToken, "code", totp.codeFor(secret, Instant.now()))), 400);
    }

    @Test
    @DisplayName("2FA: disabling needs the current password plus a valid code")
    void totpDisableRestoresPasswordOnlyLogin() throws Exception {
        Session session = register("totp-off-");
        String secret = enableTotp(session);
        String code = totp.codeFor(secret, Instant.now());

        assertStatus(postJson(session, "/api/v1/auth/2fa/disable",
                Map.of("password", "WrongPass123!", "code", code)), 400);
        assertStatus(postJson(session, "/api/v1/auth/2fa/disable",
                Map.of("password", "StrongPass123!", "code", code)), 200);

        String email = jdbc.queryForObject("select email from app_users where id=CAST(? AS uuid)",
                String.class, UUID.fromString(session.id()));
        MvcResult login = postPublic("/api/v1/auth/login",
                Map.of("email", email, "password", "StrongPass123!"));
        assertStatus(login, 200);
        assertThat(json(login).path("access_token").asText()).isNotBlank();
    }

    @Test
    @DisplayName("change password: verifies current, replaces, and revokes other sessions only")
    void changePasswordRevokesOtherSessions() throws Exception {
        Session first = register("chg-pw-");
        String email = jdbc.queryForObject("select email from app_users where id=CAST(? AS uuid)",
                String.class, UUID.fromString(first.id()));
        MvcResult second = postPublic("/api/v1/auth/login",
                Map.of("email", email, "password", "StrongPass123!"));
        assertStatus(second, 200);
        String otherRefresh = json(second).path("refresh_token").asText();

        assertStatus(postJson(first, "/api/v1/auth/change-password",
                Map.of("currentPassword", "NopeWrong123!", "newPassword", "NewStrong123!")), 400);
        assertStatus(postJson(first, "/api/v1/auth/change-password",
                Map.of("currentPassword", "StrongPass123!", "newPassword", "NewStrong123!")), 200);

        // The other device's refresh token is dead; this session's still rotates.
        assertStatus(postPublic("/api/v1/auth/refresh", Map.of("refreshToken", otherRefresh)), 400);
        assertStatus(postPublic("/api/v1/auth/refresh", Map.of("refreshToken", first.refresh())), 200);
        assertThat(postPublic("/api/v1/auth/login",
                Map.of("email", email, "password", "StrongPass123!"))
                .getResponse().getStatus()).isEqualTo(400);
    }

    @Test
    @DisplayName("sessions: list shows devices with the current marked; revoke kills that family")
    void sessionsListAndRevoke() throws Exception {
        Session first = register("sess-");
        String email = jdbc.queryForObject("select email from app_users where id=CAST(? AS uuid)",
                String.class, UUID.fromString(first.id()));
        MvcResult second = mvc.perform(post("/api/v1/auth/login")
                        .header("User-Agent", "TestAgent/1.0")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(
                                Map.of("email", email, "password", "StrongPass123!"))))
                .andReturn();
        assertStatus(second, 200);
        String otherRefresh = json(second).path("refresh_token").asText();

        MvcResult listed = getAs(first, "/api/v1/auth/sessions");
        assertStatus(listed, 200);
        JsonNode sessions = json(listed);
        assertThat(sessions.size()).isGreaterThanOrEqualTo(2);
        String otherFamily = null;
        boolean sawCurrent = false;
        for (JsonNode row : sessions) {
            if (row.path("current").asBoolean()) sawCurrent = true;
            if ("TestAgent/1.0".equals(row.path("userAgent").asText())) otherFamily = row.path("familyId").asText();
        }
        assertThat(sawCurrent).isTrue();
        assertThat(otherFamily).isNotBlank();

        assertStatus(call(first, delete("/api/v1/auth/sessions/" + otherFamily)), 200);
        assertStatus(postPublic("/api/v1/auth/refresh", Map.of("refreshToken", otherRefresh)), 400);
        // A fabricated family id is a 404, never a silent success.
        assertStatus(call(first, delete("/api/v1/auth/sessions/" + UUID.randomUUID())), 404);
    }

    @Test
    @DisplayName("deletion: a password account must confirm with its current password")
    void deletionRequiresCorrectPassword() throws Exception {
        Session session = register("del-pw-");
        assertStatus(mvc.perform(delete("/api/v1/me")
                .header("Authorization", "Bearer " + session.access())).andReturn(), 401);
        assertStatus(mvc.perform(delete("/api/v1/me")
                        .header("Authorization", "Bearer " + session.access())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"WrongPass123!\"}")).andReturn(), 401);
        MvcResult deleted = mvc.perform(delete("/api/v1/me")
                        .header("Authorization", "Bearer " + session.access())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"StrongPass123!\"}"))
                .andReturn();
        assertStatus(deleted, 200);
        assertThat(json(deleted).path("deleted").asBoolean()).isTrue();
    }
}
