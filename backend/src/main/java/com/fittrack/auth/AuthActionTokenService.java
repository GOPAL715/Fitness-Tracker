package com.fittrack.auth;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;

/**
 * Single-use, expiring action tokens for password reset and email verification.
 *
 * <p>Only the SHA-256 hash of a token is stored (the same treatment refresh tokens get), tokens are
 * scoped by purpose so one kind can never be replayed as the other, creating a new token for a
 * purpose invalidates every outstanding one for that user+purpose, and {@link #consume} marks the
 * token used atomically — a replayed or expired token is indistinguishable from an unknown one.
 */
@Service
public class AuthActionTokenService {

    public static final String PURPOSE_PASSWORD_RESET = "password_reset";
    public static final String PURPOSE_EMAIL_VERIFY = "email_verify";

    private static final SecureRandom RANDOM = new SecureRandom();

    private final JdbcTemplate jdbc;

    public AuthActionTokenService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Creates a token for the user, invalidating any outstanding tokens for the same purpose. */
    public String create(UUID userId, String purpose, Duration ttl) {
        invalidate(userId, purpose);
        byte[] raw = new byte[32];
        RANDOM.nextBytes(raw);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        jdbc.update(
                "insert into auth_action_tokens (id, user_id, purpose, token_hash, expires_at) values (?,?,?,?,?)",
                UUID.randomUUID(), userId, purpose, hash(token),
                java.sql.Timestamp.from(Instant.now().plus(ttl)));
        return token;
    }

    /**
     * Validates and spends a token, returning its owner. Any failure — unknown, already used, or
     * expired — raises the same {@link IllegalArgumentException} so callers cannot tell them apart.
     */
    public UUID consume(String rawToken, String purpose) {
        TokenRow row = findValid(rawToken, purpose);
        int spent = jdbc.update(
                "update auth_action_tokens set used_at=? where id=? and used_at is null",
                java.sql.Timestamp.from(Instant.now()), row.id());
        if (spent != 1) {
            throw new IllegalArgumentException("Invalid or expired token");
        }
        return row.userId();
    }

    /**
     * Validates a token without spending it. For multi-step challenges (2FA login) where a
     * wrong second factor must not burn the challenge: peek first, verify, then consume —
     * the consume remains the atomic single-use gate.
     */
    public UUID peek(String rawToken, String purpose) {
        return findValid(rawToken, purpose).userId();
    }

    private TokenRow findValid(String rawToken, String purpose) {
        if (rawToken == null || rawToken.isBlank()) {
            throw new IllegalArgumentException("Invalid or expired token");
        }
        List<TokenRow> rows = jdbc.query(
                "select id, user_id, expires_at, used_at from auth_action_tokens where token_hash=? and purpose=?",
                (rs, n) -> new TokenRow(
                        rs.getObject("id", UUID.class),
                        rs.getObject("user_id", UUID.class),
                        rs.getTimestamp("expires_at").toInstant(),
                        rs.getTimestamp("used_at") == null ? null : rs.getTimestamp("used_at").toInstant()),
                hash(rawToken), purpose);
        if (rows.isEmpty()) {
            throw new IllegalArgumentException("Invalid or expired token");
        }
        TokenRow row = rows.get(0);
        if (row.usedAt() != null || row.expiresAt().isBefore(Instant.now())) {
            throw new IllegalArgumentException("Invalid or expired token");
        }
        return row;
    }

    /** Spends every outstanding token for a user+purpose (e.g. when a newer one is issued). */
    public void invalidate(UUID userId, String purpose) {
        jdbc.update(
                "update auth_action_tokens set used_at=? where user_id=CAST(? AS uuid) and purpose=? and used_at is null",
                java.sql.Timestamp.from(Instant.now()), userId.toString(), purpose);
    }

    static String hash(String token) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private record TokenRow(UUID id, UUID userId, Instant expiresAt, Instant usedAt) { }
}
