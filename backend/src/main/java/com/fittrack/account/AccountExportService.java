package com.fittrack.account;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Builds the caller's own data export for {@code GET /api/v1/me/export}.
 *
 * <p>Every {@code public} table carrying a {@code user_id} column is dumped for the caller only;
 * child rows that hang off a parent without their own {@code user_id} (meal items, workout
 * exercises/sets, template exercises, scan items) are included through their parents. Credential
 * material is never exported: refresh tokens, action tokens and web-push subscriptions (whose
 * {@code auth} key is encryption material) are excluded outright, and the user row itself is
 * projected down to safe columns — no password hash.
 */
@Service
public class AccountExportService {

    private static final Set<String> EXCLUDED_TABLES = Set.of(
            "refresh_tokens", "auth_action_tokens", "push_subscriptions", "flyway_schema_history");

    private final JdbcTemplate jdbc;

    public AccountExportService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Map<String, Object> exportUser(UUID userId) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("exportedAt", Instant.now());
        body.put("user", jdbc.queryForList(
                "select id, email, enabled, email_verified, timezone from app_users where id=CAST(? AS uuid)",
                userId.toString()).stream().findFirst().orElseGet(LinkedHashMap::new));
        body.put("roles", jdbc.queryForList(
                "select role from user_roles where user_id=CAST(? AS uuid)", userId.toString()));

        Map<String, Object> data = new LinkedHashMap<>();
        List<String> tables = jdbc.queryForList(
                "select distinct table_name from information_schema.columns "
                        + "where table_schema='public' and column_name='user_id' order by table_name",
                String.class);
        for (String table : tables) {
            if (EXCLUDED_TABLES.contains(table) || "app_users".equals(table)) {
                continue;
            }
            // Table names come from information_schema (trusted identifiers); the user id is bound.
            data.put(table, jdbc.queryForList(
                    "select * from " + table + " where user_id=CAST(? AS uuid)", userId.toString()));
        }
        data.put("meal_items", jdbc.queryForList(
                "select i.* from meal_items i join meals m on m.id=i.meal_id where m.user_id=CAST(? AS uuid)",
                userId.toString()));
        data.put("workout_exercises", jdbc.queryForList(
                "select e.* from workout_exercises e join workout_sessions s on s.id=e.workout_session_id "
                        + "where s.user_id=CAST(? AS uuid)", userId.toString()));
        data.put("exercise_sets", jdbc.queryForList(
                "select s.* from exercise_sets s join workout_exercises e on e.id=s.workout_exercise_id "
                        + "join workout_sessions ws on ws.id=e.workout_session_id where ws.user_id=CAST(? AS uuid)",
                userId.toString()));
        data.put("workout_template_exercises", jdbc.queryForList(
                "select e.* from workout_template_exercises e join workout_templates t on t.id=e.template_id "
                        + "where t.user_id=CAST(? AS uuid)", userId.toString()));
        data.put("food_scan_items", jdbc.queryForList(
                "select i.* from food_scan_items i join food_scans f on f.id=i.scan_id "
                        + "where f.user_id=CAST(? AS uuid)", userId.toString()));

        body.put("data", data);
        return body;
    }
}
