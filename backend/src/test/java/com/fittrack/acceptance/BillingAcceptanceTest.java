package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.fittrack.billing.BillingHttpClient;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Billing against a fake Stripe boundary: checkout creation, signed-webhook plan mirroring,
 * signature rejection, and downgrade on subscription deletion.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.rate-limit.auth-requests=100000",
        "app.rate-limit.api-requests=100000",
        "app.rate-limit.ai-requests=100000",
        "app.billing.stripe.secret-key=sk_test_x",
        "app.billing.stripe.price-id=price_test_x",
        "app.billing.stripe.webhook-secret=test-webhook-secret"
})
class BillingAcceptanceTest extends AbstractAcceptanceTest {

    @MockBean
    private BillingHttpClient stripe;

    private String sign(String payload) throws Exception {
        long timestamp = Instant.now().getEpochSecond();
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec("test-webhook-secret".getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String signature = HexFormat.of().formatHex(
                mac.doFinal((timestamp + "." + payload).getBytes(StandardCharsets.UTF_8)));
        return "t=" + timestamp + ",v1=" + signature;
    }

    private MvcResult webhook(String payload, String signature) throws Exception {
        return mvc.perform(post("/api/v1/billing/webhook")
                .contentType(MediaType.APPLICATION_JSON)
                .header("Stripe-Signature", signature)
                .content(payload)).andReturn();
    }

    private String planOf(Session session) throws Exception {
        return json(getAs(session, "/api/v1/billing/me")).path("plan").asText();
    }

    @Test
    @DisplayName("billing: checkout URL is created and a signed checkout.session.completed mirrors Pro")
    void checkoutAndWebhookLifecycle() throws Exception {
        Session session = register("billing-");

        Mockito.when(stripe.createCheckoutSession(anyString(), anyString(), anyString(), anyString(), anyString()))
                .thenReturn(new BillingHttpClient.CheckoutSession("cs_1", "https://checkout.stripe.test/x"));
        MvcResult checkout = call(session, post("/api/v1/billing/checkout")
                .contentType(MediaType.APPLICATION_JSON).content("{}"));
        assertStatus(checkout, 200);
        assertThat(json(checkout).path("url").asText()).isEqualTo("https://checkout.stripe.test/x");
        assertThat(planOf(session)).isEqualTo("free");

        long periodEnd = Instant.now().plusSeconds(30L * 24 * 3600).getEpochSecond();
        Mockito.when(stripe.getSubscription("sub_1"))
                .thenReturn(new BillingHttpClient.SubscriptionInfo(
                        "sub_1", "cus_1", "active", Instant.ofEpochSecond(periodEnd)));
        String payload = "{\"id\":\"evt_1\",\"type\":\"checkout.session.completed\",\"data\":{\"object\":{"
                + "\"id\":\"cs_1\",\"client_reference_id\":\"" + session.id() + "\","
                + "\"customer\":\"cus_1\",\"subscription\":\"sub_1\"}}}";
        assertStatus(webhook(payload, sign(payload)), 200);

        MvcResult me = getAs(session, "/api/v1/billing/me");
        assertStatus(me, 200);
        assertThat(json(me).path("plan").asText()).isEqualTo("pro");
        assertThat(json(me).path("status").asText()).isEqualTo("active");
    }

    @Test
    @DisplayName("billing: a bad webhook signature is rejected and changes nothing")
    void badSignatureIsRejected() throws Exception {
        Session session = register("billing-bad-");
        String payload = "{\"id\":\"evt_2\",\"type\":\"checkout.session.completed\",\"data\":{\"object\":{"
                + "\"client_reference_id\":\"" + session.id() + "\",\"customer\":\"cus_9\",\"subscription\":\"sub_9\"}}}";
        assertStatus(webhook(payload, "t=" + Instant.now().getEpochSecond() + ",v1=deadbeef"), 400);
        assertThat(planOf(session)).isEqualTo("free");
    }

    @Test
    @DisplayName("billing: subscription deletion downgrades the mirrored plan to free")
    void deletionDowngrades() throws Exception {
        Session session = register("billing-del-");
        jdbc.update("update app_users set plan='pro', subscription_status='active', stripe_customer_id=? "
                + "where id=CAST(? AS uuid)", "cus_del", session.id());
        assertThat(planOf(session)).isEqualTo("pro");

        String payload = "{\"id\":\"evt_3\",\"type\":\"customer.subscription.deleted\",\"data\":{\"object\":{"
                + "\"id\":\"sub_del\",\"customer\":\"cus_del\",\"status\":\"canceled\","
                + "\"current_period_end\":" + (Instant.now().getEpochSecond() - 3600) + "}}}";
        assertStatus(webhook(payload, sign(payload)), 200);
        assertThat(planOf(session)).isEqualTo("free");
        assertThat(UUID.fromString(session.id())).isNotNull();
    }
}
