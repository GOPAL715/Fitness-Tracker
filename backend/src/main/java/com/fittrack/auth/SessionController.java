package com.fittrack.auth;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Active-session management: one row per refresh-token family (a sign-in on one device),
 * with the device's user agent and last use. Revoking a family kills its refresh tokens
 * immediately; already-issued access tokens expire within their short TTL as usual.
 */
@RestController
@RequestMapping("/api/v1/auth")
public class SessionController {

    private final JdbcTemplate jdbc;
    private final JwtService jwt;

    public SessionController(JdbcTemplate jdbc, JwtService jwt) {
        this.jdbc = jdbc;
        this.jwt = jwt;
    }

    @GetMapping("/sessions")
    public List<Map<String, Object>> sessions(@AuthenticationPrincipal String principal,
                                              @RequestHeader(value = "Authorization", required = false) String authorization) {
        UUID userId = requireUser(principal);
        String currentFamily = authorization != null && authorization.startsWith("Bearer ")
                ? jwt.familyId(authorization.substring(7)) : null;
        return jdbc.query(
                "select family_id, max(user_agent) as user_agent, min(created_at) as created_at, "
                        + "max(last_used_at) as last_used_at, max(expires_at) as expires_at "
                        + "from refresh_tokens where user_id=CAST(? AS uuid) "
                        + "and not revoked and not used and expires_at > now() "
                        + "group by family_id order by max(last_used_at) desc nulls last, min(created_at) desc limit 20",
                (rs, n) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    String family = rs.getString("family_id");
                    row.put("familyId", family);
                    row.put("userAgent", rs.getString("user_agent"));
                    row.put("createdAt", instant(rs.getTimestamp("created_at")));
                    row.put("lastUsedAt", instant(rs.getTimestamp("last_used_at")));
                    row.put("expiresAt", instant(rs.getTimestamp("expires_at")));
                    row.put("current", family != null && family.equals(currentFamily));
                    return row;
                },
                userId.toString());
    }

    @DeleteMapping("/sessions/{familyId}")
    public Map<String, Object> revoke(@AuthenticationPrincipal String principal, @PathVariable String familyId) {
        UUID userId = requireUser(principal);
        UUID family;
        try {
            family = UUID.fromString(familyId);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Session not found");
        }
        // Scope by owner: another user's family id reads as not found, never as a revocation.
        Integer owned = jdbc.queryForObject(
                "select count(*) from refresh_tokens where user_id=CAST(? AS uuid) and family_id=CAST(? AS uuid)",
                Integer.class, userId.toString(), family.toString());
        if (owned == null || owned == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Session not found");
        }
        jdbc.update("update refresh_tokens set revoked=true where user_id=CAST(? AS uuid) and family_id=CAST(? AS uuid)",
                userId.toString(), family.toString());
        return Map.of("revoked", true);
    }

    /**
     * Sign out everywhere: bumps the user's token version (killing every live access
     * token, including this session's, at the filter on its next use) and revokes all
     * refresh tokens in bulk. The caller must sign in again on every device.
     */
    @PostMapping("/sessions/revoke-all")
    public Map<String, Object> revokeAll(@AuthenticationPrincipal String principal) {
        UUID userId = requireUser(principal);
        jdbc.update("update app_users set token_version = token_version + 1 where id=CAST(? AS uuid)", userId.toString());
        int revoked = jdbc.update("update refresh_tokens set revoked=true "
                + "where user_id=CAST(? AS uuid) and not revoked", userId.toString());
        return Map.of("revokedAll", true, "refreshTokensRevoked", revoked);
    }

    private static String instant(Timestamp timestamp) {
        return timestamp == null ? null : timestamp.toInstant().toString();
    }

    private static UUID requireUser(String principal) {
        try {
            return UUID.fromString(principal);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
    }
}
