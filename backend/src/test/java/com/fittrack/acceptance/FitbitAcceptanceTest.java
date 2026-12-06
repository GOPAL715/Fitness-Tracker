package com.fittrack.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.fittrack.health.FitbitHttpClient;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;

import java.time.LocalDate;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Fitbit OAuth + sync against a fake Fitbit boundary: authorize → callback (encrypted token
 * storage, device row) → 7-day sync into daily_metrics. State tokens are single-use.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.rate-limit.auth-requests=100000",
        "app.rate-limit.api-requests=100000",
        "app.rate-limit.ai-requests=100000",
        "app.fitbit.client-id=test-fitbit-id",
        "app.fitbit.client-secret=test-fitbit-secret"
})
class FitbitAcceptanceTest extends AbstractAcceptanceTest {

    @MockBean
    private FitbitHttpClient fitbit;

    private static final String REDIRECT = "http://localhost:5173/health/fitbit/callback";

    private String authorizeState(Session session) throws Exception {
        MvcResult result = call(session, get("/api/v1/health/fitbit/authorize")
                .param("redirectUri", REDIRECT));
        assertStatus(result, 200);
        String url = json(result).path("url").asText();
        assertThat(url).startsWith("https://www.fitbit.com/oauth2/authorize?");
        Matcher matcher = Pattern.compile("state=([^&]+)").matcher(url);
        assertThat(matcher.find()).isTrue();
        return matcher.group(1);
    }

    @Test
    @DisplayName("fitbit: authorize → callback stores encrypted tokens; sync writes daily metrics")
    void connectAndSync() throws Exception {
        Session session = register("fitbit-");
        String state = authorizeState(session);

        Mockito.when(fitbit.exchange(eq("code-1"), eq(REDIRECT)))
                .thenReturn(new FitbitHttpClient.TokenResponse(
                        "access-token-xyz", "refresh-token-xyz", 3600, "fitbit-user-1"));

        MvcResult callback = mvc.perform(post("/api/v1/health/fitbit/callback")
                        .header("Authorization", "Bearer " + session.access())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "code", "code-1", "state", state, "redirectUri", REDIRECT))))
                .andReturn();
        assertStatus(callback, 200);
        assertThat(json(callback).path("connected").asBoolean()).isTrue();

        // Tokens rest encrypted, never as the plaintext Fitbit issued.
        String stored = jdbc.queryForObject(
                "select access_token from provider_oauth_tokens where user_id=CAST(? AS uuid) and provider='fitbit'",
                String.class, session.id());
        assertThat(stored).isNotNull().doesNotContain("access-token-xyz");
        assertThat(jdbc.queryForObject(
                "select count(*) from health_devices where user_id=CAST(? AS uuid) and provider='fitbit'",
                Integer.class, session.id())).isEqualTo(1);

        // The integrations catalogue now advertises Fitbit as connectable for this deployment.
        boolean fitbitConnectable = false;
        for (JsonNode integration : json(getAs(session, "/api/v1/health/integrations")).path("integrations")) {
            if ("fitbit".equals(integration.path("provider").asText())) {
                fitbitConnectable = integration.path("connectable").asBoolean();
            }
        }
        assertThat(fitbitConnectable).isTrue();

        Mockito.when(fitbit.fetchDay(eq("access-token-xyz"), any(LocalDate.class)))
                .thenReturn(new FitbitHttpClient.DayData(8000, 2100, 7.5));
        MvcResult sync = call(session, post("/api/v1/health/fitbit/sync"));
        assertStatus(sync, 200);
        assertThat(json(sync).path("daysSynced").asInt()).isEqualTo(7);
        assertThat(jdbc.queryForObject(
                "select count(*) from daily_metrics where user_id=CAST(? AS uuid) and steps=8000",
                Integer.class, session.id())).isEqualTo(7);

        // Disconnect removes the stored credentials and the device row.
        assertStatus(call(session, delete("/api/v1/health/fitbit")), 200);
        assertThat(jdbc.queryForObject(
                "select count(*) from provider_oauth_tokens where user_id=CAST(? AS uuid)",
                Integer.class, session.id())).isEqualTo(0);
    }

    @Test
    @DisplayName("fitbit: a spent OAuth state cannot be replayed")
    void stateIsSingleUse() throws Exception {
        Session session = register("fitbit-state-");
        String state = authorizeState(session);
        Mockito.when(fitbit.exchange(anyString(), anyString()))
                .thenReturn(new FitbitHttpClient.TokenResponse("a-token", "r-token", 3600, "u1"));

        Map<String, String> body = Map.of("code", "c", "state", state, "redirectUri", REDIRECT);
        assertStatus(mvc.perform(post("/api/v1/health/fitbit/callback")
                        .header("Authorization", "Bearer " + session.access())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(body))).andReturn(), 200);
        assertStatus(mvc.perform(post("/api/v1/health/fitbit/callback")
                        .header("Authorization", "Bearer " + session.access())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(body))).andReturn(), 400);
    }
}
