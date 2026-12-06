package com.fittrack.billing;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Subscription billing, Stripe-backed and configuration-gated.
 *
 * <p>Enabled only when {@code STRIPE_SECRET_KEY} and {@code STRIPE_PRICE_ID} are set — the same
 * configure-to-activate pattern as AI providers and web push. Stripe remains the billing system
 * of record; the {@code app_users.plan} columns are a read model kept in step by signed webhooks
 * ({@code checkout.session.completed}, {@code customer.subscription.updated|deleted},
 * {@code invoice.payment_failed}). Webhook signatures are verified (HMAC-SHA256 over
 * {@code timestamp.payload}, 5-minute tolerance) before any payload is trusted.
 */
@Service
public class BillingService {

    private static final Logger log = LoggerFactory.getLogger(BillingService.class);
    private static final long SIGNATURE_TOLERANCE_SECONDS = 300;

    private final JdbcTemplate jdbc;
    private final BillingHttpClient http;
    private final ObjectMapper mapper = new ObjectMapper();
    private final String secretKey;
    private final String priceId;
    private final String webhookSecret;
    private final String frontendBaseUrl;

    public BillingService(JdbcTemplate jdbc, BillingHttpClient http,
                          @Value("${app.billing.stripe.secret-key:}") String secretKey,
                          @Value("${app.billing.stripe.price-id:}") String priceId,
                          @Value("${app.billing.stripe.webhook-secret:}") String webhookSecret,
                          @Value("${app.frontend-base-url:http://localhost:5173}") String frontendBaseUrl) {
        this.jdbc = jdbc;
        this.http = http;
        this.secretKey = secretKey;
        this.priceId = priceId;
        this.webhookSecret = webhookSecret;
        this.frontendBaseUrl = frontendBaseUrl.endsWith("/")
                ? frontendBaseUrl.substring(0, frontendBaseUrl.length() - 1) : frontendBaseUrl;
    }

    public boolean isEnabled() {
        return nonBlank(secretKey) && nonBlank(priceId);
    }

    public Map<String, Object> myPlan(UUID userId) {
        return jdbc.query("select plan, subscription_status, subscription_current_period_end "
                        + "from app_users where id=CAST(? AS uuid)",
                (rs, n) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("plan", rs.getString("plan"));
                    row.put("status", rs.getString("subscription_status"));
                    Instant end = rs.getTimestamp("subscription_current_period_end") == null ? null
                            : rs.getTimestamp("subscription_current_period_end").toInstant();
                    row.put("currentPeriodEnd", end == null ? null : end.toString());
                    return row;
                }, userId.toString())
                .stream().findFirst()
                .orElseGet(() -> Map.of("plan", "free", "status", "none", "currentPeriodEnd", null));
    }

    public String emailOf(UUID userId) {
        List<String> emails = jdbc.query("select email from app_users where id=CAST(? AS uuid)",
                (rs, n) -> rs.getString("email"), userId.toString());
        return emails.stream().findFirst().orElse(null);
    }

    public String createCheckoutUrl(UUID userId, String email) {
        if (!isEnabled()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Billing is not configured on this deployment");
        }
        try {
            return http.createCheckoutSession(email, userId.toString(), priceId,
                    frontendBaseUrl + "/profile?billing=success",
                    frontendBaseUrl + "/profile?billing=cancelled").url();
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Billing provider request failed");
        }
    }

    /** Verifies the Stripe signature, then applies the event to the mirrored plan columns. */
    public void handleWebhook(String payload, String signatureHeader) {
        if (!nonBlank(webhookSecret)) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Billing webhooks are not configured on this deployment");
        }
        verifySignature(payload, signatureHeader);
        JsonNode event;
        try {
            event = mapper.readTree(payload);
        } catch (Exception e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid webhook payload");
        }
        String type = event.path("type").asText("");
        JsonNode data = event.path("data").path("object");
        switch (type) {
            case "checkout.session.completed" -> onCheckoutCompleted(data);
            case "customer.subscription.updated" -> onSubscriptionEvent(data, false);
            case "customer.subscription.deleted" -> onSubscriptionEvent(data, true);
            case "invoice.payment_failed" -> onPaymentFailed(data);
            default -> log.debug("Ignoring Stripe event type {}", type);
        }
    }

    private void onCheckoutCompleted(JsonNode session) {
        String reference = session.path("client_reference_id").asText("");
        String subscriptionId = session.path("subscription").asText(null);
        if (reference.isBlank() || subscriptionId == null) {
            log.warn("checkout.session.completed without client_reference_id/subscription; ignoring");
            return;
        }
        BillingHttpClient.SubscriptionInfo subscription;
        try {
            subscription = http.getSubscription(subscriptionId);
        } catch (RuntimeException e) {
            // A 502 tells Stripe to retry; the mirror catches up on the redelivery.
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Billing provider request failed");
        }
        jdbc.update(
                "update app_users set plan='pro', subscription_status=?, stripe_customer_id=coalesce(?,stripe_customer_id), "
                        + "subscription_current_period_end=? where id=CAST(? AS uuid)",
                subscription.status(), subscription.customerId(),
                subscription.currentPeriodEnd() == null ? null
                        : java.sql.Timestamp.from(subscription.currentPeriodEnd()),
                reference);
    }

    private void onSubscriptionEvent(JsonNode subscription, boolean deleted) {
        String customerId = subscription.path("customer").asText(null);
        if (customerId == null) {
            return;
        }
        String status = deleted ? "canceled" : subscription.path("status").asText("active");
        Instant periodEnd = epochSeconds(subscription.path("current_period_end"));
        String plan = planFor(status, periodEnd);
        jdbc.update(
                "update app_users set plan=?, subscription_status=?, subscription_current_period_end=? "
                        + "where stripe_customer_id=?",
                plan, status, periodEnd == null ? null : java.sql.Timestamp.from(periodEnd), customerId);
    }

    private void onPaymentFailed(JsonNode invoice) {
        String customerId = invoice.path("customer").asText(null);
        if (customerId == null) {
            return;
        }
        jdbc.update("update app_users set subscription_status='past_due' where stripe_customer_id=?", customerId);
    }

    /** Pro while the subscription is live (or paid through the current period); free afterwards. */
    private static String planFor(String status, Instant periodEnd) {
        if ("active".equals(status) || "trialing".equals(status) || "past_due".equals(status)) {
            return "pro";
        }
        return periodEnd != null && periodEnd.isAfter(Instant.now()) ? "pro" : "free";
    }

    private void verifySignature(String payload, String header) {
        if (header == null || payload == null) {
            throw badSignature();
        }
        String timestamp = null;
        String signature = null;
        for (String part : header.split(",")) {
            if (part.startsWith("t=")) timestamp = part.substring(2);
            if (part.startsWith("v1=")) signature = part.substring(3);
        }
        if (timestamp == null || signature == null) {
            throw badSignature();
        }
        long told;
        try {
            told = Long.parseLong(timestamp);
        } catch (NumberFormatException e) {
            throw badSignature();
        }
        if (Math.abs(Instant.now().getEpochSecond() - told) > SIGNATURE_TOLERANCE_SECONDS) {
            throw badSignature();
        }
        String expected;
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(webhookSecret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            expected = HexFormat.of().formatHex(
                    mac.doFinal((timestamp + "." + payload).getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
        boolean ok = MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.UTF_8), signature.getBytes(StandardCharsets.UTF_8));
        if (!ok) {
            throw badSignature();
        }
    }

    private static ResponseStatusException badSignature() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid webhook signature");
    }

    private static Instant epochSeconds(JsonNode node) {
        return node != null && node.isNumber() ? Instant.ofEpochSecond(node.longValue()) : null;
    }

    private static boolean nonBlank(String value) {
        return value != null && !value.isBlank();
    }
}
