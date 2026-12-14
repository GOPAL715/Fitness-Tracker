package com.fittrack.auth;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.UUID;

/** Issues and validates the short-lived access token. */
@Component
public class JwtService {

    private final SecretKey key;
    private final Duration access;

    public JwtService(@Value("${app.jwt-secret}") String secret,
            @Value("${app.access-ttl}") Duration access) {
        this.key = Keys.hmacShaKeyFor(secret.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        this.access = access;
    }

    /**
     * Builds a signed access token for {@code user}.
     *
     * <p>The roles claim is snapshotted into an ordinary immutable list before it is attached.
     * {@code User.roles} is a lazy {@code @ElementCollection}, so passing it directly would embed a
     * live Hibernate collection in the token: serializing the token later would then need an open
     * session, and a detached entity fails with a lazy-initialization error surfaced as a 500.
     * Copying the values keeps the token independent of persistence state, and must be done while a
     * session is still open, which is why callers build the token inside a transaction.
     */
    public String access(User user) {
        return access(user, null);
    }

    /**
     * As {@link #access(User)}, additionally carrying the refresh-token family id as the
     * {@code fid} claim, so the server can tell which session this access token belongs to
     * (session management: marking the current session, sparing it on password change).
     */
    public String access(User user, UUID familyId) {
        List<String> roles = List.copyOf(user.getRoles());
        var builder = Jwts.builder()
                .id(UUID.randomUUID().toString())
                .subject(user.getId().toString())
                .claim("email", user.getEmail())
                .claim("roles", roles)
                .claim("ver", user.getTokenVersion())
                .issuedAt(Date.from(Instant.now()))
                .expiration(Date.from(Instant.now().plus(access)));
        if (familyId != null) {
            builder.claim("fid", familyId.toString());
        }
        return builder.signWith(key).compact();
    }

    /** The subject (user id) carried by a valid, unexpired, correctly signed token. */
    public String subject(String token) {
        return Jwts.parser().verifyWith(key).build().parseSignedClaims(token).getPayload().getSubject();
    }

    /**
     * The user's token version at issuance (the {@code ver} claim), or 0 when the token
     * carries none (minted before V41). The authentication filter compares this against
     * the user's current {@code token_version} so sign-out-everywhere kills live access
     * tokens immediately instead of at their short TTL.
     */
    public int tokenVersion(String token) {
        try {
            Object ver = Jwts.parser().verifyWith(key).build().parseSignedClaims(token).getPayload().get("ver");
            return ver instanceof Number n ? n.intValue() : 0;
        } catch (RuntimeException e) {
            return 0;
        }
    }

    /** The refresh-token family id carried by a valid token, or null when the token has none. */
    public String familyId(String token) {
        try {
            Object fid = Jwts.parser().verifyWith(key).build().parseSignedClaims(token).getPayload().get("fid");
            return fid instanceof String s && !s.isBlank() ? s : null;
        } catch (RuntimeException e) {
            return null;
        }
    }
}
