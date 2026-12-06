package com.fittrack.health;

import com.fittrack.auth.AuthActionTokenService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Fitbit connection lifecycle: OAuth connect, encrypted token storage, and a 7-day activity +
 * sleep sync into {@code daily_metrics}.
 *
 * <p>Enabled only when {@code FITBIT_CLIENT_ID}/{@code FITBIT_CLIENT_SECRET} are set (an OAuth
 * application registered with Fitbit). The anti-CSRF {@code state} is one of our single-use action
 * tokens scoped to the connecting user, so a callback can only ever attach to the account that
 * started it. Sync reads are bounded to the last 7 days including today.
 */
@Service
public class FitbitService {

    private static final String PROVIDER = "fitbit";
    private static final String STATE_PURPOSE = "fitbit_oauth_state";

    private final JdbcTemplate jdbc;
    private final FitbitHttpClient http;
    private final TokenCipher cipher;
    private final AuthActionTokenService tokens;
    private final String clientId;
    private final String clientSecret;

    public FitbitService(JdbcTemplate jdbc, FitbitHttpClient http, TokenCipher cipher,
                         AuthActionTokenService tokens,
                         @Value("${app.fitbit.client-id:}") String clientId,
                         @Value("${app.fitbit.client-secret:}") String clientSecret) {
        this.jdbc = jdbc;
        this.http = http;
        this.cipher = cipher;
        this.tokens = tokens;
        this.clientId = clientId;
        this.clientSecret = clientSecret;
    }

    public boolean isEnabled() {
        return clientId != null && !clientId.isBlank() && clientSecret != null && !clientSecret.isBlank();
    }

    public String authorizeUrl(UUID userId, String redirectUri) {
        requireEnabled();
        if (redirectUri == null || redirectUri.isBlank()) {
            throw new IllegalArgumentException("redirectUri is required");
        }
        String state = tokens.create(userId, STATE_PURPOSE, Duration.ofMinutes(10));
        return "https://www.fitbit.com/oauth2/authorize?response_type=code"
                + "&client_id=" + clientId
                + "&redirect_uri=" + java.net.URLEncoder.encode(redirectUri, java.nio.charset.StandardCharsets.UTF_8)
                + "&scope=" + java.net.URLEncoder.encode("activity sleep", java.nio.charset.StandardCharsets.UTF_8)
                + "&state=" + state;
    }

    /** Completes the OAuth handshake, stores encrypted tokens, and registers the device row. */
    public UUID callback(String code, String state, String redirectUri) {
        requireEnabled();
        UUID userId = tokens.consume(state, STATE_PURPOSE);
        FitbitHttpClient.TokenResponse token;
        try {
            token = http.exchange(code, redirectUri);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Fitbit connection failed");
        }
        Instant expiresAt = Instant.now().plusSeconds(Math.max(token.expiresInSeconds(), 60));
        jdbc.update(
                "insert into provider_oauth_tokens(user_id,provider,external_user_id,access_token,refresh_token,expires_at,updated_at) "
                        + "values (CAST(? AS uuid),?,?,?,?,?,now()) "
                        + "on conflict (user_id,provider) do update set external_user_id=excluded.external_user_id,"
                        + "access_token=excluded.access_token,refresh_token=excluded.refresh_token,"
                        + "expires_at=excluded.expires_at,updated_at=now()",
                userId.toString(), PROVIDER, token.userId(), cipher.encrypt(token.accessToken()),
                cipher.encrypt(token.refreshToken()), java.sql.Timestamp.from(expiresAt));
        String externalId = token.userId() == null ? "fitbit-" + userId : token.userId();
        List<UUID> ids = jdbc.query(
                "insert into health_devices(id,user_id,device_name,device_type,status,provider,external_device_id,sync_status) "
                        + "values (CAST(? AS uuid),CAST(? AS uuid),'Fitbit','wearable','Connected','fitbit',?,'idle') "
                        + "on conflict (user_id,provider,external_device_id) where external_device_id is not null "
                        + "do update set device_name=excluded.device_name returning id",
                (rs, n) -> rs.getObject("id", UUID.class),
                UUID.randomUUID().toString(), userId.toString(), externalId);
        return ids.isEmpty() ? userId : ids.get(0);
    }

    /** Pulls the last 7 days of activity and sleep into daily_metrics. Returns days written. */
    public int sync(UUID userId) {
        requireEnabled();
        List<TokenRow> rows = jdbc.query(
                "select access_token, refresh_token, expires_at from provider_oauth_tokens where user_id=CAST(? AS uuid) and provider=?",
                (rs, n) -> new TokenRow(rs.getString("access_token"), rs.getString("refresh_token"),
                        rs.getTimestamp("expires_at") == null ? null : rs.getTimestamp("expires_at").toInstant()),
                userId.toString(), PROVIDER);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Fitbit is not connected");
        }
        TokenRow stored = rows.get(0);
        String access = cipher.decrypt(stored.accessToken());
        if (stored.expiresAt() == null || stored.expiresAt().isBefore(Instant.now().plusSeconds(60))) {
            FitbitHttpClient.TokenResponse refreshed;
            try {
                refreshed = http.refresh(cipher.decrypt(stored.refreshToken()));
            } catch (RuntimeException e) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Fitbit sync failed");
            }
            access = refreshed.accessToken();
            String newRefresh = refreshed.refreshToken() != null ? refreshed.refreshToken()
                    : cipher.decrypt(stored.refreshToken());
            jdbc.update(
                    "update provider_oauth_tokens set access_token=?, refresh_token=?, expires_at=?, updated_at=now() "
                            + "where user_id=CAST(? AS uuid) and provider=?",
                    cipher.encrypt(access), cipher.encrypt(newRefresh),
                    java.sql.Timestamp.from(Instant.now().plusSeconds(Math.max(refreshed.expiresInSeconds(), 60))),
                    userId.toString(), PROVIDER);
        }

        // Provider rows key on (user, source, provider_record_id) — the partial unique index from
        // V5 — and carry source='fitbit', which the canonical view already ranks. Rows are NOT
        // written into the manual (provider_record_id IS NULL) bucket, so a hand-entered day and
        // a Fitbit day coexist and the view resolves per-field by priority.
        String deviceId = jdbc.query(
                "select id from health_devices where user_id=CAST(? AS uuid) and provider='fitbit' order by id limit 1",
                (rs, n) -> rs.getString("id"), userId.toString())
                .stream().findFirst().orElse(null);
        int days = 0;
        LocalDate today = LocalDate.now();
        try {
            for (int back = 6; back >= 0; back--) {
                LocalDate date = today.minusDays(back);
                FitbitHttpClient.DayData day = http.fetchDay(access, date);
                jdbc.update(
                        "insert into daily_metrics(id,user_id,metric_date,steps,sleep_hours,calories_burned,"
                                + "source,provider_record_id,device_id) "
                                + "values (gen_random_uuid(),CAST(? AS uuid),?,?,?,?,'fitbit',?,CAST(? AS uuid)) "
                                + "on conflict (user_id,source,provider_record_id) where provider_record_id is not null "
                                + "do update set "
                                + "steps=coalesce(excluded.steps,daily_metrics.steps),"
                                + "sleep_hours=coalesce(excluded.sleep_hours,daily_metrics.sleep_hours),"
                                + "calories_burned=coalesce(excluded.calories_burned,daily_metrics.calories_burned),"
                                + "device_id=excluded.device_id",
                        userId.toString(), java.sql.Date.valueOf(date), day.steps(),
                        day.sleepHours() == null ? null : BigDecimal.valueOf(day.sleepHours()), day.caloriesOut(),
                        "fitbit:" + date, deviceId);
                days++;
            }
        } catch (RuntimeException e) {
            org.slf4j.LoggerFactory.getLogger(FitbitService.class)
                    .warn("Fitbit sync failed for user {}: {}", userId, e.toString());
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Fitbit sync failed");
        }
        jdbc.update(
                "update health_devices set sync_status='synced', last_sync=now(), last_error=null "
                        + "where user_id=CAST(? AS uuid) and provider=?",
                userId.toString(), PROVIDER);
        return days;
    }

    public void disconnect(UUID userId) {
        jdbc.update("delete from provider_oauth_tokens where user_id=CAST(? AS uuid) and provider=?",
                userId.toString(), PROVIDER);
        jdbc.update("delete from health_devices where user_id=CAST(? AS uuid) and provider=?",
                userId.toString(), PROVIDER);
    }

    private void requireEnabled() {
        if (!isEnabled()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Fitbit sync is not configured on this deployment");
        }
    }

    private record TokenRow(String accessToken, String refreshToken, Instant expiresAt) { }
}
