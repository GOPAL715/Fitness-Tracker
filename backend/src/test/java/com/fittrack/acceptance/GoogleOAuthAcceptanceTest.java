package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.fittrack.auth.GoogleOAuthHttpClient;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Google sign-in against a fake Google boundary: config reporting, find-or-create account
 * semantics (one account per Google email, starter profile created), and a working session.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.rate-limit.auth-requests=100000",
        "app.rate-limit.api-requests=100000",
        "app.rate-limit.ai-requests=100000",
        "app.oauth.google.client-id=test-client-id",
        "app.oauth.google.client-secret=test-secret"
})
class GoogleOAuthAcceptanceTest extends AbstractAcceptanceTest {

    @MockBean
    private GoogleOAuthHttpClient google;

    private MvcResult googleLogin() throws Exception {
        return mvc.perform(post("/api/v1/auth/oauth/google")
                .contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(Map.of(
                        "code", "auth-code",
                        "redirectUri", "http://localhost:5173/auth/callback")))).andReturn();
    }

    @Test
    @DisplayName("google config reports enabled with the public client id")
    void configReportsEnabled() throws Exception {
        MvcResult result = mvc.perform(get("/api/v1/auth/oauth/google/config")).andReturn();
        assertStatus(result, 200);
        assertThat(json(result).path("enabled").asBoolean()).isTrue();
        assertThat(json(result).path("clientId").asText()).isEqualTo("test-client-id");
    }

    @Test
    @DisplayName("google login creates the account once and reuses it on the second sign-in")
    void loginFindsOrCreatesAccount() throws Exception {
        String email = "oauth-" + UUID.randomUUID() + "@example.test";
        Mockito.when(google.exchange(anyString(), anyString()))
                .thenReturn(new GoogleOAuthHttpClient.GoogleProfile(email, "OAuth User", true));

        MvcResult first = googleLogin();
        assertStatus(first, 200);
        String userId = json(first).path("user").path("id").asText();
        String access = json(first).path("access_token").asText();
        assertThat(access).isNotBlank();
        assertThat(json(first).path("user").path("email").asText()).isEqualTo(email);
        assertThat(json(first).path("user").path("emailVerified").asBoolean()).isTrue();

        Session session = new Session(userId, access);
        assertStatus(getAs(session, "/api/v1/auth/me"), 200);

        MvcResult second = googleLogin();
        assertStatus(second, 200);
        assertThat(json(second).path("user").path("id").asText()).isEqualTo(userId);
        assertThat(jdbc.queryForObject("select count(*) from app_users where email=?",
                Integer.class, email)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from fitness_profile where user_id=CAST(? AS uuid)",
                Integer.class, UUID.fromString(userId))).isEqualTo(1);
    }
}
