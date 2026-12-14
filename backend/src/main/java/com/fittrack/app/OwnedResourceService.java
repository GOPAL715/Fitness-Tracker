package com.fittrack.app;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.util.*;
import java.util.stream.Collectors;

/** Database-backed CRUD with a fixed, audited set of writable columns. */
@Service
public class OwnedResourceService {
    private final NamedParameterJdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final com.fittrack.nutrition.NutritionCalculator nutrition;
    private final Clock clock;
    public OwnedResourceService(NamedParameterJdbcTemplate jdbc, ObjectMapper mapper,
                                com.fittrack.nutrition.NutritionCalculator nutrition, Clock clock) {
        this.jdbc = jdbc; this.mapper = mapper; this.nutrition = nutrition; this.clock = clock;
    }

    private enum Scope { USER, CATALOG, SERVER_OWNED, WORKOUT_EXERCISE, EXERCISE_SET, TEMPLATE_EXERCISE, MEAL_ITEM, SCAN_ITEM, HABIT_LOG }
    /**
     * A resource definition.
     *
     * <p>{@code readSource} is the relation reads use. It differs from {@code table} only for the two
     * health metrics, which read through a canonical view so a day holding both a manual and a
     * provider row still yields one row. Writes always use {@code table}, because a view cannot
     * receive an INSERT.
     *
     * <p><strong>{@code columns} and {@code readColumns} are deliberately separate (Phase 15).</strong>
     * {@code columns} is the client <em>write</em> allowlist, enforced in
     * {@link #values(Spec, Map, boolean)}. {@code readColumns} names columns a client may additionally
     * <em>read</em> on this resource but must never write.
     *
     * <p>Reads issue {@code SELECT t.*}, so a read column is returned whether or not it is listed
     * here; the read list therefore documents the intended surface rather than enforcing it. That
     * distinction is the whole point: adding a server-owned column to {@code columns} would open a
     * write path, whereas adding it here cannot. {@code next_occurrence_at} and {@code delivery_status}
     * are the reason - both are computed and written by the reminder scheduler, and a client able to
     * set them could mark its own reminder delivered or move its schedule.
     */
    private record Spec(String table, Scope scope, Set<String> columns, boolean singleton,
                        String readSource, Set<String> readColumns) {
        Spec(String table, Scope scope, Set<String> columns, boolean singleton) {
            this(table, scope, columns, singleton, table, Set.of());
        }
        Spec(String table, Scope scope, Set<String> columns, boolean singleton, String readSource) {
            this(table, scope, columns, singleton, readSource, Set.of());
        }
        Spec {
            columns = Set.copyOf(columns);
            readColumns = Set.copyOf(readColumns);
        }
    }
    private static final String USER_ID = "user_id";
    private static final String ID = "id";
    private static Set<String> columns(String value) { return Set.of(value.split(",")); }
    private static Spec owned(String table, String cols) { return new Spec(table, Scope.USER, columns(cols), false); }
    /**
     * A user-owned resource that reads through a canonical view and writes to its base table.
     *
     * <p>Used for the health metrics so the app shows one value per day while a manual edit still
     * lands on the manual row rather than on device-imported data.
     */
    private static Spec canonicalView(String view, String table, String cols) {
        return new Spec(table, Scope.USER, columns(cols), false, view);
    }

    private static Spec catalog(String table, String cols) { return new Spec(table, Scope.CATALOG, columns(cols), false); }
    private static Spec child(String table, Scope scope, String cols) { return new Spec(table, scope, columns(cols), false); }
    /** Readable and deletable through the generic API, but never writable. */
    private static Spec readOnly(String table, String cols) { return new Spec(table, Scope.SERVER_OWNED, columns(cols), false); }
    private static Spec profile() { return new Spec("fitness_profile", Scope.USER, columns("display_name,goal,fitness_level,equipment,limitations,activity_target,weekly_minutes,sleep_target_hours,step_target,calorie_target,protein_target_g,water_target_oz,target_weight_lb,units,leaderboard_opt_in"), true); }

    /**
     * Child scopes whose table also stores {@code user_id} on the child row.
     *
     * <p>Ownership is normally established by joining through the parent, and these tables carry no
     * owner column of their own. {@code habit_logs} is the exception: it has a NOT NULL
     * {@code user_id} alongside its parent, so the row cannot be inserted unless that column is
     * supplied from the authenticated caller.
     */
    private static final Set<Scope> OWNER_CARRYING_CHILD_SCOPES = Set.of(Scope.HABIT_LOG);

    /**
     * Inclusive lower/upper bound for a single numeric column. A null bound means unbounded on that
     * side, and {@code exclusive} turns the minimum into a strict "greater than" check.
     */
    private record Bound(java.math.BigDecimal min, boolean exclusive, java.math.BigDecimal max) {
        static Bound atLeast(long min) { return new Bound(java.math.BigDecimal.valueOf(min), false, null); }
        static Bound between(long min, long max) { return new Bound(java.math.BigDecimal.valueOf(min), false, java.math.BigDecimal.valueOf(max)); }
        static Bound above(long min) { return new Bound(java.math.BigDecimal.valueOf(min), true, null); }
    }

    /**
     * Server-side range checks, keyed by table then column.
     *
     * <p>HTML {@code min}/{@code max} attributes are client hints a direct API caller ignores, so the
     * bounds that actually protect the data live here. Only the fitness profile is constrained today;
     * the other owned resources keep their existing permissive behaviour.
     */
    private static final Map<String, Map<String, Bound>> BOUNDS = Map.of(
            "fitness_profile", Map.of(
                    "activity_target", Bound.between(1, 14),
                    "weekly_minutes", Bound.atLeast(30),
                    "step_target", Bound.above(0),
                    "calorie_target", Bound.atLeast(0),
                    "protein_target_g", Bound.atLeast(0),
                    "water_target_oz", Bound.atLeast(0),
                    "sleep_target_hours", Bound.between(0, 24)),
            // Sets are created only through the composite endpoint, which validates its own DTO, so
            // there is no generic write path here to bound. Quick-logged workouts are not.
            "workouts", Map.of(
                    "duration_minutes", Bound.between(0, 1440),
                    "calories_burned", Bound.atLeast(0),
                    "perceived_effort", Bound.between(1, 10),
                    "distance_miles", Bound.atLeast(0)),
            // Phase 8: the portion weight is the only nutrition input a client supplies, and it is
            // bounded here exactly as the composite endpoint's DTO bounds it. Without this the generic
            // path accepted a negative or zero weight, and a negative portion produced a negative
            // calorie count. The macro columns themselves are no longer writable at all.
            "meal_items", Map.of(
                    "grams", Bound.between(1, 5000),
                    "quantity", Bound.between(0, 1000)));

    /**
     * Columns stored as a comma-separated string but exposed as an array in the JSON contract,
     * keyed by table then column.
     *
     * <p>The exercise catalog is the case that matters: {@code secondary_muscles} is text in
     * PostgreSQL, while the declared type is {@code string[]}. Normalising on read keeps the stored
     * format and the database column unchanged, and makes every read of the resource agree.
     *
     * <p>The splitting itself is shared with {@link AppDataService#splitCsv(Object)}, so the list and
     * detail endpoints cannot drift apart from the app-data read.
     */
    private static final Map<String, List<String>> LIST_COLUMNS = Map.of(
            "exercises", List.of("secondary_muscles"));

    /**
     * The goal statuses the product actually uses.
     *
     * <p>Not invented here: the Goals screen filters on exactly these two literals and writes exactly
     * these two, so anything else is a client bug rather than a state the application can render.
     */
    private static final Set<String> GOAL_STATUSES = Set.of("active", "achieved");

    /**
     * Writable columns holding a PostgreSQL {@code time} (no zone, no date).
     *
     * <p>These are named explicitly rather than matched by a suffix. The previous rule keyed on
     * {@code endsWith("_time")}, which matched {@code scheduled_time} but not
     * {@code quiet_hours_start} or {@code quiet_hours_end}: those two end in {@code _start} and
     * {@code _end}, so they fell through the conversion untouched and the raw request string was
     * bound to the column. PostgreSQL rejects a varchar argument for a {@code time} column as a
     * grammar error, which the generic handler reported as an opaque 500. The reminder form on the
     * Habits screen sends exactly these two values, so quiet hours were unreachable through the API.
     *
     * <p>A suffix rule would have re-appeared the same gap for any future {@code _start}/{@code _end}
     * time column, so the set is the contract. Adding a time column to a Spec means adding it here
     * in the same change, which is why this sits next to the other per-column declarations.
     */
    private static final Set<String> TIME_COLUMNS = Set.of(
            "scheduled_time", "quiet_hours_start", "quiet_hours_end");

    /**
     * Writable columns holding a PostgreSQL {@code timestamptz}.
     *
     * <p>Same reason as {@link #TIME_COLUMNS}: an ISO-8601 string bound straight to a
     * {@code timestamptz} column is a driver-level type mismatch, not a client error, so it escaped
     * as a 500. These two are the only client-writable instant columns; {@code created_at} is
     * server-generated everywhere, and the composite session endpoint deliberately stamps
     * {@code started_at} itself, so nothing here changes that behaviour.
     */
    private static final Set<String> TIMESTAMP_COLUMNS = Set.of(
            "started_at", "completed_at");

    /**
     * The goal types the product offers, taken from the client's own list so the two cannot drift.
     */
    private static final Set<String> GOAL_TYPES = Set.of("Lose Weight", "Build Muscle", "Build Strength",
            "Improve Endurance", "Improve Fitness", "Maintain Weight", "Increase Steps", "Improve Sleep",
            "Improve Nutrition", "Custom");

    /** Upper bound on any list result, so no endpoint can return an unbounded set. */
    static final int MAX_PAGE = 500;

    private static final Map<String, Spec> SPECS = Map.ofEntries(
        Map.entry("profile", profile()), Map.entry("fitness-profile", profile()),
        Map.entry("daily-metrics", canonicalView("v_daily_metrics_canonical", "daily_metrics", "metric_date,steps,sleep_hours,calories_burned,water_oz,resting_heart_rate,readiness,hrv,active_minutes,stress_level")),
        Map.entry("body-metrics", canonicalView("v_body_metrics_canonical", "body_metrics", "metric_date,weight_lb,body_fat_pct,waist_in,chest_in,arm_in,thigh_in")),
        Map.entry("workouts", owned("workouts", "title,workout_type,duration_minutes,calories_burned,intensity,workout_date,completed,notes,perceived_effort,distance_miles")),
        Map.entry("workout-sessions", owned("workout_sessions", "title,workout_type,started_at,completed_at,duration_minutes,notes,perceived_effort,completed")),
        Map.entry("workout-templates", owned("workout_templates", "name,description,workout_type,estimated_minutes,is_favorite")),
        Map.entry("plan-sessions", owned("plan_sessions", "day_index,title,workout_type,intensity,duration_minutes,completed")),
        Map.entry("personal-records", owned("personal_records", "exercise,record_value,unit,achieved_date,previous_value")),
        Map.entry("goals", owned("goals", "goal_type,title,description,start_value,target_value,current_value,unit,start_date,target_date,status")),
        // Phase 8: the nutrition macro columns are server-derived and are no longer writable here.
        // Totals come from the food catalog and the portion weight through NutritionCalculator, so
        // accepting them from a request body would let a caller state any calorie count they liked.
        // The meal's own descriptive fields stay writable, and its row is recomputed after a write.
        Map.entry("meals", owned("meals", "meal_date,meal_type,name,source")),
        // Phase 8: image_path is server-controlled. It names the stored object the scanner created,
        // and allowing a client to write it would let it point at another key; status, model and
        // error are equally server-owned. Scans are read and deleted through /api/v1/food-scans,
        // where deletion also removes the stored object.
        Map.entry("food-scans", readOnly("food_scans", "meal_id,status,model,image_path,error")),
        Map.entry("ai-usage", owned("ai_usage", "feature,model,input_tokens,output_tokens,success,estimated_cost")),
        Map.entry("habits", owned("habits", "name,description,icon,target_per_week,color,active")),
        Map.entry("habit-logs", child("habit_logs", Scope.HABIT_LOG, "habit_id,log_date,completed")),
        // Phase 15: timezone and recurrence are user-settable scheduling inputs. Delivery state
        // (delivery_status, delivery_attempts, last_error, last_delivered_at, next_occurrence_at)
        // is deliberately absent so it stays server-controlled.
        Map.entry("reminders", new Spec("reminders", Scope.USER,
                columns("type,title,message,scheduled_time,days_of_week,enabled,quiet_hours_start,quiet_hours_end,timezone,recurrence"),
                false, "reminders",
                // Read-only, and deliberately absent from the write allowlist above. The reminder
                // detail view reads both; nothing a client sends may set either. Phase 15.
                columns("next_occurrence_at,delivery_status"))),
        Map.entry("health-devices", owned("health_devices", "device_name,device_type,status,last_sync")),
        Map.entry("coach-notifications", owned("coach_notifications", "title,message,kind,is_read")),
        Map.entry("exercises", catalog("exercises", "name,description,muscle_group,secondary_muscles,equipment,difficulty,instructions,is_compound,video_url")),
        Map.entry("foods", catalog("foods", "name,category,serving_size,serving_unit,calories,protein_g,carbs_g,fat_g,fiber_g,sugar_g,sodium_mg,vitamin_c_mg,calcium_mg,iron_mg,potassium_mg,vitamin_a_ug,source,barcode")),
        Map.entry("workout-exercises", child("workout_exercises", Scope.WORKOUT_EXERCISE, "workout_session_id,exercise_id,order_index,notes")),
        Map.entry("exercise-sets", child("exercise_sets", Scope.EXERCISE_SET, "workout_exercise_id,set_number,reps,weight,weight_unit,duration_seconds,distance,distance_unit,rpe,completed")),
        Map.entry("workout-template-exercises", child("workout_template_exercises", Scope.TEMPLATE_EXERCISE, "template_id,exercise_id,order_index,target_sets,target_reps,target_weight")),
        Map.entry("meal-items", child("meal_items", Scope.MEAL_ITEM, "meal_id,food_id,food_name,quantity,grams,source")),
        Map.entry("food-scan-items", child("food_scan_items", Scope.SCAN_ITEM, "scan_id,food_id,food_name,estimated_grams,confirmed_grams,confidence,calories,protein_g,carbs_g,fat_g,fiber_g,sugar_g,sodium_mg,user_edited"))
    );

    public List<Map<String, Object>> list(String resource, String user) {
        Spec spec = require(resource);
        var params = new MapSqlParameterSource();
        String predicate = "";
        if (spec.scope() == Scope.USER || spec.scope() == Scope.SERVER_OWNED) {
            params.addValue("uid", uuid(user, "user id"));
            predicate = " WHERE t." + USER_ID + "=:uid";
        } else if ("foods".equals(spec.table())) {
            // The one catalog table that also carries private rows (V24 user-owned foods):
            // shared rows plus the caller's own, never another user's.
            params.addValue("uid", uuid(user, "user id"));
            predicate = " WHERE (t.user_id IS NULL OR t.user_id=:uid)";
        } else if (spec.scope() != Scope.CATALOG) {
            params.addValue("uid", uuid(user, "user id"));
            predicate = childJoin(spec.scope()) + "t.id=t.id";
        }
        return jdbc.queryForList("SELECT t.* FROM " + spec.readSource() + " t" + predicate + " ORDER BY t.id DESC LIMIT " + MAX_PAGE, params)
                .stream().map(row -> listColumns(spec, row)).toList();
    }

    public Map<String, Object> get(String resource, String id, String user) { return one(resource, id, user); }

    private Map<String, Object> one(String resource, String id, String user) {
        Spec spec = require(resource);
        UUID resourceId = uuid(id, "resource id");
        var params = new MapSqlParameterSource("id", resourceId);
        String predicate;
        if (spec.scope() == Scope.USER || spec.scope() == Scope.SERVER_OWNED) {
            params.addValue("uid", uuid(user, "user id"));
            predicate = " WHERE t." + USER_ID + "=:uid AND t.id=:id";
        } else if ("foods".equals(spec.table())) {
            params.addValue("uid", uuid(user, "user id"));
            predicate = " WHERE t.id=:id AND (t.user_id IS NULL OR t.user_id=:uid)";
        } else if (spec.scope() == Scope.CATALOG) {
            predicate = " WHERE t.id=:id";
        } else {
            params.addValue("uid", uuid(user, "user id"));
            predicate = childJoin(spec.scope()) + "t.id=:id";
        }
        return jdbc.queryForList("SELECT t.* FROM " + spec.readSource() + " t" + predicate + " LIMIT " + MAX_PAGE, params)
            .stream().findFirst().map(row -> listColumns(spec, row))
            .orElseThrow(() -> new NoSuchElementException("Resource not found"));
    }

    /**
     * Replaces any declared list column with its split form, so every read of a resource returns the
     * same shape regardless of which endpoint served it.
     *
     * <p>The row is copied rather than mutated, so the caller's map and the read-only result stay
     * independent. Resources with no declared list columns are returned untouched, which is why this
     * is safe to apply to every resource.
     */
    private static Map<String, Object> listColumns(Spec spec, Map<String, Object> row) {
        List<String> columns = LIST_COLUMNS.get(spec.table());
        if (columns == null) return row;
        Map<String, Object> copy = new LinkedHashMap<>(row);
        for (String column : columns) {
            if (copy.containsKey(column)) copy.put(column, AppDataService.splitCsv(copy.get(column)));
        }
        return copy;
    }

    /** The caller's existing row for a singleton resource, or null when there is none. */
    private Map<String, Object> existingForUser(Spec spec, String user) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT * FROM " + spec.table() + " WHERE " + USER_ID + "=:uid LIMIT 1",
                new MapSqlParameterSource("uid", uuid(user, "user id")));
        return rows.isEmpty() ? null : rows.get(0);
    }

    /**
     * Enforces the structural contract of the resources whose shapes the client depends on.
     *
     * <p>Only rules the product already defines are applied: a goal needs a title, must use one of the
     * two statuses the Goals screen renders, and needs a start and target that actually differ. Numeric
     * magnitudes are deliberately not bounded, because the product never defines a range for a goal.
     *
     * <p>Body metrics are validated here rather than left to the database, so a malformed date or a
     * non-positive weight is a 400 rather than an opaque 500 from a check constraint.
     */
    private static void checkContract(Spec spec, Map<String, Object> values, boolean creating) {
        if ("goals".equals(spec.table())) {
            // Only on create: an update is a partial patch, so a caller changing just the progress
            // or status does not have to resend the title.
            if (creating) requireNonBlank(values, "title");
            if (values.containsKey("status") && values.get("status") != null
                    && !GOAL_STATUSES.contains(String.valueOf(values.get("status")))) {
                throw new IllegalArgumentException("status must be one of " + String.join(", ", GOAL_STATUSES));
            }
            if (values.containsKey("goal_type") && values.get("goal_type") != null
                    && !GOAL_TYPES.contains(String.valueOf(values.get("goal_type")))) {
                throw new IllegalArgumentException("goal_type is not a supported goal type");
            }
            if (values.containsKey("start_date") && values.containsKey("target_date")
                    && values.get("start_date") != null && values.get("target_date") != null
                    && ((LocalDate) values.get("start_date")).isAfter((LocalDate) values.get("target_date"))) {
                throw new IllegalArgumentException("start_date must not be after target_date");
            }
            // A goal with no start cannot be projected, and one that starts and ends in the same place
            // has no distance to travel; both are rejected the moment they would be persisted.
            if (creating) {
                if (values.get("start_value") == null || values.get("target_value") == null) {
                    throw new IllegalArgumentException("start_value and target_value are required");
                }
                if (new BigDecimal(values.get("start_value").toString())
                        .compareTo(new BigDecimal(values.get("target_value").toString())) == 0) {
                    throw new IllegalArgumentException("target_value must differ from start_value");
                }
            }
        }
        if ("body_metrics".equals(spec.table())) {
            if (creating && values.get("metric_date") == null) {
                throw new IllegalArgumentException("metric_date is required");
            }
            // Mirrors ck_body_metrics_weight so the client gets a 400 instead of a 500.
            if (values.get("weight_lb") != null
                    && new BigDecimal(values.get("weight_lb").toString()).signum() <= 0) {
                throw new IllegalArgumentException("weight_lb must be greater than zero");
            }
        }
        if ("personal_records".equals(spec.table())) {
            // A record without a date has no place on a calendar, and a null date used to reach the
            // UI, where it produced a literal "Invalid Date" and was sorted as the newest event. A new
            // record therefore has to carry one. Rows that predate this rule keep their null value:
            // the calendar skips them rather than inventing a day for history it does not know.
            requireNonBlank(values, "exercise");
            if (creating && values.get("achieved_date") == null) {
                throw new IllegalArgumentException("achieved_date is required");
            }
        }
        if ("habits".equals(spec.table())) {
            // A habit is only meaningful with a name, and the weekly-rate bar is computed from
            // target_per_week, so a create has to supply both. On an update they stay optional,
            // because a partial patch that only changes the colour must not have to resend them.
            if (creating) {
                requireNonBlank(values, "name");
                if (values.get("target_per_week") == null) {
                    throw new IllegalArgumentException("target_per_week is required");
                }
            } else if (values.containsKey("name")) {
                requireNonBlank(values, "name");
            }
            // target_per_week is a count of days, so it has to be a whole number of at least one.
            // No upper bound is imposed: the product has never defined a weekly maximum, and the
            // column is an int, so the database is the authority on the range.
            if (values.containsKey("target_per_week") && values.get("target_per_week") != null) {
                Object raw = values.get("target_per_week");
                java.math.BigDecimal week;
                try {
                    week = new java.math.BigDecimal(String.valueOf(raw));
                } catch (NumberFormatException e) {
                    throw new IllegalArgumentException("target_per_week must be a number");
                }
                if (week.stripTrailingZeros().scale() > 0) {
                    throw new IllegalArgumentException("target_per_week must be a whole number");
                }
                if (week.compareTo(java.math.BigDecimal.ONE) < 0) {
                    throw new IllegalArgumentException("target_per_week must be at least 1");
                }
            }
        }
        if ("habit_logs".equals(spec.table()) && values.containsKey("log_date")
                && values.get("log_date") instanceof LocalDate date) {
            // A check-in records a day that has already happened, so a clearly future date is a
            // client mistake. Past dates stay allowed, because back-filling a missed day is the
            // point of keeping a history.
            //
            // The stored value is the caller's own calendar date and is never re-derived from a
            // timestamp here. Habits carry no timezone, so the server cannot know which day the
            // caller calls "today": the furthest any real calendar is from UTC is +14:00, which
            // means a caller's local today is at most one day ahead of the server's UTC date. One
            // day of tolerance is therefore the tightest bound that never rejects a genuine
            // check-in for the day the user is living through, while still refusing dates that are
            // unambiguously in the future.
            if (date.isAfter(LocalDate.now(ZoneOffset.UTC).plusDays(1))) {
                throw new IllegalArgumentException("log_date must not be in the future");
            }
        }
    }

    private static void requireNonBlank(Map<String, Object> values, String column) {
        Object value = values.get(column);
        if (value == null || String.valueOf(value).trim().isEmpty()) {
            throw new IllegalArgumentException(column + " is required");
        }
    }

    /** The caller's existing body metric for one day, or null when they have not recorded it. */
    private Map<String, Object> existingForDate(Spec spec, UUID user, Object metricDate) {
        if (metricDate == null) return null;
        // The driver hands back java.sql.Date for a date column, so the comparison is done in SQL
        // rather than in Java; comparing a java.sql.Date to a LocalDate would never match.
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT * FROM " + spec.table() + " WHERE " + USER_ID + "=:uid AND metric_date=CAST(:d AS date)"
        + " AND provider_record_id IS NULL LIMIT 1",
                new MapSqlParameterSource("uid", user).addValue("d", metricDate));
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Map<String, Object> existingForHabitDate(Spec spec, UUID user, Object habitId, Object logDate) {
        if (habitId == null || logDate == null) return null;
        // As in existingForDate, the date comparison is done in SQL because the driver returns a
        // java.sql.Date for a date column.
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT * FROM " + spec.table() + " WHERE " + USER_ID + "=:uid AND habit_id=CAST(:h AS uuid) "
                        + "AND log_date=CAST(:d AS date) LIMIT 1",
                new MapSqlParameterSource("uid", user).addValue("h", habitId).addValue("d", logDate));
        return rows.isEmpty() ? null : rows.get(0);
    }

    /**
     * Overwrites an owned row with a full column set and returns the stored result.
     *
     * <p>Ownership is re-checked through {@code one}, so this can only ever touch the caller's own row.
     */
    private Map<String, Object> replace(Spec spec, String id, Map<String, Object> values, String user) {
        String resource = resourceName(spec);
        one(resource, id, user);
        String assignments = values.keySet().stream()
                .filter(name -> !"id".equals(name) && !USER_ID.equals(name))
                .map(name -> name + "=:" + name).collect(Collectors.joining(","));
        var params = new MapSqlParameterSource(values).addValue("id", uuid(id, "resource id"));
        jdbc.update("UPDATE " + spec.table() + " SET " + assignments + " WHERE id=:id", params);
        return one(resource, id, user);
    }

    /**
     * The API resource name for a table, used where an id-level read has to be re-checked.
     *
     * <p>Resource names are the table name with underscores turned into hyphens, which is how the
     * generic controller addresses every resource. The two tables whose name does not follow that
     * rule are mapped here rather than at each call site.
     */
    private static String resourceName(Spec spec) {
        if ("body_metrics".equals(spec.table())) return "body-metrics";
        return spec.table().replace('_', '-');
    }

    @Transactional
    public Map<String, Object> create(String resource, Map<String, Object> body, String user) {
        Spec spec = writable(require(resource));
        Map<String, Object> values = values(spec, body, true);
        if (spec.scope() == Scope.USER) values.put(USER_ID, uuid(user, "user id"));
        else {
            UUID parentId = proveParent(spec.scope(), values, user, true);
            // A child table that repeats the owner on the row itself (habit_logs) cannot be left
            // to the database default, because there is none: user_id is NOT NULL and nothing else
            // supplies it. It is stamped from the token, never from the body, so a forged user_id
            // still cannot move the row between accounts. The parent proof above has already
            // established that the caller owns the parent.
            if (OWNER_CARRYING_CHILD_SCOPES.contains(spec.scope())) values.put(USER_ID, uuid(user, "user id"));
            if (spec.scope() == Scope.HABIT_LOG) requireActiveHabit(parentId, user);
        }
        // A goal is projected from the day it started, and the client never sends that date, so an
        // absent one is stamped from the server clock rather than left null and unprojectable.
        if ("goals".equals(spec.table()) && values.get("start_date") == null) {
            values.put("start_date", LocalDate.now(ZoneOffset.UTC));
        }
        // A reminder's next occurrence is server-derived scheduling state, stamped here on the
        // write that creates the row. It previously depended on every client remembering a
        // follow-up reschedule call: the Habits-tab reminder form never made one, so those
        // reminders were stored with a null next occurrence and the scheduler's due query
        // (enabled AND next_occurrence_at IS NOT NULL) could never select them. Absent scheduling
        // fields fall back to the column defaults the calculation already mirrors (UTC, daily);
        // a create with no scheduled_time at all keeps the previous behaviour (no stamp).
        if ("reminders".equals(spec.table()) && values.get("scheduled_time") != null) {
            Instant next = nextReminderOccurrence(values);
            if (next != null) values.put("next_occurrence_at", java.sql.Timestamp.from(next));
        }
        // A singleton resource is one row per user, so creating a second one is a client error rather
        // than a unique-constraint violation. Reporting it as such keeps the 400 contract instead of
        // surfacing a 500 from the database.
        if (spec.singleton() && spec.scope() == Scope.USER && existingForUser(spec, user) != null) {
            throw new IllegalArgumentException(resource + " already exists for this account");
        }
        // A daily or body metric is one manual row per user per day, so a second measurement for
        // the same day is an update of that row rather than a conflict. Resolving it here keeps the
        // unique constraint intact without the client needing a row id it does not have, and keeps
        // a hand-entered edit away from any device-imported row for the same day.
        if ("body_metrics".equals(spec.table()) || "daily_metrics".equals(spec.table())) {
            Map<String, Object> existing = existingForDate(spec, uuid(user, "user id"), values.get("metric_date"));
            if (existing != null) {
                // Only the writable columns are carried forward; the stored row also holds columns
                // such as source and provider_record_id that this resource does not accept.
                Map<String, Object> merged = new LinkedHashMap<>();
                for (String column : spec.columns()) {
                    if (existing.containsKey(column)) merged.put(column, existing.get(column));
                }
                merged.putAll(values);
                // The driver returns the id as a UUID; the rest of the service works in strings.
                return replace(spec, String.valueOf(existing.get("id")), merged, user);
            }
        }
        // A check-in is one row per habit per day, enforced by unique(habit_id, log_date). A second
        // POST for a day that is already logged is the toggle being replayed on a stale list, not a
        // conflict the caller can act on, so it updates the existing row and returns it rather than
        // letting the constraint surface as a 500. The constraint stays authoritative: a genuinely
        // different day is a new row, and the race between two concurrent posts is still the
        // database's to reject.
        if ("habit_logs".equals(spec.table())) {
            Map<String, Object> existing = existingForHabitDate(spec, uuid(user, "user id"), values.get("habit_id"), values.get("log_date"));
            if (existing != null) {
                Map<String, Object> merged = new LinkedHashMap<>();
                for (String column : spec.columns()) {
                    if (existing.containsKey(column)) merged.put(column, existing.get(column));
                }
                merged.putAll(values);
                return replace(spec, String.valueOf(existing.get("id")), merged, user);
            }
        }
        String columns = String.join(",", values.keySet());
        String parameters = values.keySet().stream().map(name -> ":" + name).collect(Collectors.joining(","));
        Map<String, Object> inserted = jdbc.queryForMap("INSERT INTO " + spec.table() + " (" + columns + ") VALUES (" + parameters + ") RETURNING *",
            new MapSqlParameterSource(values));
        // Phase 8: a meal's macros are derived from its items, never accepted from the caller, so the
        // row is recalculated the moment it is written. Same for an item, whose own totals come from
        // the catalog and the portion weight.
        recalculateNutrition(spec, values, inserted);
        return inserted;
    }

    /**
     * Restores server authority over a meal's nutrition after a generic write.
     *
     * <p>Writes to {@code meal_items} recompute the parent meal, because that is the row whose totals
     * the product reads. A write to {@code meals} itself recomputes that meal, so a row created with
     * no macros reads as a genuine zero rather than as whatever the caller sent.
     */
    private void recalculateNutrition(Spec spec, Map<String, Object> values, Map<String, Object> written) {
        if ("meal_items".equals(spec.table())) {
            Object mealId = values.get("meal_id") != null ? values.get("meal_id") : written.get("meal_id");
            if (mealId != null) nutrition.recomputeMeal((UUID) mealId);
        } else if ("meals".equals(spec.table()) && written.get("id") != null) {
            nutrition.recomputeMeal((UUID) written.get("id"));
        }
    }

    @Transactional
    public Map<String, Object> update(String resource, String id, Map<String, Object> body, String user) {
        Spec spec = writable(require(resource));
        Map<String, Object> before = one(resource, id, user);
        Map<String, Object> values = values(spec, body, false);
        if (values.isEmpty()) return get(resource, id, user);
        if (spec.scope() != Scope.USER) proveParent(spec.scope(), values, user, false);
        String assignments = values.keySet().stream().map(name -> name + "=:" + name).collect(Collectors.joining(","));
        jdbc.update("UPDATE " + spec.table() + " SET " + assignments + " WHERE id=:id", new MapSqlParameterSource(values).addValue("id", uuid(id, "resource id")));
        // A portion weight edited on an item changes the meal's totals, so they are derived again here.
        recalculateNutrition(spec, values, Map.of("id", uuid(id, "resource id")));
        Map<String, Object> after = one(resource, id, user);
        restampReminder(spec, values, id);
        notifyGoalAchieved(spec, values, before, after, user);
        return after;
    }

    /**
     * Recomputes a reminder's next occurrence after a scheduling-relevant edit.
     *
     * <p>Server-side so the stored schedule can never drift from the stored fields, whichever
     * client made the edit — including a bare enabled toggle, which previously left a stale (or
     * never-stamped) occurrence behind. An edit that touches no scheduling input leaves the
     * stored occurrence alone. The recomputation reads the row back after the update, so fields
     * the patch did not mention contribute their stored values.
     */
    private void restampReminder(Spec spec, Map<String, Object> values, String id) {
        if (!"reminders".equals(spec.table())) return;
        boolean schedulingEdit = values.keySet().stream().anyMatch(Set.of(
                "scheduled_time", "days_of_week", "recurrence", "timezone", "enabled")::contains);
        if (!schedulingEdit) return;
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM reminders WHERE id=:id",
                new MapSqlParameterSource("id", uuid(id, "resource id")));
        Instant next = nextReminderOccurrence(row);
        if (next == null) {
            jdbc.update("UPDATE reminders SET next_occurrence_at=null WHERE id=:id",
                    new MapSqlParameterSource("id", uuid(id, "resource id")));
        } else {
            jdbc.update("UPDATE reminders SET next_occurrence_at=:next WHERE id=:id",
                    new MapSqlParameterSource("next", java.sql.Timestamp.from(next))
                            .addValue("id", uuid(id, "resource id")));
        }
    }

    /**
     * The next occurrence for a reminder row's scheduling inputs, or null when the row carries no
     * usable scheduled time. Absent recurrence/timezone mirror the column defaults (daily, UTC),
     * exactly as {@link com.fittrack.reminder.ReminderSchedule} resolves them.
     */
    private Instant nextReminderOccurrence(Map<String, Object> row) {
        LocalTime time = reminderTime(row.get("scheduled_time"));
        if (time == null) return null;
        Object days = row.get("days_of_week");
        String daysOfWeek = days instanceof Collection<?> items
                ? items.stream().map(String::valueOf).collect(Collectors.joining(","))
                : days == null ? "" : String.valueOf(days);
        return com.fittrack.reminder.ReminderSchedule.nextOccurrence(
                time, daysOfWeek,
                com.fittrack.reminder.ReminderSchedule.Recurrence.parse(
                        row.get("recurrence") == null ? null : String.valueOf(row.get("recurrence"))),
                row.get("timezone") == null ? null : String.valueOf(row.get("timezone")),
                clock.instant()).orElse(null);
    }

    /** Reads a scheduled time back off a write-bound or stored row in whichever shape it arrives. */
    private static LocalTime reminderTime(Object value) {
        if (value instanceof LocalTime local) return local;
        if (value instanceof java.sql.Time sql) return sql.toLocalTime();
        if (value instanceof java.time.OffsetTime offset) return offset.toLocalTime();
        if (value instanceof String text) {
            try { return LocalTime.parse(text.trim()); }
            catch (RuntimeException e) { return null; }
        }
        return null;
    }

    /**
     * Records a coach notification when a goal crosses into "achieved".
     *
     * <p>Only the transition notifies: re-saving an already-achieved goal (or reopening and
     * re-achieving it later, which is a new crossing) does not replay. The notification is part
     * of the same transaction as the goal update, so the two cannot disagree about whether the
     * achievement happened.
     */
    private void notifyGoalAchieved(Spec spec, Map<String, Object> values,
                                    Map<String, Object> before, Map<String, Object> after, String user) {
        if (!"goals".equals(spec.table())) return;
        if (!"achieved".equals(values.get("status"))) return;
        if ("achieved".equals(before.get("status"))) return;
        Object title = after.get("title") != null ? after.get("title") : before.get("title");
        notifyCoach(uuid(user, "user id"), "Goal achieved",
                "You reached your target for \"" + title + "\".", "goal");
    }

    /**
     * Inserts one coach notification for the signed-in user. Ids are generated here because the
     * column carries no database default.
     */
    private void notifyCoach(UUID userId, String title, String message, String kind) {
        jdbc.update("INSERT INTO coach_notifications(id,user_id,title,message,kind,is_read) "
                        + "VALUES (gen_random_uuid(),CAST(:uid AS uuid),:title,:message,:kind,false)",
                new MapSqlParameterSource()
                        .addValue("uid", userId).addValue("title", title)
                        .addValue("message", message).addValue("kind", kind));
    }

    @Transactional
    public void delete(String resource, String id, String user) {
        // The same guard as create and update: a read-only resource must not be deletable either.
        // Without it, DELETE removed shared catalog rows such as exercises and foods.
        Spec spec = writable(require(resource));
        one(resource, id, user);
        // Removing an item changes what the meal adds up to, so the parent is recalculated after the
        // delete. Deleting the meal itself cascades to its items and needs no recalculation.
        if ("meal_items".equals(spec.table())) {
            UUID mealId = jdbc.queryForObject("SELECT meal_id FROM " + spec.table() + " WHERE id=:id",
                    new MapSqlParameterSource("id", uuid(id, "resource id")), UUID.class);
            jdbc.update("DELETE FROM " + spec.table() + " WHERE id=:id",
                    new MapSqlParameterSource("id", uuid(id, "resource id")));
            if (mealId != null) nutrition.recomputeMeal(mealId);
            return;
        }
        jdbc.update("DELETE FROM " + spec.table() + " WHERE id=:id",
                new MapSqlParameterSource("id", uuid(id, "resource id")));
    }




    private String childJoin(Scope scope) {
        return switch (scope) {
            case WORKOUT_EXERCISE -> " JOIN workout_sessions p ON p.id=t.workout_session_id WHERE p.user_id=:uid AND ";
            case EXERCISE_SET -> " JOIN workout_exercises c ON c.id=t.workout_exercise_id JOIN workout_sessions p ON p.id=c.workout_session_id WHERE p.user_id=:uid AND ";
            case TEMPLATE_EXERCISE -> " JOIN workout_templates p ON p.id=t.template_id WHERE p.user_id=:uid AND ";
            case MEAL_ITEM -> " JOIN meals p ON p.id=t.meal_id WHERE p.user_id=:uid AND ";
            case SCAN_ITEM -> " JOIN food_scans p ON p.id=t.scan_id WHERE p.user_id=:uid AND ";
            case HABIT_LOG -> " JOIN habits p ON p.id=t.habit_id WHERE p.user_id=:uid AND ";
            default -> throw new IllegalStateException("Not a child scope");
        };
    }

    /**
     * Proves the caller owns the parent row a child belongs to, and returns that parent id.
     *
     * <p>The lookup is a list rather than {@code queryForObject} on purpose: that helper throws
     * {@code EmptyResultDataAccessException} when nothing matches, which the generic handler can
     * only report as a 500. A parent that is missing, or that belongs to somebody else, is an
     * ordinary ownership miss and has to read as the same 404 the caller already gets for the
     * child itself, otherwise the endpoint reports that a foreign id exists.
     *
     * <p>On an update the parent key is dropped from the patch, because the row is already
     * attached to its parent and a caller must not be able to re-point it. On a create the key is
     * kept, because the INSERT still has to carry the parent column.
     */
    private UUID proveParent(Scope scope, Map<String, Object> values, String user, boolean creating) {
        String column = switch (scope) {
            case WORKOUT_EXERCISE -> "workout_session_id";
            case EXERCISE_SET -> "workout_exercise_id";
            case TEMPLATE_EXERCISE -> "template_id";
            case MEAL_ITEM -> "meal_id";
            case SCAN_ITEM -> "scan_id";
            case HABIT_LOG -> "habit_id";
            default -> throw new IllegalArgumentException("Parent is server controlled");
        };
        Object rawId = creating ? values.get(column) : values.remove(column);
        if (rawId == null) throw new IllegalArgumentException(column + " is required");
        UUID parentId = uuid(rawId.toString(), column);
        String proof = switch (scope) {
            case WORKOUT_EXERCISE -> "SELECT 1 FROM workout_sessions WHERE id=:id AND user_id=:uid";
            case EXERCISE_SET -> "SELECT 1 FROM workout_exercises c JOIN workout_sessions p ON p.id=c.workout_session_id WHERE c.id=:id AND p.user_id=:uid";
            case TEMPLATE_EXERCISE -> "SELECT 1 FROM workout_templates WHERE id=:id AND user_id=:uid";
            case MEAL_ITEM -> "SELECT 1 FROM meals WHERE id=:id AND user_id=:uid";
            case SCAN_ITEM -> "SELECT 1 FROM food_scans WHERE id=:id AND user_id=:uid";
            case HABIT_LOG -> "SELECT 1 FROM habits WHERE id=:id AND user_id=:uid";
            default -> throw new IllegalStateException("Not a child scope");
        };
        List<Integer> found = jdbc.query(proof,
            new MapSqlParameterSource("id", parentId).addValue("uid", uuid(user, "user id")),
            (rs, n) -> rs.getInt(1));
        if (found.isEmpty()) throw new NoSuchElementException("Resource not found");
        return parentId;
    }

    /**
     * Refuses a new check-in against a habit the caller has switched off.
     *
     * <p>Only creation is gated. Logs already recorded stay readable and stay deletable, so
     * deactivating a habit pauses new check-ins without touching the history, and reactivating it
     * makes logging work again with no other change.
     */
    private void requireActiveHabit(UUID habitId, String user) {
        List<Boolean> active = jdbc.query("SELECT active FROM habits WHERE id=:id AND user_id=CAST(:uid AS uuid)",
            new MapSqlParameterSource("id", habitId).addValue("uid", uuid(user, "user id")),
            (rs, n) -> rs.getBoolean(1));
        // The parent proof above has already run, so an empty result here means the habit was
        // removed concurrently. That is the same not-found a plain read would report.
        if (active.isEmpty()) throw new NoSuchElementException("Resource not found");
        if (!Boolean.TRUE.equals(active.get(0))) throw new IllegalArgumentException("habit is not active");
    }

    private Map<String, Object> values(Spec spec, Map<String, Object> body, boolean creating) {
        if (body == null) throw new IllegalArgumentException("JSON body required");
        Map<String, Object> result = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : body.entrySet()) {
            String name = entry.getKey();
            if (USER_ID.equals(name)) throw new IllegalArgumentException("user_id is server controlled");
            if ("id".equals(name)) continue;
            // A read-only column reaching here would mean a client could write server-owned state, so
            // the rejection says so explicitly rather than looking like an unknown field.
            if (spec.readColumns().contains(name)) {
                throw new IllegalArgumentException(name + " is server controlled");
            }
            if (!spec.columns().contains(name)) throw new IllegalArgumentException("Unsupported field: " + name);
            Object value = entry.getValue();
            if (name.endsWith("_date") || name.equals("metric_date") || name.equals("achieved_date") || name.equals("log_date") || name.equals("start_date") || name.equals("target_date")) {
                if (value instanceof String text) {
                    // A malformed date is a client error, so it is reported as one rather than
                    // escaping as an internal error from the parser.
                    try {
                        value = java.time.LocalDate.parse(text);
                    } catch (java.time.format.DateTimeParseException e) {
                        throw new IllegalArgumentException(name + " must be a valid date");
                    }
                }
            } else if (!"target_reps".equals(name)
                    && (name.endsWith("_lb") || name.endsWith("_g") || name.endsWith("_value") || name.endsWith("_miles") || name.endsWith("_minutes") || name.endsWith("_calories") || name.endsWith("_steps") || name.endsWith("_oz") || name.endsWith("_hours") || name.endsWith("_reps") || name.endsWith("_weight"))) {
                // target_reps is exempt: it is a range string ("8-12") by contract, not a number,
                // despite sharing the _reps suffix with the numeric reps columns.
                if (value instanceof String text) value = new java.math.BigDecimal(text);
            } else if (name.endsWith("_completed") || name.endsWith("_active") || name.endsWith("_enabled") || name.endsWith("_read") || name.endsWith("_favorite")) {
                if (value instanceof String text) value = Boolean.valueOf(text);
            } else if (TIME_COLUMNS.contains(name)) {
                // Time columns (for example reminder scheduled_time) reject a varchar argument.
                // Parsed explicitly so a malformed value is a 400 rather than an internal error.
                if (value instanceof String text) value = time(name, text);
            } else if (TIMESTAMP_COLUMNS.contains(name)) {
                // Same reason for timestamptz columns: the string is a valid ISO-8601 instant, but
                // binding it untyped is a driver-level mismatch, not a client error.
                if (value instanceof String text) value = timestamp(name, text);
            }
            // The client sends list-shaped values (for example reminder days_of_week) as JSON
            // arrays, while the matching columns are text. Join them into the stored CSV form.
            if (value instanceof java.util.Collection<?> items) {
                value = items.stream().map(String::valueOf)
                        .collect(java.util.stream.Collectors.joining(","));
            }
            result.put(name, name.endsWith("_id") && value instanceof String text ? uuid(text, name) : value);
        }
        if (creating && result.isEmpty()) throw new IllegalArgumentException("At least one field is required");
        checkBounds(spec, result);
        checkContract(spec, result, creating);
        return result;
    }

    /**
     * Enforces the per-column numeric bounds declared in {@link #BOUNDS}.
     *
     * <p>A null value means "leave unchanged" on a partial update, so it is not checked. A non-numeric
     * value is rejected here rather than being handed to the driver, which would surface as a 500.
     */
    private void checkBounds(Spec spec, Map<String, Object> values) {
        Map<String, Bound> rules = BOUNDS.get(spec.table());
        if (rules == null) return;
        for (Map.Entry<String, Bound> rule : rules.entrySet()) {
            if (!values.containsKey(rule.getKey())) continue;
            Object raw = values.get(rule.getKey());
            if (raw == null) continue;
            java.math.BigDecimal number;
            try {
                number = raw instanceof java.math.BigDecimal decimal
                        ? decimal
                        : new java.math.BigDecimal(String.valueOf(raw));
            } catch (NumberFormatException e) {
                throw new IllegalArgumentException(rule.getKey() + " must be a number");
            }
            Bound bound = rule.getValue();
            if (bound.min() != null) {
                int below = number.compareTo(bound.min());
                if (below < 0 || (below == 0 && bound.exclusive())) {
                    throw new IllegalArgumentException(rule.getKey() + " must be "
                            + (bound.exclusive() ? "greater than " : "at least ") + bound.min().toPlainString());
                }
            }
            if (bound.max() != null && number.compareTo(bound.max()) > 0) {
                throw new IllegalArgumentException(rule.getKey() + " must be at most " + bound.max().toPlainString());
            }
        }
    }

    private Spec writable(Spec spec) {
        if (spec.scope() == Scope.CATALOG || spec.scope() == Scope.SERVER_OWNED || "ai_usage".equals(spec.table())) throw new org.springframework.security.access.AccessDeniedException("Resource is read-only");
        return spec;
    }
    private Spec require(String resource) {
        Spec spec = SPECS.get(resource);
        if (spec == null) throw new NoSuchElementException("Unknown resource");
        return spec;
    }
    private static UUID uuid(String value, String label) {
        try { return UUID.fromString(value); }
        catch (RuntimeException e) { throw new IllegalArgumentException("Invalid " + label); }
    }

    /**
     * Converts a request time-of-day into the typed value the driver binds to a {@code time} column.
     *
     * <p>Parses through {@link java.time.LocalTime} rather than {@link java.sql.Time#valueOf}, for
     * two reasons. It accepts the {@code HH:mm} the reminder form produces and {@code HH:mm:ss},
     * which is the precision the previous suffix rule allowed, so the contract is unchanged. And it
     * rejects an out-of-range value instead of normalising it: {@code Time.valueOf} reads a
     * {@code length() == 5} value as {@code HH:mm:ss} by hand, so {@code "25:00"} became
     * {@code "25:00:00"} and PostgreSQL stored that as {@code 01:00:00}, silently turning a typo into
     * a different reminder window. A malformed value is a client error, so it is reported as one
     * rather than being left to the driver to reject as a grammar error and surface as a 500.
     *
     * <p>This mirrors how NotificationPreferencesService converts the same column type for the
     * notification preferences table, so the two paths cannot disagree about what a valid time is.
     */
    private static java.sql.Time time(String column, String value) {
        try {
            return java.sql.Time.valueOf(java.time.LocalTime.parse(value.trim()));
        } catch (java.time.format.DateTimeParseException e) {
            throw new IllegalArgumentException(column + " must be a valid HH:mm time");
        }
    }

    /**
     * Converts an ISO-8601 instant into the typed value the driver binds to a {@code timestamptz}
     * column.
     *
     * <p>Timezone semantics are preserved rather than reinterpreted: a value carrying an offset is
     * converted to the instant it denotes, so the same wall clock written in two zones stores two
     * different instants exactly as the column implies. A value with no offset is read as UTC,
     * matching the {@code hibernate.jdbc.time_zone: UTC} this application is configured with, so a
     * client that omits the offset is not silently shifted by the server's own default.
     */
    private static java.sql.Timestamp timestamp(String column, String value) {
        String text = value.trim();
        try {
            return java.sql.Timestamp.from(java.time.OffsetDateTime.parse(text).toInstant());
        } catch (java.time.format.DateTimeParseException e) {
            try {
                return java.sql.Timestamp.from(
                        java.time.LocalDateTime.parse(text).toInstant(java.time.ZoneOffset.UTC));
            } catch (java.time.format.DateTimeParseException nested) {
                throw new IllegalArgumentException(column + " must be a valid ISO-8601 timestamp");
            }
        }
    }
}
