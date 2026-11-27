package com.fittrack.api;

import com.fittrack.ai.AiErrorCategory;
import com.fittrack.ai.AiProviderException;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * The API error envelope must contain only a closed-set code and a safe message. Provider text (and
 * any credential that might appear in it) never reaches the client.
 */
class AiSafeErrorMappingTest {
    private static final String FAKE_KEY = "FAKE-KEY-DO-NOT-USE-1234";

    @Test
    void configurationFailuresAreExplicitlyLabelled() {
        Map<String, Object> body = bodyOf(AiErrorCategory.CONFIGURATION);

        assertEquals(502, body.get("status"));
        assertEquals("ai_configuration_error", body.get("code"));
        assertTrue(String.valueOf(body.get("message")).contains("configuration"));
        assertSafe(body);
    }

    @Test
    void transientFailuresAreLabelledAsProviderUnavailable() {
        assertEquals("ai_provider_unavailable",
                bodyOf(AiErrorCategory.UNAVAILABLE).get("code"));
        assertEquals("ai_provider_unavailable",
                bodyOf(AiErrorCategory.RATE_LIMITED).get("code"));
        assertTrue(String.valueOf(bodyOf(AiErrorCategory.RATE_LIMITED).get("message"))
                .contains("try again"));
    }

    @Test
    void requestAndNoFoodFailuresAreDistinct() {
        assertEquals("ai_invalid_request", bodyOf(AiErrorCategory.PROVIDER_REQUEST).get("code"));
        assertEquals("no_food_detected", bodyOf(AiErrorCategory.NO_FOOD).get("code"));
    }

    @Test
    void rawProviderTextAndKeysNeverAppearInTheEnvelope() {
        AiProviderException exception = new AiProviderException(
                AiErrorCategory.PROVIDER_REQUEST,
                "upstream said " + FAKE_KEY + " SENSITIVE_DETAIL");
        Map<String, Object> body = bodyOf(exception);

        assertSafe(body);
    }

    private static Map<String, Object> bodyOf(AiErrorCategory category) {
        return bodyOf(new AiProviderException(category));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> bodyOf(AiProviderException exception) {
        ResponseEntity<?> response = new GlobalExceptionHandler().provider(exception);
        assertNotNull(response.getBody());
        return (Map<String, Object>) response.getBody();
    }

    private static void assertSafe(Map<String, Object> body) {
        String serialized = body.toString();
        assertFalse(serialized.contains(FAKE_KEY));
        assertFalse(serialized.contains("SENSITIVE_DETAIL"));
        for (Object value : body.values()) {
            assertFalse(String.valueOf(value).contains("upstream"));
        }
    }
}
