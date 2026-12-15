package com.fittrack.auth;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import static org.junit.jupiter.api.Assertions.*;

/** Browser feature check: the headers and origins the UI actually sends must be preflighted. */
class CorsConfigTest {
    private static final String ORIGINS =
            "http://localhost:5173,http://localhost:3000,http://127.0.0.1:5173,http://127.0.0.1:3000";

    private static CorsConfiguration config() {
        UrlBasedCorsConfigurationSource source =
                (UrlBasedCorsConfigurationSource) new SecurityConfig().corsConfigurationSource(ORIGINS, false);
        CorsConfiguration config = source.getCorsConfiguration(new MockHttpServletRequest());
        assertNotNull(config);
        return config;
    }

    @Test
    void idempotencyKeyIsAllowedForCoachAndOfflineSync() {
        CorsConfiguration config = config();
        assertTrue(config.getAllowedHeaders().contains("Idempotency-Key"));
        assertTrue(config.getAllowedHeaders().contains("Authorization"));
        assertTrue(config.getAllowedHeaders().contains("Content-Type"));
        assertTrue(config.getAllowedMethods().contains("OPTIONS"));
    }

    @Test
    void loopbackOriginsAreAllowedLocally() {
        CorsConfiguration config = config();
        assertTrue(config.getAllowedOrigins().contains("http://127.0.0.1:5173"));
        assertTrue(config.getAllowedOrigins().contains("http://localhost:5173"));
    }

    @Test
    void nativeShellOriginsAreAlwaysAllowed() {
        // Capacitor WebViews: Android https://localhost, iOS capacitor://localhost.
        // Without these the installed apps' preflights are refused (physical smoke test).
        CorsConfiguration config = config();
        assertTrue(config.getAllowedOrigins().contains("https://localhost"));
        assertTrue(config.getAllowedOrigins().contains("capacitor://localhost"));
        assertEquals("https://localhost", config.checkOrigin("https://localhost"));
        assertEquals("capacitor://localhost", config.checkOrigin("capacitor://localhost"));
        assertNull(config.checkOrigin("https://evil.example"));
    }

    @Test
    void productionAllowsNativeShellOriginsAlongsideHttpsOrigins() {
        UrlBasedCorsConfigurationSource source =
                (UrlBasedCorsConfigurationSource) new SecurityConfig()
                        .corsConfigurationSource("https://app.example.com", true);
        CorsConfiguration config = source.getCorsConfiguration(new MockHttpServletRequest());
        assertNotNull(config);
        assertTrue(config.getAllowedOrigins().contains("https://app.example.com"));
        assertTrue(config.getAllowedOrigins().contains("https://localhost"));
        assertTrue(config.getAllowedOrigins().contains("capacitor://localhost"));
        assertFalse(config.getAllowedOrigins().contains("http://localhost:5173"));
    }

    @Test
    void productionStillRefusesLoopbackOrigins() {
        assertThrows(IllegalStateException.class,
                () -> new SecurityConfig().corsConfigurationSource(ORIGINS, true));
    }
}
