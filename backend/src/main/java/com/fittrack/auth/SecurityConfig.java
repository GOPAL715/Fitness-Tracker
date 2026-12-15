package com.fittrack.auth;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.List;

@Configuration
public class SecurityConfig {
    @Bean PasswordEncoder passwordEncoder() { return new BCryptPasswordEncoder(); }

    @Bean("fittrackCorsSource") org.springframework.web.cors.CorsConfigurationSource corsConfigurationSource(
            @org.springframework.beans.factory.annotation.Value("${app.cors.allowed-origins:http://localhost:5173,http://localhost:3000,http://127.0.0.1:5173,http://127.0.0.1:3000}") String configured,
            @org.springframework.beans.factory.annotation.Value("${app.production:false}") boolean production) {
        var c = new org.springframework.web.cors.CorsConfiguration();
        // Origins are explicit, never a wildcard: credentialed requests forbid "*".
        // Production origins are validated again at startup by ProductionConfigValidator;
        // this fail-fast keeps a misconfigured production context from booting here too.
        List<String> origins = java.util.Arrays.stream(configured.split(","))
                .map(String::trim).filter(s -> !s.isEmpty()).toList();
        if (origins.isEmpty()) throw new IllegalStateException("app.cors.allowed-origins must list at least one origin");
        if (production) {
            for (String origin : origins) {
                String lowered = origin.toLowerCase(java.util.Locale.ROOT);
                if (lowered.contains("*") || lowered.contains("localhost")
                        || lowered.contains("127.0.0.1") || !lowered.startsWith("https://")) {
                    throw new IllegalStateException(
                            "CORS_ALLOWED_ORIGINS must list explicit non-localhost https production origins (no wildcards).");
                }
            }
        }
        // Native shell (Capacitor) WebView origins are code-fixed per-app origins, appended
        // AFTER the validation above: Android serves the bundled web app from
        // https://localhost, iOS from capacitor://localhost. Without these the installed
        // apps cannot call the API at all (preflight 403 on every request — found by the
        // first physical-device smoke test). Operator-configured origins remain fully
        // validated; these two can never be widened by configuration.
        var effectiveOrigins = new java.util.ArrayList<>(origins);
        effectiveOrigins.add("https://localhost");
        effectiveOrigins.add("capacitor://localhost");
        c.setAllowedOrigins(effectiveOrigins);
        c.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        // Idempotency-Key is sent by the Coach and offline workout-sync clients. Without it the
        // preflight is refused and those features fail in the browser before the request is made.
        c.setAllowedHeaders(List.of("Authorization", "Content-Type", "Idempotency-Key", "X-Request-Id"));
        c.setAllowCredentials(true);
        if (production) c.setMaxAge(3600L);
        var source = new org.springframework.web.cors.UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", c);
        return source;
    }

    /**
     * Correlation runs first, ahead of the security chain.
     *
     * <p>Order matters: without it the correlation id is not yet in the MDC when
     * authentication fails, so an authentication error could not be matched to its logs.
     * The security chain itself sits at order -100, hence HIGHEST_PRECEDENCE keeps this in front.
     */
    @Bean
    org.springframework.boot.web.servlet.FilterRegistrationBean<com.fittrack.api.RequestCorrelationFilter>
            correlationFilterRegistration() {
        var registration = new org.springframework.boot.web.servlet.FilterRegistrationBean<
                com.fittrack.api.RequestCorrelationFilter>();
        registration.setFilter(new com.fittrack.api.RequestCorrelationFilter());
        registration.addUrlPatterns("/*");
        registration.setOrder(org.springframework.core.Ordered.HIGHEST_PRECEDENCE);
        return registration;
    }

    @Bean
    SecurityFilterChain chain(HttpSecurity http, JwtService jwt, UserRepository users, com.fittrack.security.SecurityHeadersRateLimitFilter headers,
            @org.springframework.beans.factory.annotation.Qualifier("fittrackCorsSource") CorsConfigurationSource corsSource) throws Exception {
        // sendError would produce an empty body under this configuration, so authentication
        // failures are written directly in the same stable JSON contract as every other error,
        // including the correlation id so a report can be matched to its log lines.
        AuthenticationEntryPoint authenticationEntryPoint = (request, response, exception) ->
                writeError(response, HttpServletResponse.SC_UNAUTHORIZED, "Unauthorized",
                        "authentication_required", "Authentication required");
        AccessDeniedHandler accessDeniedHandler = (request, response, exception) ->
                writeError(response, HttpServletResponse.SC_FORBIDDEN, "Forbidden",
                        "forbidden", "Access denied");
        return http
                .cors(c -> c.configurationSource(corsSource))
                .csrf(c -> c.disable())
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .exceptionHandling(e -> e.authenticationEntryPoint(authenticationEntryPoint)
                        .accessDeniedHandler(accessDeniedHandler))
                .authorizeHttpRequests(a -> a
                        .requestMatchers("/api/v1/auth/**", "/api/auth/**", "/actuator/health",
                                "/actuator/health/**", "/api/v1/health", "/api/v1/billing/webhook",
                                "/api/v1/calendar/feed/**").permitAll()
                        .anyRequest().authenticated())
                // Order is load-bearing: JWT first so the limiter can key by user identity,
                // then the Phase 16 headers/rate-limit filter, which needs that identity.
                .addFilterBefore(new JwtAuthenticationFilter(jwt, users), UsernamePasswordAuthenticationFilter.class)
                .addFilterAfter(headers, JwtAuthenticationFilter.class)
                .build();
    }

    /**
     * Writes one error in the API's stable JSON contract.
     *
     * <p>Duplicate of the shape produced by GlobalExceptionHandler, because a response sent
     * through the security layer never reaches that advice. The correlation id is attached so
     * an authentication failure can be matched to its log lines.
     */
    private static void writeError(HttpServletResponse response, int status, String error,
            String code, String message) throws java.io.IOException {
        String correlation = org.slf4j.MDC.get("request_id");
        String requestId = correlation == null ? null : (",\"request_id\":\"" + correlation + "\"");
        String body = "{\"status\":" + status + ",\"error\":\"" + error
                + "\",\"code\":\"" + code + "\",\"message\":\"" + message + "\""
                + (requestId == null ? "" : requestId) + "}";
        response.setStatus(status);
        response.setContentType("application/json");
        response.setCharacterEncoding("UTF-8");
        response.getWriter().write(body);
    }

}
