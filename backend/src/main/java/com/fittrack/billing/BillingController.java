package com.fittrack.billing;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;
import java.util.UUID;

/**
 * Billing endpoints: plan read, checkout creation, and the Stripe webhook (the one permitAll
 * billing route — it authenticates by signature, not by session).
 */
@RestController
@RequestMapping("/api/v1/billing")
public class BillingController {

    private final BillingService billing;

    public BillingController(BillingService billing) {
        this.billing = billing;
    }

    @GetMapping("/config")
    public Map<String, Object> config() {
        return Map.of("enabled", billing.isEnabled());
    }

    @GetMapping("/me")
    public Map<String, Object> me(@AuthenticationPrincipal String principal) {
        return billing.myPlan(requireUser(principal));
    }

    @PostMapping("/checkout")
    public Map<String, Object> checkout(@AuthenticationPrincipal String principal) {
        UUID userId = requireUser(principal);
        // The buyer's email helps Stripe pre-fill the hosted checkout; the user id is the
        // authority the webhook trusts (it arrives only via the signed event).
        String email = billing.emailOf(userId);
        return Map.of("url", billing.createCheckoutUrl(userId, email));
    }

    @PostMapping("/webhook")
    public Map<String, Object> webhook(@RequestBody String payload,
                                       @RequestHeader(value = "Stripe-Signature", required = false) String signature) {
        billing.handleWebhook(payload, signature);
        return Map.of("received", true);
    }

    static UUID requireUser(String principal) {
        try {
            return UUID.fromString(principal);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
    }
}
