package com.fittrack.billing;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

/** Stripe REST calls (server-to-server with the secret key; never exposed to the browser). */
@Service
public class RestBillingHttpClient implements BillingHttpClient {

    private final RestClient http = RestClient.create();
    private final String secretKey;

    public RestBillingHttpClient(@Value("${app.billing.stripe.secret-key:}") String secretKey) {
        this.secretKey = secretKey;
    }

    @Override
    public CheckoutSession createCheckoutSession(String customerEmail, String clientReferenceId, String priceId,
                                                 String successUrl, String cancelUrl) {
        LinkedMultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("mode", "subscription");
        form.add("line_items[0][price]", priceId);
        form.add("line_items[0][quantity]", "1");
        form.add("success_url", successUrl);
        form.add("cancel_url", cancelUrl);
        form.add("client_reference_id", clientReferenceId);
        if (customerEmail != null && !customerEmail.isBlank()) {
            form.add("customer_email", customerEmail);
        }
        Map body = post("/v1/checkout/sessions", form, true);
        if (body == null || !(body.get("url") instanceof String url) || url.isBlank()) {
            throw new IllegalArgumentException("Billing provider request failed");
        }
        Object id = body.get("id");
        return new CheckoutSession(id instanceof String s ? s : "", url);
    }

    @Override
    public SubscriptionInfo getSubscription(String subscriptionId) {
        Map body = get("/v1/subscriptions/" + subscriptionId);
        if (body == null) {
            throw new IllegalArgumentException("Billing provider request failed");
        }
        Object customer = body.get("customer");
        Object status = body.get("status");
        Object periodEnd = body.get("current_period_end");
        return new SubscriptionInfo(
                body.get("id") instanceof String s ? s : subscriptionId,
                customer instanceof String s ? s : null,
                status instanceof String s ? s : null,
                periodEnd instanceof Number n ? Instant.ofEpochSecond(n.longValue()) : null);
    }

    private Map post(String path, LinkedMultiValueMap<String, String> form, boolean idempotent) {
        try {
            RestClient.RequestBodySpec request = http.post()
                    .uri("https://api.stripe.com" + path)
                    .header("Authorization", "Bearer " + secretKey)
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED);
            if (idempotent) {
                // Safe retry semantics: a double-clicked Upgrade cannot create two sessions.
                request = request.header("Idempotency-Key", UUID.randomUUID().toString());
            }
            return request.body(form).retrieve().body(Map.class);
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Billing provider request failed");
        }
    }

    private Map get(String path) {
        try {
            return http.get()
                    .uri("https://api.stripe.com" + path)
                    .header("Authorization", "Bearer " + secretKey)
                    .retrieve().body(Map.class);
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Billing provider request failed");
        }
    }
}
