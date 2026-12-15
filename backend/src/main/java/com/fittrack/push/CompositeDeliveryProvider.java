package com.fittrack.push;

import com.fittrack.reminder.FailureCategory;
import com.fittrack.reminder.NotificationDeliveryProvider;

/**
 * Fans one reminder delivery out to every configured channel: web push (browser
 * subscriptions) and FCM (native store shells). The occurrence counts as delivered
 * when any channel accepts it — the same "any device is enough" rule web push
 * already applies across subscriptions. A channel that is unconfigured or has no
 * devices contributes its PERMANENT/NO_SUBSCRIPTION answer without masking a
 * sibling channel's success; a temporary failure anywhere (and no success) stays
 * temporary so the scheduler's bounded retry still applies.
 */
// Not a @Component: PushConfig registers this as the single NotificationDeliveryProvider
// interface bean (see PushConfig#compositeDeliveryProvider for why).
public class CompositeDeliveryProvider implements NotificationDeliveryProvider {

    private final WebPushDeliveryProvider web;
    private final FcmDeliveryProvider fcm;
    private final ThreadLocal<FailureCategory> lastCategory = new ThreadLocal<>();

    public CompositeDeliveryProvider(WebPushDeliveryProvider web, FcmDeliveryProvider fcm) {
        this.web = web;
        this.fcm = fcm;
    }

    @Override
    public FailureCategory lastFailureCategory() {
        FailureCategory c = lastCategory.get();
        return c == null ? FailureCategory.UNKNOWN : c;
    }

    @Override
    public String channel() { return "multi-push"; }

    @Override
    public Outcome deliver(DeliveryRequest request) {
        Outcome webOutcome = safe(web, request);
        Outcome fcmOutcome = safe(fcm, request);
        if (webOutcome == Outcome.DELIVERED || fcmOutcome == Outcome.DELIVERED) {
            lastCategory.set(FailureCategory.UNKNOWN);
            return Outcome.DELIVERED;
        }
        if (webOutcome == Outcome.TEMPORARY_FAILURE || fcmOutcome == Outcome.TEMPORARY_FAILURE) {
            lastCategory.set(webOutcome == Outcome.TEMPORARY_FAILURE
                    ? web.lastFailureCategory() : fcm.lastFailureCategory());
            return Outcome.TEMPORARY_FAILURE;
        }
        FailureCategory category = web.lastFailureCategory();
        lastCategory.set(category == FailureCategory.UNKNOWN ? fcm.lastFailureCategory() : category);
        return Outcome.PERMANENT_FAILURE;
    }

    private Outcome safe(NotificationDeliveryProvider provider, DeliveryRequest request) {
        try {
            Outcome outcome = provider.deliver(request);
            return outcome == null ? Outcome.TEMPORARY_FAILURE : outcome;
        } catch (RuntimeException e) {
            return Outcome.TEMPORARY_FAILURE;
        }
    }
}
