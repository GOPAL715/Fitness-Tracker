package com.fittrack.reminder;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.WeekFields;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Weekly in-app review notifications (product decision, 2026-12-14): the producer half of
 * {@code coach_notifications} for weekly reviews. Goal/PR producers already write rows;
 * until now nothing produced the weekly review. This runs Mondays just after the opt-in
 * email digest, builds a short deterministic summary from the user's own logged data
 * (no AI call, no new numbers invented), and inserts one notification per user per ISO
 * week. The V38 dedupe key makes re-runs and overlapping ticks idempotent.
 *
 * <p>Only users with signal in the last 7 days (a completed session or a habit check-in)
 * get a row, so dormant accounts are never spammed with empty reviews. The row is in-app
 * only (Profile → coach messages); it sends no email and no push.
 */
@Service
@ConditionalOnProperty(name = "app.digest.enabled", havingValue = "true", matchIfMissing = true)
public class WeeklyReviewService {

    private static final Logger log = LoggerFactory.getLogger(WeeklyReviewService.class);

    private final JdbcTemplate jdbc;

    public WeeklyReviewService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Scheduled(cron = "${app.weekly-review.cron:0 5 8 * * MON}")
    public void scheduled() {
        produceWeeklyReviews();
    }

    /** Produces this week's review notification for every user with recent activity. */
    public int produceWeeklyReviews() {
        String dedupeKey = dedupeKeyFor(LocalDate.now());
        List<Map<String, Object>> users = jdbc.queryForList(
                "select u.id,"
                        + " (select count(*) from workout_sessions s where s.user_id=u.id and s.completed"
                        + "   and coalesce(s.session_date, cast(s.started_at as date)) >= current_date - 7) as sessions,"
                        + " (select coalesce(sum(s.duration_minutes),0) from workout_sessions s"
                        + "   where s.user_id=u.id and s.completed"
                        + "   and coalesce(s.session_date, cast(s.started_at as date)) >= current_date - 7) as minutes,"
                        + " (select count(*) from habit_logs h where h.user_id=u.id and h.completed"
                        + "   and h.log_date >= current_date - 7) as habit_days,"
                        + " (select round(avg(d.steps)) from v_daily_metrics_canonical d"
                        + "   where d.user_id=u.id and d.metric_date >= current_date - 7) as avg_steps"
                        + " from app_users u"
                        + " where exists (select 1 from workout_sessions s where s.user_id=u.id and s.completed"
                        + "   and coalesce(s.session_date, cast(s.started_at as date)) >= current_date - 7)"
                        + "    or exists (select 1 from habit_logs h where h.user_id=u.id and h.completed"
                        + "   and h.log_date >= current_date - 7)");
        int produced = 0;
        for (Map<String, Object> user : users) {
            try {
                UUID userId = (UUID) user.get("id");
                int inserted = jdbc.update(
                        "insert into coach_notifications(id,user_id,title,message,kind,is_read,dedupe_key)"
                                + " values (gen_random_uuid(),CAST(? AS uuid),?,?,?,false,?)"
                                + " on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing",
                        userId, "Your week in review", buildMessage(user), "weekly_review", dedupeKey);
                produced += inserted;
            } catch (RuntimeException e) {
                log.warn("weekly_review_failed user_id={} error_type={}", user.get("id"), e.getClass().getSimpleName());
            }
        }
        return produced;
    }

    static String dedupeKeyFor(LocalDate date) {
        WeekFields iso = WeekFields.ISO;
        return "weekly_review:" + date.get(iso.weekBasedYear())
                + "-W" + String.format(Locale.ROOT, "%02d", date.get(iso.weekOfWeekBasedYear()));
    }

    private String buildMessage(Map<String, Object> user) {
        long sessions = number(user.get("sessions"));
        long minutes = number(user.get("minutes"));
        long habitDays = number(user.get("habit_days"));
        StringBuilder message = new StringBuilder();
        if (sessions > 0) {
            message.append("You completed ").append(sessions)
                    .append(sessions == 1 ? " session" : " sessions")
                    .append(" (").append(minutes).append(" minutes) in the last 7 days.");
        }
        if (user.get("avg_steps") != null) {
            if (!message.isEmpty()) message.append(" ");
            message.append("Your recorded step average was ")
                    .append(number(user.get("avg_steps"))).append(" per day.");
        }
        if (habitDays > 0) {
            if (!message.isEmpty()) message.append(" ");
            message.append("Habit check-ins on ").append(habitDays)
                    .append(habitDays == 1 ? " day." : " days.");
        }
        message.append(" Open the Coach tab whenever you want a deeper look — it only ever uses what you logged.");
        return message.toString();
    }

    private static long number(Object value) {
        if (value instanceof Number n) return n.longValue();
        if (value == null) return 0;
        return new BigDecimal(String.valueOf(value)).longValue();
    }
}
