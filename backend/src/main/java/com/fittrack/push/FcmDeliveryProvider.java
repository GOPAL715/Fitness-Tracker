package com.fittrack.push;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fittrack.reminder.FailureCategory;
import com.fittrack.reminder.NotificationDeliveryProvider;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Native store-shell delivery over Firebase Cloud Messaging (FCM HTTP v1), the
 * channel the Capacitor shells receive pushes on. Implements the same
 * {@link NotificationDeliveryProvider} contract as web push; the composite provider
 * fans out to both channels.
 *
 * <p>Auth is the service-account OAuth2 JWT-bearer flow (no google-auth dependency):
 * sign a JWT with the service-account RSA key, exchange it at the token endpoint,
 * cache the access token until shortly before expiry. Everything is env-gated by
 * {@link PushProperties.NativePush#isComplete()}: unconfigured means this provider
 * answers PERMANENT/UNKNOWN exactly like disabled web push, so a deployment that
 * sets nothing behaves as before.
 *
 * <p>Payloads stay minimal for the same reason as web push: a notification lands on
 * a lock screen. Title/message are the user's own reminder text; no health values.
 * Registered as a concrete-typed bean by {@link PushConfig} (not component-scanned as an
 * interface candidate); the composite provider is the single
 * {@link NotificationDeliveryProvider} Spring injects in production.
 */
public class FcmDeliveryProvider implements NotificationDeliveryProvider {

    private static final Logger log = LoggerFactory.getLogger(FcmDeliveryProvider.class);
    private static final String TOKEN_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

    private final JdbcTemplate jdbc;
    private final PushProperties properties;
    private final ObjectMapper mapper;
    private final FcmTransport transport;
    private final ThreadLocal<FailureCategory> lastCategory = new ThreadLocal<>();

    private volatile String cachedAccessToken;
    private volatile Instant cachedTokenExpiry = Instant.EPOCH;

    public FcmDeliveryProvider(JdbcTemplate jdbc, PushProperties properties,
                               ObjectMapper mapper, FcmTransport transport) {
        this.jdbc = jdbc;
        this.properties = properties;
        this.mapper = mapper;
        this.transport = transport;
    }

    public boolean usable() {
        return properties.getNativePush().isComplete();
    }

    @Override
    public String channel() { return "fcm"; }

    @Override
    public FailureCategory lastFailureCategory() {
        FailureCategory c = lastCategory.get();
        return c == null ? FailureCategory.UNKNOWN : c;
    }

    private void note(FailureCategory c) { lastCategory.set(c); }

    @Override
    public Outcome deliver(DeliveryRequest request) {
        if (!usable()) {
            note(FailureCategory.UNKNOWN);
            return Outcome.PERMANENT_FAILURE;
        }
        List<String> tokens = jdbc.queryForList(
                "select token from native_push_devices where user_id=CAST(? AS uuid)",
                String.class, request.userId().toString());
        if (tokens.isEmpty()) {
            note(FailureCategory.NO_SUBSCRIPTION);
            return Outcome.PERMANENT_FAILURE;
        }
        String accessToken;
        try {
            accessToken = accessToken(false);
        } catch (Exception e) {
            log.warn("fcm_auth_failed reminder_id={} error_type={}", request.reminderId(), e.getClass().getSimpleName());
            note(FailureCategory.UNKNOWN);
            return Outcome.TEMPORARY_FAILURE;
        }
        boolean delivered = false;
        boolean temporary = false;
        for (String token : tokens) {
            FcmTransport.Response response = send(accessToken, token, request);
            if (response.status() == 401) {
                try {
                    accessToken = accessToken(true);
                    response = send(accessToken, token, request);
                } catch (Exception e) {
                    temporary = true;
                    continue;
                }
            }
            if (response.status() >= 200 && response.status() < 300) {
                delivered = true;
            } else if (isUnregistered(response)) {
                jdbc.update("delete from native_push_devices where token=?", token);
            } else {
                temporary = true;
            }
        }
        if (delivered) {
            note(FailureCategory.UNKNOWN);
            return Outcome.DELIVERED;
        }
        if (temporary) {
            note(FailureCategory.UNKNOWN);
            return Outcome.TEMPORARY_FAILURE;
        }
        // Every device token proved UNREGISTERED: they were deleted above.
        note(FailureCategory.NO_SUBSCRIPTION);
        return Outcome.PERMANENT_FAILURE;
    }

    private boolean isUnregistered(FcmTransport.Response response) {
        return response.body() != null && (response.body().contains("UNREGISTERED")
                || response.body().contains("registration-token-not-registered"));
    }

    private FcmTransport.Response send(String accessToken, String deviceToken, DeliveryRequest request) {
        Map<String, Object> aps = Map.of("payload", Map.of("aps", Map.of("sound", "default")));
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("token", deviceToken);
        message.put("notification", Map.of("title", request.title(), "body", request.message()));
        message.put("data", Map.of("reminder_id", request.reminderId().toString()));
        message.put("android", Map.of("priority", "HIGH"));
        message.put("apns", aps);
        String url = "https://fcm.googleapis.com/v1/projects/"
                + properties.getNativePush().getProjectId() + "/messages:send";
        try {
            String body = mapper.writeValueAsString(Map.of("message", message));
            return transport.post(url, Map.of(
                    "Authorization", "Bearer " + accessToken,
                    "Content-Type", "application/json"), body);
        } catch (Exception e) {
            return new FcmTransport.Response(-1, "");
        }
    }

    /** OAuth2 access token for FCM, cached until a minute before expiry. */
    synchronized String accessToken(boolean forceRefresh) throws Exception {
        Instant now = Instant.now();
        if (!forceRefresh && cachedAccessToken != null && cachedTokenExpiry.isAfter(now.plusSeconds(60))) {
            return cachedAccessToken;
        }
        Map<String, Object> serviceAccount = mapper.readValue(
                properties.getNativePush().getServiceAccountJson(), Map.class);
        String email = String.valueOf(serviceAccount.get("client_email"));
        String tokenUri = serviceAccount.get("token_uri") == null
                ? "https://oauth2.googleapis.com/token" : String.valueOf(serviceAccount.get("token_uri"));
        String keyPem = String.valueOf(serviceAccount.get("private_key"))
                .replace("-----BEGIN PRIVATE KEY-----", "").replace("-----END PRIVATE KEY-----", "")
                .replaceAll("\\s", "");
        PrivateKey signingKey = KeyFactory.getInstance("RSA")
                .generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(keyPem)));
        String header = base64Url("{\"alg\":\"RS256\",\"typ\":\"JWT\"}");
        long iat = now.getEpochSecond();
        String claim = base64Url(mapper.writeValueAsString(Map.of(
                "iss", email, "scope", TOKEN_SCOPE, "aud", tokenUri, "iat", iat, "exp", iat + 3600)));
        String unsigned = header + "." + claim;
        Signature signer = Signature.getInstance("SHA256withRSA");
        signer.initSign(signingKey);
        signer.update(unsigned.getBytes(StandardCharsets.UTF_8));
        String jwt = unsigned + "." + Base64.getUrlEncoder().withoutPadding().encodeToString(signer.sign());
        String form = "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=" + jwt;
        FcmTransport.Response response = transport.post(tokenUri,
                Map.of("Content-Type", "application/x-www-form-urlencoded"), form);
        if (response.status() < 200 || response.status() >= 300) {
            throw new IllegalStateException("FCM token exchange failed: HTTP " + response.status());
        }
        Map<String, Object> grant = mapper.readValue(response.body(), Map.class);
        String tokenValue = String.valueOf(grant.get("access_token"));
        long expiresIn = grant.get("expires_in") instanceof Number n ? n.longValue() : 3600;
        cachedAccessToken = tokenValue;
        cachedTokenExpiry = now.plusSeconds(expiresIn);
        return tokenValue;
    }

    private static String base64Url(String json) {
        return Base64.getUrlEncoder().withoutPadding()
                .encodeToString(json.getBytes(StandardCharsets.UTF_8));
    }
}
