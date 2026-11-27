package com.fittrack.ai;

/**
 * Stable, user-safe outcomes for AI provider failures.
 *
 * <p>The {@code code} is the only provider-derived detail that is allowed to cross the API boundary.
 * It is a closed set: no provider message, response body, request payload or credential is ever
 * included. The {@code userMessage} is deliberately generic but actionable, so the browser never has
 * to render raw provider text (which may contain sensitive data).
 */
public enum AiErrorCategory {
    NOT_CONFIGURED("not_configured", "AI scanning is not configured on this server."),
    CONFIGURATION("configuration",
            "The AI provider credentials or the configured model are invalid. Check the server AI configuration."),
    PROVIDER_REQUEST("provider_request", "The AI could not process that image. Try a different photo."),
    RATE_LIMITED("provider_rate_limited", "The AI provider is busy. Please try again shortly."),
    UNAVAILABLE("provider", "The AI provider is temporarily unavailable. Please try again shortly."),
    MALFORMED("malformed", "The AI provider returned an unusable response. Please try again."),
    NO_FOOD("no_food_detected", "No food was detected in that photo. Try a clearer shot.");

    private final String code;
    private final String userMessage;

    AiErrorCategory(String code, String userMessage) {
        this.code = code;
        this.userMessage = userMessage;
    }

    /** The safe machine-readable code. */
    public String code() {
        return code;
    }

    /** The safe message that may be shown to a user. */
    public String userMessage() {
        return userMessage;
    }
}
