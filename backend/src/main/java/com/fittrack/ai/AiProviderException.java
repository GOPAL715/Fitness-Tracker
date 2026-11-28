package com.fittrack.ai;

/**
 * An AI provider failure carrying a stable, safe category.
 *
 * <p>{@code category()} is one of the closed set in {@link AiErrorCategory}. It is suitable for API
 * responses, logs and accounting rows; the free-form message is for server-side diagnostics only and
 * must never be returned to a client verbatim.
 */
public class AiProviderException extends RuntimeException {
    private final String category;

    public AiProviderException(String message, String category) {
        super(message);
        this.category = category;
    }

    public AiProviderException(AiErrorCategory category) {
        super(category.userMessage());
        this.category = category.code();
    }

    public AiProviderException(AiErrorCategory category, String diagnostic) {
        super(diagnostic);
        this.category = category.code();
    }

    public String category() {
        return category;
    }
}
