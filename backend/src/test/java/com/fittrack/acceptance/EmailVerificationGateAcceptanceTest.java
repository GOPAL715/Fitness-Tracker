package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.fittrack.auth.AuthMailer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * The opt-in verified-email gate: with {@code APP_REQUIRE_EMAIL_VERIFICATION=true}, a correct
 * password alone does not sign an unverified user in — until the mailed link is spent.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.rate-limit.auth-requests=100000",
        "app.rate-limit.api-requests=100000",
        "app.rate-limit.ai-requests=100000",
        "app.require-email-verification=true"
})
class EmailVerificationGateAcceptanceTest extends AbstractAcceptanceTest {

    @MockBean
    private AuthMailer mailer;

    @Test
    @DisplayName("verified gate: unverified login is refused, verified login succeeds")
    void unverifiedLoginIsRefusedUntilVerified() throws Exception {
        Session session = register("gate-");
        String email = jdbc.queryForObject("select email from app_users where id=CAST(? AS uuid)",
                String.class, UUID.fromString(session.id()));

        MvcResult blocked = mvc.perform(post("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(
                        Map.of("email", email, "password", "StrongPass123!")))).andReturn();
        assertThat(blocked.getResponse().getStatus()).isEqualTo(400);
        assertThat(blocked.getResponse().getContentAsString()).contains("not verified");

        ArgumentCaptor<String> bodies = ArgumentCaptor.forClass(String.class);
        Mockito.verify(mailer, Mockito.atLeastOnce()).send(anyString(), anyString(), bodies.capture());
        Matcher matcher = Pattern.compile("token=([A-Za-z0-9_-]+)")
                .matcher(bodies.getAllValues().get(bodies.getAllValues().size() - 1));
        assertThat(matcher.find()).isTrue();
        String token = matcher.group(1);

        assertStatus(mvc.perform(post("/api/v1/auth/verify-email")
                .contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(Map.of("token", token)))).andReturn(), 200);

        MvcResult allowed = mvc.perform(post("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(
                        Map.of("email", email, "password", "StrongPass123!")))).andReturn();
        assertStatus(allowed, 200);
        assertThat(json(allowed).path("access_token").asText()).isNotBlank();
    }
}
