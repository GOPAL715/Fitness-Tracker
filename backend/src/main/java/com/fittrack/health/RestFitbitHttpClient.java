package com.fittrack.health;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.Base64;
import java.util.Map;

/** Fitbit OAuth token exchange/refresh and the activities + sleep reads used by sync. */
@Service
public class RestFitbitHttpClient implements FitbitHttpClient {

    private final RestClient http = RestClient.create();
    private final String clientId;
    private final String clientSecret;

    public RestFitbitHttpClient(@Value("${app.fitbit.client-id:}") String clientId,
                                @Value("${app.fitbit.client-secret:}") String clientSecret) {
        this.clientId = clientId;
        this.clientSecret = clientSecret;
    }

    @Override
    public TokenResponse exchange(String code, String redirectUri) {
        LinkedMultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "authorization_code");
        form.add("code", code);
        form.add("redirect_uri", redirectUri);
        return tokenRequest(form);
    }

    @Override
    public TokenResponse refresh(String refreshToken) {
        LinkedMultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "refresh_token");
        form.add("refresh_token", refreshToken);
        return tokenRequest(form);
    }

    private TokenResponse tokenRequest(LinkedMultiValueMap<String, String> form) {
        try {
            String basic = Base64.getEncoder().encodeToString(
                    (clientId + ":" + clientSecret).getBytes(StandardCharsets.UTF_8));
            Map body = http.post()
                    .uri("https://api.fitbit.com/oauth2/token")
                    .header("Authorization", "Basic " + basic)
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .body(form)
                    .retrieve()
                    .body(Map.class);
            if (body == null || !(body.get("access_token") instanceof String access) || access.isBlank()) {
                throw new IllegalArgumentException("Fitbit sign-in failed");
            }
            Object refresh = body.get("refresh_token");
            Object expires = body.get("expires_in");
            Object userId = body.get("user_id");
            return new TokenResponse(access,
                    refresh instanceof String s ? s : null,
                    expires instanceof Number n ? n.longValue() : 3600,
                    userId instanceof String s ? s : null);
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Fitbit sign-in failed");
        }
    }

    @Override
    public DayData fetchDay(String accessToken, LocalDate date) {
        Map activities = get(accessToken, "https://api.fitbit.com/1/user/-/activities/date/" + date + ".json");
        Integer steps = null;
        Integer calories = null;
        if (activities != null && activities.get("summary") instanceof Map<?, ?> summary) {
            steps = intOrNull(summary.get("steps"));
            calories = intOrNull(summary.get("caloriesOut"));
        }
        Double sleepHours = null;
        try {
            Map sleep = get(accessToken, "https://api.fitbit.com/1.2/user/-/sleep/date/" + date + ".json");
            if (sleep != null && sleep.get("summary") instanceof Map<?, ?> summary
                    && summary.get("totalMinutesAsleep") instanceof Number minutes) {
                sleepHours = Math.round(minutes.doubleValue() / 60.0 * 10) / 10.0;
            }
        } catch (RuntimeException ignored) {
            // Sleep is additive: a failed sleep read leaves the day's sleep untouched rather
            // than failing the whole sync that already has activity data.
        }
        return new DayData(steps, calories, sleepHours);
    }

    private Map get(String accessToken, String uri) {
        return http.get().uri(uri)
                .header("Authorization", "Bearer " + accessToken)
                .retrieve().body(Map.class);
    }

    private static Integer intOrNull(Object value) {
        return value instanceof Number n ? n.intValue() : null;
    }
}
