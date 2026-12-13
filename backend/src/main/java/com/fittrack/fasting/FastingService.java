package com.fittrack.fasting;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.UUID;

/**
 * Intermittent-fasting periods, owner-scoped.
 *
 * <p>Invariants are enforced here and in the schema together: one running fast per
 * account (partial unique index), target within 1–72 hours, and no end before the
 * start. Client-supplied timestamps are allowed only inside a sane window (never
 * in the future, never more than 7 days in the past) so an offline-started fast
 * reconciles without letting a bad clock fabricate a week-long fast.
 */
@Service
public class FastingService {

    private static final int DEFAULT_TARGET_HOURS = 16;
    private static final int MAX_LIST = 60;
    private static final Duration MAX_PAST = Duration.ofDays(7);
    private static final Duration FUTURE_TOLERANCE = Duration.ofMinutes(5);

    private final JdbcTemplate jdbc;

    public FastingService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<Map<String, Object>> list(UUID user) {
        return jdbc.queryForList(
                        "select * from fasting_periods where user_id=CAST(? AS uuid)"
                                + " order by started_at desc, id asc limit " + MAX_LIST, user)
                .stream().map(this::view).toList();
    }

    @Transactional
    public Map<String, Object> start(UUID user, Integer targetHours, Instant startedAt) {
        int target = targetHours == null ? DEFAULT_TARGET_HOURS : targetHours;
        if (target < 1 || target > 72) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "target_hours must be between 1 and 72");
        }
        Instant start = saneTimestamp(startedAt, Instant.now());
        Integer active = jdbc.queryForObject(
                "select count(*) from fasting_periods where user_id=CAST(? AS uuid) and ended_at is null",
                Integer.class, user);
        if (active != null && active > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "A fast is already running");
        }
        UUID id = UUID.randomUUID();
        jdbc.update("insert into fasting_periods(id,user_id,started_at,target_hours) values (CAST(? AS uuid),CAST(? AS uuid),?,?)",
                id, user, Timestamp.from(start), target);
        return view(jdbc.queryForList("select * from fasting_periods where id=CAST(? AS uuid)", id).get(0));
    }

    @Transactional
    public Map<String, Object> end(UUID user, UUID id, Instant endedAt) {
        Map<String, Object> current = owned(user, id);
        if (current.get("ended_at") != null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This fast has already ended");
        }
        Instant started = toInstant(current.get("started_at"));
        Instant end = saneTimestamp(endedAt, Instant.now());
        if (!end.isAfter(started)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "ended_at must be after started_at");
        }
        jdbc.update("update fasting_periods set ended_at=?, updated_at=now()"
                        + " where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)",
                Timestamp.from(end), id, user);
        return view(jdbc.queryForList("select * from fasting_periods where id=CAST(? AS uuid)", id).get(0));
    }

    @Transactional
    public Map<String, Object> delete(UUID user, UUID id) {
        int removed = jdbc.update("delete from fasting_periods where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)", id, user);
        if (removed == 0) throw new NoSuchElementException("Fasting period not found");
        return Map.of("deleted", true);
    }

    private Map<String, Object> owned(UUID user, UUID id) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from fasting_periods where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)", id, user);
        if (rows.isEmpty()) throw new NoSuchElementException("Fasting period not found");
        return rows.get(0);
    }

    private Map<String, Object> view(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", String.valueOf(row.get("id")));
        Instant started = toInstant(row.get("started_at"));
        Instant ended = row.get("ended_at") == null ? null : toInstant(row.get("ended_at"));
        out.put("started_at", started == null ? null : started.toString());
        out.put("ended_at", ended == null ? null : ended.toString());
        out.put("target_hours", row.get("target_hours"));
        long minutes = started == null ? 0
                : Duration.between(started, ended == null ? Instant.now() : ended).toMinutes();
        out.put("duration_minutes", minutes);
        out.put("running", ended == null);
        return out;
    }

    private Instant saneTimestamp(Instant candidate, Instant now) {
        if (candidate == null) return now;
        if (candidate.isAfter(now.plus(FUTURE_TOLERANCE))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "timestamp must not be in the future");
        }
        if (candidate.isBefore(now.minus(MAX_PAST))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "timestamp is too far in the past");
        }
        return candidate;
    }

    private static Instant toInstant(Object value) {
        if (value == null) return null;
        if (value instanceof Timestamp ts) return ts.toInstant();
        if (value instanceof java.time.OffsetDateTime odt) return odt.toInstant();
        if (value instanceof Instant instant) return instant;
        return Instant.parse(String.valueOf(value));
    }
}
