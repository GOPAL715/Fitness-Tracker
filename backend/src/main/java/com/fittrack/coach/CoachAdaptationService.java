package com.fittrack.coach;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fittrack.analytics.AnalyticsTimezone;
import com.fittrack.analytics.AnalyticsTimezoneResolver;
import com.fittrack.analytics.WorkoutAnalytics;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.UUID;

/**
 * Persistence and data access for closed-loop target adaptations (V36).
 *
 * <p>The rules themselves live in {@link CoachAdaptationEngine}, which is pure. This service builds
 * the allowlisted snapshot from the user's own rows, persists a pending proposal, and applies it only
 * after an explicit owner request. It never calls an AI provider, so a review costs nothing and works
 * with no provider configured.
 *
 * <h2>Safety properties</h2>
 * <ul>
 *   <li>Ownership comes from the authenticated principal; another user's proposal is a 404.</li>
 *   <li>Only one pending proposal can exist per user, enforced by a partial unique index.</li>
 *   <li>Apply re-validates the target allowlist, value bounds and the stored {@code from} value, so a
 *       proposal built against an older profile cannot silently overwrite a manual edit.</li>
 *   <li>A pending proposal older than {@link #MAX_PENDING_AGE_DAYS} is discarded rather than applied
 *       to stale data.</li>
 *   <li>An applied target is in cooldown, so repeated reviews cannot walk a target every day.</li>
 * </ul>
 */
@Service
public class CoachAdaptationService {

    static final int WINDOW_DAYS = 28;
    static final int COOLDOWN_DAYS = 14;
    static final int STEP_COOLDOWN_DAYS = 28;
    static final int MAX_PENDING_AGE_DAYS = 14;
    static final int RECENT_LIMIT = 5;

    /** The closed set of profile columns a proposal may ever write. */
    private static final Map<String, int[]> BOUNDS = Map.of(
            "calorie_target", new int[] {1_500, 4_500},
            "protein_target_g", new int[] {60, 300},
            "activity_target", new int[] {2, 7},
            "weekly_minutes", new int[] {60, 900},
            "step_target", new int[] {1_000, 50_000});

    private static final String TARGET_COLUMNS =
            "calorie_target, protein_target_g, activity_target, weekly_minutes, step_target,"
                    + " sleep_target_hours, goal, fitness_level";

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final AnalyticsTimezoneResolver timezones;
    private final WorkoutAnalytics workouts;
    private final CoachAdaptationEngine engine;

    public CoachAdaptationService(JdbcTemplate jdbc, ObjectMapper mapper,
                                  AnalyticsTimezoneResolver timezones, WorkoutAnalytics workouts,
                                  CoachAdaptationEngine engine) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.timezones = timezones;
        this.workouts = workouts;
        this.engine = engine;
    }

    // ------------------------------------------------------------------ review

    /**
     * Returns the current pending proposal, or evaluates a new one.
     *
     * <p>A pending proposal is reused rather than recomputed so a double-tapped review cannot churn
     * rows. An abandoned proposal is expired after {@link #MAX_PENDING_AGE_DAYS} and replaced.
     */
    @Transactional
    public Map<String, Object> evaluate(UUID user) {
        Map<String, Object> pending = pendingRow(user);
        if (pending != null) {
            if (ageDays(pending) <= MAX_PENDING_AGE_DAYS) {
                return evaluateResponse(user, "pending", proposalView(pending), pending, null);
            }
            jdbc.update("update coach_adaptations set status='dismissed', decided_at=now()"
                    + " where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)", pending.get("id"), user);
        }

        CoachAdaptationEngine.Snapshot snapshot = snapshot(user);
        CoachAdaptationEngine.Result result = engine.evaluate(snapshot);
        if (result.changes().isEmpty()) {
            return evaluateResponse(user, "none", null, null, result);
        }

        UUID id = UUID.randomUUID();
        String changes = write(result.changes());
        String basis = write(result.basis());
        String gaps = write(result.gaps());
        // Partial-index inference: at most one pending row per user. A concurrent evaluate loses the
        // insert and is handed the winner below, rather than aborting the transaction.
        int inserted = jdbc.update("insert into coach_adaptations"
                        + " (id,user_id,status,window_days,changes,basis,gaps)"
                        + " values (CAST(? AS uuid),CAST(? AS uuid),'pending',?,CAST(? AS jsonb),"
                        + " CAST(? AS jsonb),CAST(? AS jsonb))"
                        + " on conflict (user_id) where status='pending' do nothing",
                id, user, WINDOW_DAYS, changes, basis, gaps);
        Map<String, Object> row = inserted == 0
                ? pendingRow(user)
                : jdbc.queryForList("select * from coach_adaptations where id=CAST(? AS uuid)", id).get(0);
        if (row == null) {
            // Defensive: the conflict was resolved by a row that has since been decided. Report the
            // computed review without persisting a duplicate.
            return evaluateResponse(user, "none", null, null, result);
        }
        return evaluateResponse(user, "pending", proposalView(row), row, null);
    }

    private Map<String, Object> evaluateResponse(UUID user, String status, Map<String, Object> proposal,
                                                 Map<String, Object> row,
                                                 CoachAdaptationEngine.Result result) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("status", status);
        out.put("window_days", WINDOW_DAYS);
        out.put("targets", targetsFor(user));
        out.put("pending", proposal);
        if (row != null) {
            out.put("basis", read(row.get("basis")));
            out.put("gaps", read(row.get("gaps")));
        } else if (result != null) {
            out.put("basis", result.basis());
            out.put("gaps", result.gaps());
        } else {
            out.put("basis", Map.of());
            out.put("gaps", List.of());
        }
        return out;
    }

    /** Pending proposal, recent decisions and current targets. Cheap: no aggregates are computed. */
    public Map<String, Object> overview(UUID user) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("window_days", WINDOW_DAYS);
        out.put("targets", targetsFor(user));
        out.put("pending", pending(user));
        List<Map<String, Object>> recent = jdbc.queryForList(
                        "select * from coach_adaptations where user_id=CAST(? AS uuid)"
                                + " and status<>'pending' order by decided_at desc nulls last, created_at desc"
                                + " limit " + RECENT_LIMIT, user)
                .stream().map(this::proposalView).toList();
        out.put("recent", recent);
        return out;
    }

    // ------------------------------------------------------------------ apply / dismiss

    /**
     * Writes every proposed change atomically, after proving each stored {@code from} still matches
     * the profile. A stale proposal is a conflict and changes nothing: a half-applied set of targets
     * would be worse than asking the user to review again.
     */
    @Transactional
    public Map<String, Object> apply(UUID user, UUID id) {
        Map<String, Object> row = ownedForUpdate(user, id);
        requirePending(row);
        if (ageDays(row) > MAX_PENDING_AGE_DAYS) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "This proposal has expired. Review your targets again.");
        }
        List<Map<String, Object>> changes = changes(row);
        if (changes.isEmpty() || changes.size() > CoachAdaptationEngine.MAX_CHANGES) {
            throw invalidProposal();
        }

        Map<String, Object> profile = profileForUpdate(user);
        if (profile == null) {
            throw new NoSuchElementException("Profile not found");
        }

        Set<String> seen = new LinkedHashSet<>();
        List<Map<String, Object>> applied = new ArrayList<>();
        for (Map<String, Object> change : changes) {
            String target = string(change.get("target"));
            Integer from = integer(change.get("from"));
            Integer to = integer(change.get("to"));
            int[] bounds = target == null ? null : BOUNDS.get(target);
            if (bounds == null || from == null || to == null || !seen.add(target)) {
                throw invalidProposal();
            }
            if (to < bounds[0] || to > bounds[1]) throw invalidProposal();
            Integer current = integer(profile.get(target));
            if (current == null || !current.equals(from)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Targets changed since this proposal was created. Review your targets again.");
            }
            Map<String, Object> written = new LinkedHashMap<>();
            written.put("target", target);
            written.put("from", from);
            written.put("to", to);
            applied.add(written);
        }

        for (Map<String, Object> change : applied) {
            String target = String.valueOf(change.get("target"));
            // The column name comes from the static BOUNDS map by construction above, never from a
            // request body; the value is parameterized.
            jdbc.update("update fitness_profile set " + target + "=? where user_id=CAST(? AS uuid)",
                    change.get("to"), user);
        }
        jdbc.update("update coach_adaptations set status='applied', decided_at=now(),"
                        + " applied_values=CAST(? AS jsonb) where id=CAST(? AS uuid)",
                write(applied), id);

        Map<String, Object> after = row(id, user);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("proposal", proposalView(after));
        out.put("targets", targetsFor(user));
        return out;
    }

    @Transactional
    public Map<String, Object> dismiss(UUID user, UUID id) {
        Map<String, Object> row = ownedForUpdate(user, id);
        requirePending(row);
        jdbc.update("update coach_adaptations set status='dismissed', decided_at=now()"
                + " where id=CAST(? AS uuid)", id);
        return proposalView(row(id, user));
    }

    // ------------------------------------------------------------------ context projection

    /** The current targets, for the Coach context block. No PII and no free text. */
    public Map<String, Object> targetsFor(UUID user) {
        if (user == null) return Map.of();
        Map<String, Object> profile = profile(user);
        if (profile == null) return Map.of();
        Map<String, Object> targets = new LinkedHashMap<>();
        for (String key : List.of("goal", "fitness_level", "calorie_target", "protein_target_g",
                "activity_target", "weekly_minutes", "step_target", "sleep_target_hours")) {
            if (profile.containsKey(key) && profile.get(key) != null) targets.put(key, profile.get(key));
        }
        return targets;
    }

    /**
     * Last few decisions, compacted for the Coach prompt: what changed and when, never the reasons
     * or the raw records behind them.
     */
    public List<Map<String, Object>> recentForContext(UUID user) {
        return jdbc.queryForList("select status, changes, created_at, decided_at from coach_adaptations"
                        + " where user_id=CAST(? AS uuid) order by created_at desc limit 3", user)
                .stream().map(row -> {
                    Map<String, Object> line = new LinkedHashMap<>();
                    line.put("status", row.get("status"));
                    line.put("at", String.valueOf(row.get("decided_at") != null
                            ? row.get("decided_at") : row.get("created_at")));
                    List<Map<String, Object>> compact = new ArrayList<>();
                    Object raw = row.get("changes");
                    for (Map<String, Object> change : asMapList(raw)) {
                        Map<String, Object> item = new LinkedHashMap<>();
                        item.put("target", change.get("target"));
                        item.put("from", change.get("from"));
                        item.put("to", change.get("to"));
                        compact.add(item);
                    }
                    line.put("changes", compact);
                    return line;
                }).toList();
    }

    // ------------------------------------------------------------------ snapshot

    private CoachAdaptationEngine.Snapshot snapshot(UUID user) {
        AnalyticsTimezone.Resolved zone = timezones.resolve(user.toString());
        LocalDate today = zone.today();
        LocalDate from = today.minusDays(WINDOW_DAYS - 1L);

        Map<String, Object> profile = profile(user);
        List<CoachAdaptationEngine.WeightPoint> weights = jdbc.queryForList(
                        "select metric_date, weight_lb from v_body_metrics_canonical"
                                + " where user_id=CAST(? AS uuid) and metric_date between ? and ?"
                                + " and weight_lb is not null order by metric_date asc", user, from, today)
                .stream().map(row -> new CoachAdaptationEngine.WeightPoint(
                        toLocalDate(row.get("metric_date")), decimal(row.get("weight_lb"))))
                // A scale can report a negative or absurd value; such a row is not a measurement to
                // base a calorie target on, so it is dropped rather than clamped into a fake trend.
                .filter(p -> p.weightLb() > 30 && p.weightLb() < 1_000)
                .toList();

        long sessions = 0;
        long minutes = 0;
        for (WorkoutAnalytics.DailyWorkout day : workouts.dailyTotals(from, today, user.toString())) {
            sessions += day.sessions();
            minutes += day.minutes();
        }

        Map<String, Object> meals = one("select count(*) meal_days,"
                + " coalesce(avg(day_calories),0) avg_calories,"
                + " coalesce(avg(day_protein),0) avg_protein_g"
                + " from (select meal_date, sum(calories) day_calories, sum(protein_g) day_protein"
                + " from meals where user_id=CAST(? AS uuid) and meal_date between ? and ?"
                + " group by meal_date) days", user, from, today);
        Map<String, Object> steps = one("select count(*) step_days, coalesce(avg(steps),0) avg_steps"
                + " from v_daily_metrics_canonical where user_id=CAST(? AS uuid)"
                + " and metric_date between ? and ? and steps is not null", user, from, today);

        return new CoachAdaptationEngine.Snapshot(
                string(profile == null ? null : profile.get("goal")),
                WINDOW_DAYS,
                integer(profile == null ? null : profile.get("calorie_target")),
                integer(profile == null ? null : profile.get("protein_target_g")),
                integer(profile == null ? null : profile.get("activity_target")),
                integer(profile == null ? null : profile.get("weekly_minutes")),
                integer(profile == null ? null : profile.get("step_target")),
                weights,
                sessions,
                minutes,
                (int) number(meals.get("meal_days")),
                decimal(meals.get("avg_calories")),
                // A day without a protein value is not a zero-protein day. count() over the grouped
                // rows only tells us meal days, so protein_days mirrors meal_days; the UI never
                // presents it as a complete food log.
                (int) number(meals.get("meal_days")),
                decimal(meals.get("avg_protein_g")),
                (int) number(steps.get("step_days")),
                decimal(steps.get("avg_steps")),
                coolingTargets(user));
    }

    /** Targets applied recently, so a review cannot walk the same number every day. */
    private Set<String> coolingTargets(UUID user) {
        Set<String> targets = new LinkedHashSet<>();
        Instant now = Instant.now();
        for (Map<String, Object> row : jdbc.queryForList(
                "select changes, decided_at from coach_adaptations where user_id=CAST(? AS uuid)"
                        + " and status='applied' and decided_at is not null"
                        + " and decided_at >= now() - interval '" + STEP_COOLDOWN_DAYS + " days'", user)) {
            long days = ChronoUnit.DAYS.between(toInstant(row.get("decided_at")), now);
            for (Map<String, Object> change : asMapList(row.get("changes"))) {
                String target = string(change.get("target"));
                if (target == null) continue;
                boolean recent = days <= COOLDOWN_DAYS;
                boolean stepStillRecent = "step_target".equals(target) && days <= STEP_COOLDOWN_DAYS;
                if (recent || stepStillRecent) targets.add(target);
            }
        }
        return targets;
    }

    // ------------------------------------------------------------------ views & persistence

    private Map<String, Object> pending(UUID user) {
        Map<String, Object> row = pendingRow(user);
        return row == null ? null : proposalView(row);
    }

    private Map<String, Object> pendingRow(UUID user) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from coach_adaptations where user_id=CAST(? AS uuid) and status='pending'", user);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Map<String, Object> ownedForUpdate(UUID user, UUID id) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from coach_adaptations where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)"
                        + " for update", id, user);
        if (rows.isEmpty()) throw new NoSuchElementException("Proposal not found");
        return rows.get(0);
    }

    private void requirePending(Map<String, Object> row) {
        String status = string(row.get("status"));
        if (!"pending".equals(status)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "applied".equals(status) ? "This proposal was already applied"
                            : "This proposal was already dismissed");
        }
    }

    private Map<String, Object> row(UUID id, UUID user) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from coach_adaptations where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)", id, user);
        if (rows.isEmpty()) throw new NoSuchElementException("Proposal not found");
        return rows.get(0);
    }

    private Map<String, Object> proposalView(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", row.get("id"));
        out.put("status", row.get("status"));
        out.put("window_days", row.get("window_days"));
        out.put("changes", read(row.get("changes")));
        out.put("basis", read(row.get("basis")));
        out.put("gaps", read(row.get("gaps")));
        out.put("applied_values", read(row.get("applied_values")));
        out.put("created_at", String.valueOf(row.get("created_at")));
        out.put("decided_at", row.get("decided_at") == null ? null : String.valueOf(row.get("decided_at")));
        return out;
    }

    private List<Map<String, Object>> changes(Map<String, Object> row) {
        return asMapList(row.get("changes"));
    }

    private Map<String, Object> profile(UUID user) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select " + TARGET_COLUMNS + " from fitness_profile where user_id=CAST(? AS uuid)", user);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Map<String, Object> profileForUpdate(UUID user) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select " + TARGET_COLUMNS + " from fitness_profile where user_id=CAST(? AS uuid) for update", user);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Map<String, Object> one(String sql, Object... args) {
        List<Map<String, Object>> rows = jdbc.queryForList(sql, args);
        return rows.isEmpty() ? Map.of() : rows.get(0);
    }

    private static ResponseStatusException invalidProposal() {
        return new ResponseStatusException(HttpStatus.CONFLICT,
                "This proposal is no longer valid. Review your targets again.");
    }

    private String write(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (Exception e) {
            throw new IllegalStateException("adaptation serialization failed", e);
        }
    }

    /** jsonb arrives as a Map through some drivers and as text/PGobject through others. */
    private Object read(Object value) {
        if (value == null) return null;
        if (value instanceof Map<?, ?> || value instanceof List<?>) return value;
        try {
            return mapper.readValue(String.valueOf(value), Object.class);
        } catch (Exception e) {
            return null;
        }
    }

    private List<Map<String, Object>> asMapList(Object value) {
        Object parsed = read(value);
        if (!(parsed instanceof List<?> list)) return List.of();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object item : list) {
            if (item instanceof Map<?, ?> map) {
                Map<String, Object> typed = new LinkedHashMap<>();
                for (Map.Entry<?, ?> entry : map.entrySet()) {
                    typed.put(String.valueOf(entry.getKey()), entry.getValue());
                }
                out.add(typed);
            }
        }
        return out;
    }

    private static long ageDays(Map<String, Object> row) {
        Object created = row.get("created_at");
        if (created == null) return 0;
        return Math.max(0, ChronoUnit.DAYS.between(toInstant(created), Instant.now()));
    }

    private static Instant toInstant(Object value) {
        if (value instanceof Timestamp ts) return ts.toInstant();
        if (value instanceof java.time.OffsetDateTime odt) return odt.toInstant();
        if (value instanceof java.time.LocalDateTime ldt) return ldt.toInstant(java.time.ZoneOffset.UTC);
        if (value instanceof java.util.Date date) return date.toInstant();
        try {
            return Instant.parse(String.valueOf(value));
        } catch (RuntimeException e) {
            return Instant.EPOCH;
        }
    }

    private static LocalDate toLocalDate(Object value) {
        if (value instanceof LocalDate date) return date;
        if (value instanceof java.sql.Date date) return date.toLocalDate();
        return LocalDate.parse(String.valueOf(value));
    }

    private static String string(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private static Integer integer(Object value) {
        if (value == null) return null;
        if (value instanceof Number n) return n.intValue();
        try {
            return (int) Math.round(Double.parseDouble(String.valueOf(value)));
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static double decimal(Object value) {
        if (value == null) return 0;
        if (value instanceof Number n) return n.doubleValue();
        try {
            return Double.parseDouble(String.valueOf(value));
        } catch (RuntimeException e) {
            return 0;
        }
    }

    private static long number(Object value) {
        if (value == null) return 0;
        return value instanceof Number n ? n.longValue() : 0;
    }
}
