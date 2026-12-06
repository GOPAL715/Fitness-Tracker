package com.fittrack.acceptance;

import com.fittrack.observability.ProductionConfigValidator;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.beans.factory.annotation.Value;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Phase 16: production configuration guardrails.
 *
 * <p>Proves the application refuses to start in production with development or default secrets,
 * while local and test configurations are unaffected. The guard is the last line of defence: a
 * deployment that forgets a secret must fail loudly rather than sign tokens with a value that is
 * published in this repository.
 */
class ProductionConfigValidatorTest {

    /** Long enough to satisfy the length rule, and not a real credential. */
    private static final String GOOD_SECRET = "phase16-validator-secret-value-0000000000";

    /**
     * Runs only the validator.
     *
     * <p>Deliberately a plain configuration rather than the whole application: the assertions
     * check the guard's own message, which an unrelated Flyway or JPA startup failure would mask.
     */
    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(StubApp.class)
            .withPropertyValues("spring.datasource.url=jdbc:postgresql://db:5432/fittrack",
                    "spring.datasource.username=fittrack", "spring.datasource.password=" + GOOD_SECRET,
                    "app.cors.allowed-origins=https://app.fittrack-prod.internal");

    @Test
    @DisplayName("Phase 16 config - a real production secret set starts cleanly")
    void productionWithRealSecretsStarts() {
        // Phase 9 added a production-only AI token ceiling, so a production start now also needs a
        // positive value. The intent of this test is unchanged: correct secrets and a real database
        // must start cleanly; it is not asserting that any particular value is the default.
        runner.withPropertyValues("app.production=true", "app.jwt-secret=" + GOOD_SECRET,
                        "app.ai-limits.tokens-per-day=100000")
                .run(context -> assertThat(context).hasNotFailed());
    }

    @Test
    @DisplayName("Phase 16 config - a missing production JWT secret fails startup")
    void missingJwtSecretFailsStartup() {
        runner.withPropertyValues("app.production=true", "app.jwt-secret=")
                .run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(stackTraceOf(context)).contains("JWT_SECRET");
                });
    }

    @Test
    @DisplayName("Phase 16 config - the shipped development JWT secret is rejected in production")
    void developmentJwtSecretFailsStartup() {
        runner.withPropertyValues("app.production=true",
                        "app.jwt-secret=change-this-development-secret-to-at-least-32-bytes")
                .run(context -> {
                    assertThat(context).hasFailed();
                    // The message names the variable, and never echoes the value back.
                    assertThat(stackTraceOf(context)).contains("JWT_SECRET");
                });
    }

    @Test
    @DisplayName("Phase 16 config - a short production JWT secret is rejected")
    void shortJwtSecretFailsStartup() {
        runner.withPropertyValues("app.production=true", "app.jwt-secret=too-short")
                .run(context -> assertThat(context).hasFailed());
    }

    @Test
    @DisplayName("Phase 16 config - a default database password is rejected in production")
    void defaultDatabasePasswordFailsStartup() {
        runner.withPropertyValues("app.production=true",
                        "app.jwt-secret=" + GOOD_SECRET, "spring.datasource.password=postgres")
                .run(context -> {
                    assertThat(context).hasFailed();
                    // Spring wraps the init failure, so the guard message is checked on the cause.
                    assertThat(stackTraceOf(context)).contains("DATABASE_PASSWORD");
                });
    }

    @Test
    @DisplayName("Phase 16 config - a localhost database URL is rejected in production")
    void localhostDatabaseFailsStartup() {
        runner.withPropertyValues("app.production=true",
                        "app.jwt-secret=" + GOOD_SECRET,
                        "spring.datasource.url=jdbc:postgresql://localhost:5432/fittrack")
                .run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(stackTraceOf(context)).contains("DATABASE_URL");
                });
    }

    @Test
    @DisplayName("Phase 16 config - non-production mode is not affected by the guardrails")
    void developmentModeIsUnaffected() {
        runner.withPropertyValues("app.production=false",
                        "app.jwt-secret=change-this-development-secret-to-at-least-32-bytes")
                .run(context -> assertThat(context).hasNotFailed());
    }


    /* ------------------------------------------------------------------ *
     * Phase 9 / B-2: the AI token ceiling.
     *
     * The rule is deliberately narrow. Zero still means "unlimited" everywhere outside production,
     * because that is the existing development and test behaviour and reinterpreting it globally
     * would silently change the meaning of a published variable. Only production refuses to start
     * without a positive ceiling, because that is the one case where "unlimited" is an uncapped
     * bill rather than a convenience.
     * ------------------------------------------------------------------ */

    private static final String P9_JWT_SECRET = "a-production-secret-that-is-long-enough-32";

    @Test
    @DisplayName("Phase 9 - production with an unlimited AI token ceiling refuses to start")
    void productionRefusesUnlimitedAiTokens() {
        runner.withPropertyValues("app.production=true",
                        "app.jwt-secret=" + P9_JWT_SECRET,
                        "spring.datasource.url=jdbc:postgresql://db.internal:5432/fittrack",
                        "spring.datasource.username=fittrack",
                        "spring.datasource.password=prod-only-password-0001",
                        "app.cors.allowed-origins=https://app.fittrack-prod.internal",
                        "app.ai-limits.tokens-per-day=0")
                .run(context -> assertThat(stackTraceOf(context)).contains("AI_TOKENS_PER_DAY"));
    }

    @Test
    @DisplayName("Phase 9 - a negative AI token ceiling is also refused in production")
    void productionRefusesNegativeAiTokens() {
        runner.withPropertyValues("app.production=true",
                        "app.jwt-secret=" + P9_JWT_SECRET,
                        "spring.datasource.url=jdbc:postgresql://db.internal:5432/fittrack",
                        "spring.datasource.username=fittrack",
                        "spring.datasource.password=prod-only-password-0002",
                        "app.cors.allowed-origins=https://app.fittrack-prod.internal",
                        "app.ai-limits.tokens-per-day=-1")
                .run(context -> assertThat(stackTraceOf(context)).contains("AI_TOKENS_PER_DAY"));
    }

    @Test
    @DisplayName("Phase 9 - production with a positive AI token ceiling starts")
    void productionAcceptsPositiveAiTokens() {
        runner.withPropertyValues("app.production=true",
                        "app.jwt-secret=" + P9_JWT_SECRET,
                        "spring.datasource.url=jdbc:postgresql://db.internal:5432/fittrack",
                        "spring.datasource.username=fittrack",
                        "spring.datasource.password=prod-only-password-0003",
                        "app.cors.allowed-origins=https://app.fittrack-prod.internal",
                        "app.ai-limits.tokens-per-day=100000")
                .run(context -> assertThat(context).hasNotFailed());
    }

    @Test
    @DisplayName("Phase 9 - non-production keeps the existing unlimited (0) behaviour")
    void nonProductionAllowsUnlimitedAiTokens() {
        runner.withPropertyValues("app.production=false",
                        "app.jwt-secret=change-this-development-secret-to-at-least-32-bytes",
                        "app.ai-limits.tokens-per-day=0")
                .run(context -> assertThat(context).hasNotFailed());
    }

    /* ------------------------------------------------------------------ *
     * Audit fixes: every known development default fails in production.
     * Values here are non-secret fixtures; failure text must name the
     * variable and never echo the value.
     * ------------------------------------------------------------------ */

    @org.junit.jupiter.params.ParameterizedTest(name = "insecure JWT secret rejected: {0}")
    @org.junit.jupiter.params.provider.ValueSource(strings = {
            "fittrack_local_development_jwt_secret_change_me_32_bytes",
            "fittrack-local-development-jwt-secret-CHANGE-ME-0000",
            "placeholder-jwt-secret-value-0000000000000000"})
    @DisplayName("Audit - compose/placeholder JWT secrets are rejected in production")
    void insecureJwtSecretsFailStartup(String secret) {
        runner.withPropertyValues("app.production=true", "app.jwt-secret=" + secret)
                .run(context -> {
                    assertThat(context).hasFailed();
                    String trace = stackTraceOf(context);
                    assertThat(trace).contains("JWT_SECRET");
                    assertThat(trace).doesNotContain(secret);
                });
    }

    @org.junit.jupiter.params.ParameterizedTest(name = "insecure DB password rejected: {0}")
    @org.junit.jupiter.params.provider.ValueSource(strings = {
            "fittrack_local_only", "Fittrack_Local_Only", "password", "changeme", "shortpass1"})
    @DisplayName("Audit - weak/default database passwords are rejected in production")
    void insecureDatabasePasswordsFailStartup(String password) {
        runner.withPropertyValues("app.production=true",
                        "app.jwt-secret=" + GOOD_SECRET,
                        "spring.datasource.password=" + password)
                .run(context -> {
                    assertThat(context).hasFailed();
                    String trace = stackTraceOf(context);
                    assertThat(trace).contains("DATABASE_PASSWORD");
                    assertThat(trace).doesNotContain(password);
                });
    }

    @org.junit.jupiter.params.ParameterizedTest(name = "insecure DB username rejected: {0}")
    @org.junit.jupiter.params.provider.ValueSource(strings = {"postgres", "POSTGRES", "fittrack_local"})
    @DisplayName("Audit - default database usernames are rejected in production")
    void insecureDatabaseUsernamesFailStartup(String username) {
        runner.withPropertyValues("app.production=true",
                        "app.jwt-secret=" + GOOD_SECRET,
                        "spring.datasource.username=" + username)
                .run(context -> assertThat(stackTraceOf(context)).contains("DATABASE_USERNAME"));
    }

    @org.junit.jupiter.params.ParameterizedTest(name = "insecure DB url rejected: {0}")
    @org.junit.jupiter.params.provider.ValueSource(strings = {
            "jdbc:postgresql://127.0.0.1:5432/fittrack",
            "jdbc:postgresql://postgres:5432/fittrack"})
    @DisplayName("Audit - loopback/compose database URLs are rejected in production")
    void insecureDatabaseUrlsFailStartup(String url) {
        runner.withPropertyValues("app.production=true",
                        "app.jwt-secret=" + GOOD_SECRET,
                        "spring.datasource.url=" + url)
                .run(context -> assertThat(stackTraceOf(context)).contains("DATABASE_URL"));
    }

    @org.junit.jupiter.params.ParameterizedTest(name = "insecure CORS origins rejected: {0}")
    @org.junit.jupiter.params.provider.ValueSource(strings = {
            "http://localhost:5173", "*", "https://*.fittrack.example",
            "http://app.fittrack-prod.internal"})
    @DisplayName("Audit - localhost/wildcard/non-https CORS origins are rejected in production")
    void insecureCorsOriginsFailStartup(String origins) {
        runner.withPropertyValues("app.production=true",
                        "app.jwt-secret=" + GOOD_SECRET,
                        "app.cors.allowed-origins=" + origins)
                .run(context -> assertThat(stackTraceOf(context)).contains("CORS_ALLOWED_ORIGINS"));
    }

    @Test
    @DisplayName("Audit - missing CORS origins are rejected in production")
    void missingCorsOriginsFailStartup() {
        runner.withPropertyValues("app.production=true",
                        "app.jwt-secret=" + GOOD_SECRET, "app.cors.allowed-origins=")
                .run(context -> assertThat(stackTraceOf(context)).contains("CORS_ALLOWED_ORIGINS"));
    }

    @Test
    @DisplayName("Audit - valid production-shaped configuration passes")
    void validProductionShapeStarts() {
        runner.withPropertyValues("app.production=true",
                        "app.jwt-secret=prod-validator-secret-0000000000000000",
                        "spring.datasource.url=jdbc:postgresql://db.prod.internal:5432/fittrack",
                        "spring.datasource.username=fittrack_prod",
                        "spring.datasource.password=prod-only-password-000000000004",
                        "app.cors.allowed-origins=https://app.fittrack-prod.internal",
                        "app.ai-limits.tokens-per-day=100000")
                .run(context -> assertThat(context).hasNotFailed());
    }

    @Test
    @DisplayName("Phase 16 config - a malformed ADMIN_EMAILS entry fails production startup")
    void malformedAdminEmailFailsStartup() {
        runner.withPropertyValues("app.production=true", "app.jwt-secret=" + GOOD_SECRET,
                        "app.ai-limits.tokens-per-day=100000", "app.admin-emails=not-an-email")
                .run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(stackTraceOf(context)).contains("ADMIN_EMAILS");
                });
    }

    @Test
    @DisplayName("Phase 16 config - mail disabled warns but does not block a production start")
    void mailDisabledStillStartsInProduction() {
        runner.withPropertyValues("app.production=true", "app.jwt-secret=" + GOOD_SECRET,
                        "app.ai-limits.tokens-per-day=100000", "app.admin-emails=boss@example.test",
                        "app.mail.enabled=false")
                .run(context -> assertThat(context).hasNotFailed());
    }

    /** The full throwable chain, so a wrapped guard message can still be asserted. */
    private static String stackTraceOf(org.springframework.boot.test.context.assertj.AssertableApplicationContext context) {
        StringBuilder text = new StringBuilder();
        for (Throwable cause = context.getStartupFailure(); cause != null; cause = cause.getCause()) {
            text.append(cause).append('\n');
        }
        return text.toString();
    }

    @Configuration
    static class StubApp {
        /** Registers the real validator so its own startup guard runs. */
        @Bean
        ProductionConfigValidator validator(
                @Value("${app.production:false}") boolean production,
                @Value("${app.jwt-secret:}") String jwt,
                @Value("${spring.datasource.url:}") String url,
                @Value("${spring.datasource.username:}") String username,
                @Value("${spring.datasource.password:}") String password,
                @Value("${app.cors.allowed-origins:}") String origins,
                @Value("${app.ai-limits.tokens-per-day:0}") int aiTokensPerDay,
                @Value("${app.admin-emails:}") String adminEmails,
                @Value("${app.mail.enabled:false}") boolean mailEnabled,
                @Value("${app.frontend-base-url:}") String frontendBaseUrl) {
            return new ProductionConfigValidator(production, jwt, url, username, password, origins,
                    aiTokensPerDay, adminEmails, mailEnabled, frontendBaseUrl);
        }
    }
}