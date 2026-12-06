package com.fittrack.admin;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * Deployment administration: who counts as an admin, and the aggregate reads the admin panel shows.
 *
 * <p>Admin status comes from two sources, either sufficient: the {@code ADMIN_EMAILS} deployment
 * config (comma-separated, normalised to lowercase), or an {@code ADMIN} row in {@code user_roles}
 * for operators who manage roles in the database. There is deliberately no endpoint that grants
 * admin — elevation is an operator action, never a client one. Every read here re-checks admin
 * status server-side; the frontend merely hides a tab it was told about.
 */
@Service
public class AdminService {

    private final JdbcTemplate jdbc;
    private final Set<String> adminEmails;

    public AdminService(JdbcTemplate jdbc, @Value("${app.admin-emails:}") String adminEmails) {
        this.jdbc = jdbc;
        this.adminEmails = adminEmails == null ? Set.of() : java.util.Arrays.stream(adminEmails.split(","))
                .map(s -> s.trim().toLowerCase(java.util.Locale.ROOT))
                .filter(s -> !s.isEmpty())
                .collect(Collectors.toUnmodifiableSet());
    }

    /** Resolves the caller and proves admin status, or throws the appropriate 401/403. */
    public UUID requireAdmin(String principal) {
        UUID userId;
        try {
            userId = UUID.fromString(principal);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        if (!isAdmin(userId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Admin access required");
        }
        return userId;
    }

    public boolean isAdmin(UUID userId) {
        String email = jdbc.query("select email from app_users where id=CAST(? AS uuid)",
                (rs, n) -> rs.getString("email"), userId.toString())
                .stream().findFirst().orElse(null);
        if (email == null) {
            return false;
        }
        if (adminEmails.contains(email.toLowerCase(java.util.Locale.ROOT))) {
            return true;
        }
        Integer roles = jdbc.queryForObject(
                "select count(*) from user_roles where user_id=CAST(? AS uuid) and role='ADMIN'",
                Integer.class, userId.toString());
        return roles != null && roles > 0;
    }

    /** Deployment-wide counts for the admin overview tiles. */
    public Map<String, Object> overview() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("users", count("select count(*) from app_users"));
        body.put("verifiedUsers", count("select count(*) from app_users where email_verified"));
        body.put("workoutSessions", count("select count(*) from workout_sessions"));
        body.put("meals", count("select count(*) from meals"));
        body.put("foodScans", count("select count(*) from food_scans"));
        body.put("reminders", count("select count(*) from reminders"));
        body.put("aiRequests", count("select count(*) from ai_usage"));
        BigDecimal cost = jdbc.queryForObject(
                "select coalesce(sum(estimated_cost),0) from ai_usage", BigDecimal.class);
        body.put("aiCostUsd", cost == null ? BigDecimal.ZERO : cost);
        return body;
    }

    /** One bounded page of accounts (never password material), newest activity last. */
    public List<Map<String, Object>> users(int limit, int offset) {
        int boundedLimit = Math.min(Math.max(limit, 1), 100);
        int boundedOffset = Math.max(offset, 0);
        return jdbc.query(
                "select u.id, u.email, u.email_verified, u.enabled, u.timezone, "
                        + "(select count(*) from workout_sessions s where s.user_id=u.id) as session_count, "
                        + "(select count(*) from meals m where m.user_id=u.id) as meal_count "
                        + "from app_users u order by u.email limit ? offset ?",
                (rs, n) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("id", rs.getObject("id", UUID.class));
                    row.put("email", rs.getString("email"));
                    row.put("emailVerified", rs.getBoolean("email_verified"));
                    row.put("enabled", rs.getBoolean("enabled"));
                    row.put("timezone", rs.getString("timezone"));
                    row.put("workoutSessions", rs.getLong("session_count"));
                    row.put("meals", rs.getLong("meal_count"));
                    return row;
                },
                boundedLimit, boundedOffset);
    }

    private long count(String sql) {
        Long value = jdbc.queryForObject(sql, Long.class);
        return value == null ? 0 : value;
    }
}
