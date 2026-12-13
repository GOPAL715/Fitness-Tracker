package com.fittrack.activity;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fittrack.activity.ActivityDtos.CreateActivityRequest;
import com.fittrack.activity.ActivityDtos.TrackPoint;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.UUID;

/**
 * GPS outdoor tracks, owner-scoped.
 *
 * <p>The server recomputes distance from the submitted points (haversine) rather
 * than trusting a client figure, and validates the track shape: lat/lng ranges,
 * monotonic timestamps inside the recording window, and the point cap from the
 * migration contract. Points are stored verbatim as jsonb for route rendering.
 */
@Service
public class ActivityService {

    private static final Set<String> TYPES = Set.of("run", "walk", "cycle", "hike", "other");
    private static final int MAX_LIST = 50;
    private static final double EARTH_RADIUS_M = 6_371_000.0;

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    public ActivityService(JdbcTemplate jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    public List<Map<String, Object>> list(UUID user) {
        return jdbc.query(
                        "select id, activity_type, title, started_at, ended_at, distance_m,"
                                + " jsonb_array_length(points) as point_count, created_at"
                                + " from activity_tracks where user_id=CAST(? AS uuid)"
                                + " order by started_at desc, id asc limit " + MAX_LIST,
                        (rs, rowNum) -> summary(rs.getObject("id", UUID.class), rs.getString("activity_type"),
                                rs.getString("title"), rs.getTimestamp("started_at"), rs.getTimestamp("ended_at"),
                                rs.getInt("distance_m"), rs.getInt("point_count")),
                        user);
    }

    public Map<String, Object> get(UUID user, UUID id) {
        Map<String, Object> row = owned(user, id);
        Map<String, Object> out = summary(id, String.valueOf(row.get("activity_type")),
                row.get("title") == null ? null : String.valueOf(row.get("title")),
                toTimestamp(row.get("started_at")), toTimestamp(row.get("ended_at")),
                ((Number) row.get("distance_m")).intValue(), pointCount(row));
        out.put("points", parsePoints(row.get("points")));
        return out;
    }

    @Transactional
    public Map<String, Object> create(UUID user, CreateActivityRequest body) {
        String type = body.activityType() == null ? "" : body.activityType().trim().toLowerCase();
        if (!TYPES.contains(type)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "activity_type must be one of " + TYPES);
        }
        if (body.endedAt().isBefore(body.startedAt())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "ended_at must not be before started_at");
        }
        validatePoints(body);
        long distance = Math.round(trackDistanceMeters(body.points()));
        UUID id = UUID.randomUUID();
        String pointsJson;
        try {
            pointsJson = mapper.writeValueAsString(body.points());
        } catch (Exception e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "points could not be stored");
        }
        jdbc.update("insert into activity_tracks(id,user_id,activity_type,title,started_at,ended_at,distance_m,points)"
                        + " values (CAST(? AS uuid),CAST(? AS uuid),?,?,CAST(? AS timestamp),CAST(? AS timestamp),?,CAST(? AS jsonb))",
                id, user, type, cleanTitle(body.title()),
                Timestamp.from(body.startedAt()), Timestamp.from(body.endedAt()), distance, pointsJson);
        return get(user, id);
    }

    @Transactional
    public Map<String, Object> delete(UUID user, UUID id) {
        int removed = jdbc.update("delete from activity_tracks where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)", id, user);
        if (removed == 0) throw new NoSuchElementException("Activity not found");
        return Map.of("deleted", true);
    }

    private void validatePoints(CreateActivityRequest body) {
        long windowStart = body.startedAt().getEpochSecond() - 5;
        long windowEnd = body.endedAt().getEpochSecond() + 5;
        long previous = Long.MIN_VALUE;
        for (TrackPoint p : body.points()) {
            if (p.lat() < -90 || p.lat() > 90 || p.lng() < -180 || p.lng() > 180) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "point coordinates out of range");
            }
            if (p.t() < previous) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "point timestamps must not go backwards");
            }
            if (p.t() < windowStart || p.t() > windowEnd) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "point timestamp outside the recording window");
            }
            previous = p.t();
        }
    }

    /** Haversine distance over consecutive points, in metres. */
    static double trackDistanceMeters(List<TrackPoint> points) {
        double total = 0;
        for (int i = 1; i < points.size(); i++) {
            TrackPoint a = points.get(i - 1);
            TrackPoint b = points.get(i);
            double dLat = Math.toRadians(b.lat() - a.lat());
            double dLng = Math.toRadians(b.lng() - a.lng());
            double sinLat = Math.sin(dLat / 2);
            double sinLng = Math.sin(dLng / 2);
            double h = sinLat * sinLat
                    + Math.cos(Math.toRadians(a.lat())) * Math.cos(Math.toRadians(b.lat())) * sinLng * sinLng;
            total += 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
        }
        return total;
    }

    private Map<String, Object> owned(UUID user, UUID id) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from activity_tracks where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)", id, user);
        if (rows.isEmpty()) throw new NoSuchElementException("Activity not found");
        return rows.get(0);
    }

    private Map<String, Object> summary(UUID id, String type, String title, Timestamp started,
                                        Timestamp ended, int distanceM, int pointCount) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", String.valueOf(id));
        out.put("activity_type", type);
        out.put("title", title);
        Instant start = started.toInstant();
        Instant end = ended.toInstant();
        out.put("started_at", start.toString());
        out.put("ended_at", end.toString());
        out.put("duration_seconds", end.getEpochSecond() - start.getEpochSecond());
        out.put("distance_m", distanceM);
        out.put("point_count", pointCount);
        return out;
    }

    private int pointCount(Map<String, Object> row) {
        Object points = parsePoints(row.get("points"));
        return points instanceof List<?> list ? list.size() : 0;
    }

    private Object parsePoints(Object raw) {
        if (raw == null) return List.of();
        try {
            return mapper.readValue(String.valueOf(raw), new TypeReference<List<Map<String, Object>>>() {});
        } catch (Exception e) {
            return List.of();
        }
    }

    private static Timestamp toTimestamp(Object value) {
        if (value instanceof Timestamp ts) return ts;
        if (value instanceof java.time.OffsetDateTime odt) return Timestamp.from(odt.toInstant());
        return Timestamp.from(Instant.parse(String.valueOf(value)));
    }

    private static String cleanTitle(String title) {
        if (title == null) return null;
        String cleaned = title.trim();
        return cleaned.isEmpty() ? null : cleaned;
    }
}
