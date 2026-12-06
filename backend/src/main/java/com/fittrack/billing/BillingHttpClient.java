package com.fittrack.billing;

import java.time.Instant;

/**
 * The HTTP boundary to Stripe, isolated so tests substitute a fake and no test ever talks to
 * the real Stripe API.
 */
public interface BillingHttpClient {

    record CheckoutSession(String id, String url) { }

    record SubscriptionInfo(String id, String customerId, String status, Instant currentPeriodEnd) { }

    CheckoutSession createCheckoutSession(String customerEmail, String clientReferenceId, String priceId,
                                          String successUrl, String cancelUrl);

    SubscriptionInfo getSubscription(String subscriptionId);
}
