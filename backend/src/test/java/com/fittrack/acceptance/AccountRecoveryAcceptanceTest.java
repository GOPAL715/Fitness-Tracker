package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.fittrack.auth.AuthMailer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Password reset and email verification: token mailed once, hashed at rest, single-use,
 * expiring, and enumeration-safe at the forgot-password endpoint.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.rate-limit.auth-requests=100000",
        "app.rate-limit.api-requests=100000",
        "app.rate-limit.ai-requests=100000",
        "app.frontend-base-url=http://localhost:5173"
})
class AccountRecoveryAcceptanceTest extends AbstractAcceptanceTest {

    private static final Pattern TOKEN = Pattern.compile("token=([A-Za-z0-9_-]+)");

    @MockBean
    private AuthMailer mailer;

    private String tokenFromLastMail() {
        ArgumentCaptor<String> bodies = ArgumentCaptor.forClass(String.class);
        Mockito.verify(mailer, Mockito.atLeastOnce()).send(anyString(), anyString(), bodies.capture());
        Matcher matcher = TOKEN.matcher(bodies.getAllValues().get(bodies.getAllValues().size() - 1));
        assertThat(matcher.find()).as("mail body carries a token link").isTrue();
        return matcher.group(1);
    }

    private String emailOf(Session session) {
        return jdbc.queryForObject("select email from app_users where id=CAST(? AS uuid)",
                String.class, UUID.fromString(session.id()));
    }

    private MvcResult postJson(String path, Map<String, String> body) throws Exception {
        return mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(body))).andReturn();
    }

    @Test
    @DisplayName("password reset: mail token changes the password once, old password and old token die")
    void passwordResetFlow() throws Exception {
        Session session = register("reset-");
        Mockito.clearInvocations(mailer);

        assertStatus(postJson("/api/v1/auth/forgot-password", Map.of("email", emailOf(session))), 200);
        String token = tokenFromLastMail();

        assertStatus(postJson("/api/v1/auth/reset-password",
                Map.of("token", token, "password", "NewStrong123!")), 200);
        // Old password no longer authenticates; the new one does (fresh tokens issued).
        assertThat(postJson("/api/v1/auth/login",
                Map.of("email", emailOf(session), "password", "StrongPass123!"))
                .getResponse().getStatus()).isEqualTo(400);
        assertStatus(postJson("/api/v1/auth/login",
                Map.of("email", emailOf(session), "password", "NewStrong123!")), 200);
        // Single use: replaying the same token is rejected.
        assertStatus(postJson("/api/v1/auth/reset-password",
                Map.of("token", token, "password", "AnotherStrong1!")), 400);
    }

    @Test
    @DisplayName("password reset: a too-short new password is rejected without spending the token")
    void resetRejectsShortPasswordWithoutSpendingToken() throws Exception {
        Session session = register("reset-short-");
        Mockito.clearInvocations(mailer);
        assertStatus(postJson("/api/v1/auth/forgot-password", Map.of("email", emailOf(session))), 200);
        String token = tokenFromLastMail();

        assertStatus(postJson("/api/v1/auth/reset-password",
                Map.of("token", token, "password", "short")), 400);
        assertStatus(postJson("/api/v1/auth/reset-password",
                Map.of("token", token, "password", "StrongEnough1!")), 200);
    }

    @Test
    @DisplayName("password reset: unknown email gets the same acceptance and no mail")
    void forgotPasswordForUnknownEmailIsIndistinguishable() throws Exception {
        Mockito.clearInvocations(mailer);
        assertStatus(postJson("/api/v1/auth/forgot-password",
                Map.of("email", "nobody-" + UUID.randomUUID() + "@example.test")), 200);
        Mockito.verifyNoInteractions(mailer);
    }

    @Test
    @DisplayName("email verification: registration mail verifies once and /me reports it")
    void emailVerificationFlow() throws Exception {
        Session session = register("verify-");
        String token = tokenFromLastMail();

        assertStatus(postJson("/api/v1/auth/verify-email", Map.of("token", token)), 200);
        assertThat(json(getAs(session, "/api/v1/auth/me")).path("emailVerified").asBoolean()).isTrue();
        // Single use.
        assertStatus(postJson("/api/v1/auth/verify-email", Map.of("token", token)), 400);
    }

    @Test
    @DisplayName("email verification: resend requires auth and mails a fresh link")
    void resendVerificationSendsFreshMail() throws Exception {
        Session session = register("verify-resend-");
        Mockito.clearInvocations(mailer);

        assertStatus(call(session, post("/api/v1/auth/resend-verification")), 200);
        Mockito.verify(mailer, Mockito.times(1)).send(anyString(), anyString(), anyString());
        // Unauthenticated resend is refused before any mail is written.
        Mockito.clearInvocations(mailer);
        assertThat(mvc.perform(post("/api/v1/auth/resend-verification")).andReturn()
                .getResponse().getStatus()).isEqualTo(401);
        Mockito.verifyNoInteractions(mailer);
    }
}
