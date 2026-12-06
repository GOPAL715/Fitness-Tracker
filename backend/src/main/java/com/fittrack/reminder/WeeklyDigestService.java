package com.fittrack.reminder;

import com.fittrack.auth.AuthMailer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Weekly summary email for users who opted in ({@code weekly_digest_enabled}).
 *
 * <p>Runs Mondays 08:00 (server clock) when {@code app.digest.enabled} is on. Aggregates come
 * from the canonical daily-metrics view, so device and manual rows resolve exactly as the rest
 * of the app reads them. A failed send for one user never stops the others.
 */
@Service
@ConditionalOnProperty(name = "app.digest.enabled", havingValue = "true", matchIfMissing = true)
public class WeeklyDigestService {

    private static final Logger log = LoggerFactory.getLogger(WeeklyDigestService.class);

    private final JdbcTemplate jdbc;
    private final AuthMailer mailer;

    public WeeklyDigestService(JdbcTemplate jdbc, AuthMailer mailer) {
        this.jdbc = jdbc;
        this.mailer = mailer;
    }

    @Scheduled(cron = "${app.digest.cron:0 0 8 * * MON}")
    public void scheduled() {
        sendWeeklyDigests();
    }

    /** Sends this week's digest to every opt-in user. Returns how many were sent. */
    public int sendWeeklyDigests() {
        List<Map<String, Object>> users = jdbc.queryForList(
                "select u.id, u.email from app_users u join user_notification_preferences p "
                        + "on p.user_id=u.id where p.weekly_digest_enabled = true order by u.email");
        int sent = 0;
        for (Map<String, Object> user : users) {
            UUID userId = (UUID) user.get("id");
            String email = String.valueOf(user.get("email"));
            try {
                mailer.send(email, "Your AI FitTrack weekly summary", buildDigest(userId));
                sent++;
            } catch (RuntimeException e) {
                log.warn("weekly_digest_failed user_id={} error_type={}", userId, e.getClass().getSimpleName());
            }
        }
        return sent;
    }

    String buildDigest(UUID userId) {
        long sessions = count("select count(*) from workout_sessions where user_id=CAST(? AS uuid) "
                + "and started_at >= now() - interval '7 days'", userId);
        long minutes = count("select coalesce(sum(duration_minutes),0) from workout_sessions "
                + "where user_id=CAST(? AS uuid) and started_at >= now() - interval '7 days'", userId);
        long habitDays = count("select count(*) from habit_logs where user_id=CAST(? AS uuid) "
                + "and completed and log_date >= current_date - 7", userId);
        Double avgSteps = nullableDouble(
                "select avg(steps) from v_daily_metrics_canonical where user_id=CAST(? AS uuid) "
                        + "and metric_date >= current_date - 7", userId);
        Double avgSleep = nullableDouble(
                "select avg(sleep_hours) from v_daily_metrics_canonical where user_id=CAST(? AS uuid) "
                        + "and metric_date >= current_date - 7", userId);

        StringBuilder body = new StringBuilder("Your week in AI FitTrack\n\n");
        body.append("Workouts: ").append(sessions).append(" sessions (")
                .append(minutes).append(" minutes)\n");
        body.append(avgSteps == null ? "Steps: no data this week\n"
                : "Steps average: " + Math.round(avgSteps) + " per day\n");
        body.append(avgSleep == null ? "Sleep: no data this week\n"
                : "Sleep average: " + Math.round(avgSleep * 10) / 10.0 + " hours per night\n");
        body.append("Habit check-ins: ").append(habitDays).append(" day(s)\n");
        body.append("\nKeep it going — your next workout is already on the calendar.");
        return body.toString();
    }

    private long count(String sql, UUID userId) {
        Long value = jdbc.queryForObject(sql, Long.class, userId.toString());
        return value == null ? 0 : value;
    }

    private Double nullableDouble(String sql, UUID userId) {
        BigDecimal value = jdbc.queryForObject(sql, BigDecimal.class, userId.toString());
        return value == null ? null : value.doubleValue();
    }
}
