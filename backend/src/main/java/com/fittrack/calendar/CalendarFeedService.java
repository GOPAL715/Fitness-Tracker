package com.fittrack.calendar;

import com.fittrack.reminder.ReminderSchedule;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.sql.Time;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.UUID;

/**
 * ICS calendar subscription feed (item 8 of the improvement list).
 *
 * <p>The user creates one token in Profile and pastes the feed URL into Google or
 * Apple Calendar. Only the token's SHA-256 hash is stored; the raw token exists
 * solely in the response that minted it and in the user's calendar app. The feed
 * itself is public-by-token (calendar apps cannot send our JWT), so the token is
 * the credential: long (192-bit), revocable instantly, and scoped to read-only
 * calendar events in the owner's timezone.
 *
 * <p>Contents are generated on read from the same sources the app renders:
 * reminder occurrences via {@link ReminderSchedule} (the scheduler's own maths)
 * for the next 35 days, and weekly plan sessions as recurring events. Nothing is
 * denormalised, so the feed can never drift from the app.
 */
@Service
public class CalendarFeedService {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final DateTimeFormatter ICS_UTC =
            DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'").withZone(java.time.ZoneOffset.UTC);
    private static final DateTimeFormatter ICS_FLOATING =
            DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss");
    private static final int MAX_EVENTS = 200;
    private static final int HORIZON_DAYS = 35;

    private final JdbcTemplate jdbc;

    public CalendarFeedService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Mints a fresh token (replacing any existing one) and returns the raw secret once. */
    @Transactional
    public String createToken(UUID userId) {
        byte[] bytes = new byte[24];
        RANDOM.nextBytes(bytes);
        String raw = HexFormat.of().formatHex(bytes);
        jdbc.update("delete from calendar_tokens where user_id=CAST(? AS uuid)", userId);
        jdbc.update("insert into calendar_tokens(user_id,token_hash) values (CAST(? AS uuid),?)",
                userId, sha256(raw));
        return raw;
    }

    @Transactional
    public void revokeToken(UUID userId) {
        jdbc.update("delete from calendar_tokens where user_id=CAST(? AS uuid)", userId);
    }

    /** Builds the ICS document for a raw token, or throws 404-shaped NoSuchElement. */
    public String feed(String rawToken) {
        String token = rawToken.endsWith(".ics") ? rawToken.substring(0, rawToken.length() - 4) : rawToken;
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select user_id from calendar_tokens where token_hash=?", sha256(token));
        if (rows.isEmpty()) throw new NoSuchElementException("Calendar feed not found");
        UUID userId = (UUID) rows.get(0).get("user_id");
        jdbc.update("update calendar_tokens set last_used_at=now() where token_hash=?", sha256(token));

        String timezone = jdbc.queryForList(
                "select timezone from app_users where id=CAST(? AS uuid)", userId)
                .stream().map(r -> r.get("timezone")).filter(java.util.Objects::nonNull).findFirst()
                .map(String::valueOf).orElse("UTC");
        ZoneId zone = ReminderSchedule.zone(timezone);
        Instant now = Instant.now();
        StringBuilder ics = new StringBuilder();
        line(ics, "BEGIN:VCALENDAR");
        line(ics, "VERSION:2.0");
        line(ics, "PRODID:-//AI FitTrack//Calendar Feed//EN");
        line(ics, "CALSCALE:GREGORIAN");
        line(ics, "METHOD:PUBLISH");
        line(ics, "X-WR-CALNAME:AI FitTrack");
        int events = 0;
        events += reminderEvents(userId, zone, now, ics);
        events += planEvents(userId, zone, ics, MAX_EVENTS - events);
        line(ics, "END:VCALENDAR");
        return ics.toString();
    }

    private int reminderEvents(UUID userId, ZoneId zone, Instant now, StringBuilder ics) {
        List<Map<String, Object>> reminders = jdbc.queryForList(
                "select id,title,message,scheduled_time,days_of_week,recurrence,timezone from reminders"
                        + " where user_id=CAST(? AS uuid) and enabled=true", userId);
        int count = 0;
        Instant horizon = now.plusSeconds(HORIZON_DAYS * 86_400L);
        for (Map<String, Object> r : reminders) {
            if (count >= MAX_EVENTS) break;
            LocalTime time = ((Time) r.get("scheduled_time")).toLocalTime();
            ReminderSchedule.Recurrence recurrence = ReminderSchedule.Recurrence.parse(String.valueOf(r.get("recurrence")));
            Instant from = now;
            // ONCE reminders contribute their single next occurrence; recurring ones
            // are expanded occurrence-by-occurrence inside the horizon.
            for (int i = 0; i < 40; i++) {
                var next = ReminderSchedule.nextOccurrence(time, String.valueOf(r.get("days_of_week")),
                        recurrence, String.valueOf(r.get("timezone")), from);
                if (next.isEmpty() || next.get().isAfter(horizon)) break;
                Instant at = next.get();
                line(ics, "BEGIN:VEVENT");
                line(ics, "UID:" + r.get("id") + "-" + at.getEpochSecond() + "@fittrack");
                line(ics, "DTSTAMP:" + ICS_UTC.format(Instant.now()));
                line(ics, "DTSTART:" + ICS_UTC.format(at));
                line(ics, "SUMMARY:" + escape(String.valueOf(r.get("title"))));
                if (r.get("message") != null) line(ics, "DESCRIPTION:" + escape(String.valueOf(r.get("message"))));
                line(ics, "END:VEVENT");
                count++;
                if (recurrence == ReminderSchedule.Recurrence.ONCE) break;
                from = at.plusSeconds(1);
                if (count >= MAX_EVENTS) break;
            }
        }
        return count;
    }

    private int planEvents(UUID userId, ZoneId zone, StringBuilder ics, int budget) {
        if (budget <= 0) return 0;
        List<Map<String, Object>> plans = jdbc.queryForList(
                "select id,day_index,title,workout_type,intensity,duration_minutes from plan_sessions"
                        + " where user_id=CAST(? AS uuid) order by day_index", userId);
        // day_index follows the app's convention: Monday=0 .. Sunday=6.
        String[] byDay = {"MO", "TU", "WE", "TH", "FR", "SA", "SU"};
        LocalDate today = LocalDate.now(zone);
        int count = 0;
        for (Map<String, Object> p : plans) {
            if (count >= budget) break;
            int dayIndex = ((Number) p.get("day_index")).intValue();
            if (dayIndex < 0 || dayIndex > 6) continue;
            int delta = (dayIndex - (today.getDayOfWeek().getValue() - 1) + 7) % 7;
            LocalDateTime start = today.plusDays(delta).atTime(9, 0);
            int minutes = p.get("duration_minutes") == null ? 60 : ((Number) p.get("duration_minutes")).intValue();
            line(ics, "BEGIN:VEVENT");
            line(ics, "UID:plan-" + p.get("id") + "@fittrack");
            line(ics, "DTSTAMP:" + ICS_UTC.format(Instant.now()));
            line(ics, "DTSTART:" + ICS_FLOATING.format(start));
            line(ics, "DTEND:" + ICS_FLOATING.format(start.plusMinutes(Math.max(0, minutes))));
            line(ics, "RRULE:FREQ=WEEKLY;BYDAY=" + byDay[dayIndex]);
            line(ics, "SUMMARY:" + escape(String.valueOf(p.get("title"))));
            String description = joinNonNull(" · ", p.get("workout_type"), p.get("intensity"));
            if (!description.isEmpty()) line(ics, "DESCRIPTION:" + escape(description));
            line(ics, "END:VEVENT");
            count++;
        }
        return count;
    }

    private static String joinNonNull(String sep, Object... parts) {
        StringBuilder out = new StringBuilder();
        for (Object part : parts) {
            if (part == null) continue;
            if (!out.isEmpty()) out.append(sep);
            out.append(part);
        }
        return out.toString();
    }

    private static String escape(String text) {
        return text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,")
                .replace("\r\n", "\\n").replace("\n", "\\n");
    }

    /** RFC 5545 line folding at 73 chars, CRLF line endings throughout. */
    private static void line(StringBuilder out, String content) {
        String[] parts = content.split("(?<=\\G.{73})", -1);
        for (int i = 0; i < parts.length; i++) {
            if (i > 0) out.append("\r\n ");
            out.append(parts[i]);
        }
        out.append("\r\n");
    }

    private static String sha256(String raw) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(raw.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}
