package com.fittrack.observability;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import jakarta.annotation.PostConstruct;
import java.util.Locale;

/**
 * Refuses to start a production instance with development or default secrets.
 *
 * <p>Without this, a deployment that forgets {@code JWT_SECRET} would silently sign tokens with a
 * value published in the repository. The check runs only when {@code app.production=true} so
 * local development and the test suite are unaffected. Secret values are never logged - only the
 * name of the offending variable.
 */
@Component
public class ProductionConfigValidator {

    private static final Logger log = LoggerFactory.getLogger(ProductionConfigValidator.class);

    /** The JWT secret shipped in application.yml for local development. */
    private static final String DEV_JWT_SECRET = "change-this-development-secret-to-at-least-32-bytes";

    /** JWT secret shipped via docker-compose for local development. */
    private static final String COMPOSE_DEV_JWT_SECRET =
            "fittrack_local_development_jwt_secret_change_me_32_bytes";

    private final boolean production;
    private final String jwtSecret;
    private final String databaseUrl;
    private final String databaseUsername;
    private final String databasePassword;
    private final String corsAllowedOrigins;
    private final int aiTokensPerDay;
    private final String adminEmails;
    private final boolean mailEnabled;
    private final String frontendBaseUrl;

    public ProductionConfigValidator(
            @Value("${app.production:false}") boolean production,
            @Value("${app.jwt-secret:}") String jwtSecret,
            @Value("${spring.datasource.url:}") String databaseUrl,
            @Value("${spring.datasource.username:}") String databaseUsername,
            @Value("${spring.datasource.password:}") String databasePassword,
            @Value("${app.cors.allowed-origins:}") String corsAllowedOrigins,
            @Value("${app.ai-limits.tokens-per-day:0}") int aiTokensPerDay,
            @Value("${app.admin-emails:}") String adminEmails,
            @Value("${app.mail.enabled:false}") boolean mailEnabled,
            @Value("${app.frontend-base-url:}") String frontendBaseUrl) {
        this.production = production;
        this.jwtSecret = jwtSecret == null ? "" : jwtSecret;
        this.databaseUrl = databaseUrl == null ? "" : databaseUrl;
        this.databaseUsername = databaseUsername == null ? "" : databaseUsername;
        this.databasePassword = databasePassword == null ? "" : databasePassword;
        this.corsAllowedOrigins = corsAllowedOrigins == null ? "" : corsAllowedOrigins;
        this.aiTokensPerDay = aiTokensPerDay;
        this.adminEmails = adminEmails == null ? "" : adminEmails;
        this.mailEnabled = mailEnabled;
        this.frontendBaseUrl = frontendBaseUrl == null ? "" : frontendBaseUrl;
    }

    @PostConstruct
    void validate() {
        if (!production) return;
        validateJwtSecret();
        validateDatabase();
        validateCors();
        // A non-positive token ceiling means "unlimited", which is the right default for local
        // development and the test suite but is an uncapped bill in production. The check is here
        // rather than in the quota path so that flipping the meaning of zero stays a
        // development-only convenience and never becomes a production bypass.
        if (aiTokensPerDay <= 0) {
            throw new IllegalStateException(
                    "AI_TOKENS_PER_DAY must be a positive token ceiling in production; 0 means "
                            + "unlimited, which is only acceptable outside production. Refusing to start.");
        }
        validateAdminEmails();
        // Degrade-don't-fail warnings, matching the push/AI posture: a deployment without mail
        // still serves the app, but password-reset and verification links silently go nowhere —
        // an operator-visible warning is the difference between knowing and finding out from users.
        if (!mailEnabled) {
            log.warn("mail_disabled_in_production: password-reset and email-verification links will "
                    + "not be delivered until MAIL_ENABLED=true with a real SMTP server.");
        }
        if (frontendBaseUrl.contains("localhost") || frontendBaseUrl.contains("127.0.0.1")) {
            log.warn("frontend_base_url_localhost_in_production: emailed links will point at localhost; "
                    + "set FRONTEND_BASE_URL to the public origin.");
        }
        log.info("production_configuration_validated");
    }

    /** A typo'd admin email silently locks the operator out of /admin; fail fast instead. */
    private void validateAdminEmails() {
        if (adminEmails.isBlank()) {
            return;
        }
        for (String raw : adminEmails.split(",")) {
            String entry = raw.trim();
            if (!entry.isEmpty() && (!entry.contains("@") || entry.contains(" "))) {
                throw new IllegalStateException(
                        "ADMIN_EMAILS must list comma-separated email addresses in production. Refusing to start.");
            }
        }
    }

    private void validateJwtSecret() {
        String secret = jwtSecret.trim();
        if (secret.isBlank() || secret.length() < 32 || isKnownDevJwtSecret(secret)) {
            throw new IllegalStateException(
                    "JWT_SECRET must be set to at least 32 characters in production. Refusing to start.");
        }
    }

    /** Rejects shipped dev secrets plus placeholder-looking values, without echoing them. */
    private static boolean isKnownDevJwtSecret(String secret) {
        if (secret.equals(DEV_JWT_SECRET) || secret.equals(COMPOSE_DEV_JWT_SECRET)) return true;
        String lowered = secret.toLowerCase(Locale.ROOT);
        return lowered.contains("change-me") || lowered.contains("changeme")
                || lowered.contains("change-this") || lowered.contains("development-secret")
                || lowered.contains("development_jwt_secret") || lowered.contains("fittrack_local")
                || lowered.contains("example") || lowered.contains("placeholder");
    }

    private void validateDatabase() {
        String url = databaseUrl.trim();
        String loweredUrl = url.toLowerCase(Locale.ROOT);
        if (url.isBlank() || loweredUrl.contains("localhost") || loweredUrl.contains("127.0.0.1")
                || loweredUrl.contains("0.0.0.0") || loweredUrl.contains("[::1]")
                || loweredUrl.contains("jdbc:postgresql://postgres:")) {
            throw new IllegalStateException(
                    "DATABASE_URL must point at a real database in production.");
        }
        String username = databaseUsername.trim();
        String loweredUser = username.toLowerCase(Locale.ROOT);
        if (username.isBlank() || loweredUser.equals("postgres")
                || loweredUser.equals("fittrack_local") || loweredUser.contains("fittrack_local")) {
            throw new IllegalStateException(
                    "DATABASE_USERNAME must be set explicitly in production.");
        }
        String loweredPassword = databasePassword.trim().toLowerCase(Locale.ROOT);
        if (databasePassword.isBlank() || loweredPassword.equals("postgres")
                || loweredPassword.equals("fittrack_local_only")
                || loweredPassword.contains("fittrack_local") || loweredPassword.equals("password")
                || loweredPassword.equals("changeme") || loweredPassword.equals("change-me")
                || loweredPassword.equals("example") || databasePassword.trim().length() < 12) {
            throw new IllegalStateException(
                    "DATABASE_PASSWORD must be set in production. Refusing to start.");
        }
    }

    private void validateCors() {
        String configured = corsAllowedOrigins.trim();
        if (configured.isBlank()) {
            throw new IllegalStateException(
                    "CORS_ALLOWED_ORIGINS must list explicit production origins. Refusing to start.");
        }
        boolean anyValid = false;
        for (String raw : configured.split(",")) {
            String origin = raw.trim();
            if (origin.isEmpty()) continue;
            String lowered = origin.toLowerCase(Locale.ROOT);
            if (lowered.contains("*") || lowered.contains("localhost")
                    || lowered.contains("127.0.0.1") || lowered.contains("0.0.0.0")
                    || lowered.contains("[::1]") || lowered.contains("example.com")
                    || lowered.contains("example.test")) {
                throw new IllegalStateException(
                        "CORS_ALLOWED_ORIGINS must list explicit non-localhost production origins (no wildcards).");
            }
            if (!lowered.startsWith("https://")) {
                throw new IllegalStateException(
                        "CORS_ALLOWED_ORIGINS must list explicit https production origins.");
            }
            anyValid = true;
        }
        if (!anyValid) {
            throw new IllegalStateException(
                    "CORS_ALLOWED_ORIGINS must list explicit production origins. Refusing to start.");
        }
    }
}
