package com.fittrack.account;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Leaderboards over opt-in profiles only.
 *
 * <p>Visibility is the profile owner's explicit choice ({@code leaderboard_opt_in}, toggled in
 * Profile); nobody appears on the global boards by default, and only aggregates are ever
 * exposed — never per-day health detail, emails or user ids.
 *
 * <p>{@code /weekly} ranks opted-in users by sessions/minutes over the last 7 days.
 * {@code /calories} ranks by summed canonical daily calories burned (the
 * {@code v_daily_metrics_canonical} view, so multi-source days never double-count) over a
 * selectable window. Its {@code friends} scope is the caller plus their accepted friends who
 * opted in — computed live on every read, so the board reflects new workouts and syncs
 * immediately.
 */
@RestController
@RequestMapping("/api/v1/leaderboard")
public class LeaderboardController {

    private final JdbcTemplate jdbc;

    public LeaderboardController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Calories-burned leaderboard. {@code range} is {@code week} (default), {@code month} or
     * {@code all}; {@code scope} is {@code friends} (default: caller + accepted friends who
     * opted in) or {@code global} (every opted-in profile). The caller is always included in
     * the friends scope so they can see their own rank before opting in globally.
     */
    @GetMapping("/calories")
    public List<Map<String, Object>> calories(@AuthenticationPrincipal String principal,
                                              @RequestParam(defaultValue = "week") String range,
                                              @RequestParam(defaultValue = "friends") String scope) {
        UUID me = uuid(principal);
        String window = switch (range) {
            case "today" -> " and m.metric_date = current_date";
            case "week" -> " and m.metric_date >= current_date - 6";
            case "month" -> " and m.metric_date >= current_date - 29";
            case "all" -> "";
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "range must be today, week, month or all");
        };
        String predicate = switch (scope) {
            case "global" -> "p.leaderboard_opt_in = true";
            case "friends" -> "u.id = CAST(? AS uuid) or (p.leaderboard_opt_in = true and exists ("
                    + "select 1 from friendships f where f.status='accepted' and ("
                    + "(f.requester_id=CAST(? AS uuid) and f.addressee_id=u.id) or "
                    + "(f.requester_id=u.id and f.addressee_id=CAST(? AS uuid)))))";
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "scope must be friends or global");
        };
        java.util.function.Supplier<List<Map<String, Object>>> run = () -> jdbc.query(
                "select p.display_name as name, u.id as user_id, "
                        + "coalesce(sum(m.calories_burned),0) as calories, "
                        + "count(m.metric_date) as days "
                        + "from fitness_profile p join app_users u on u.id=p.user_id "
                        + "left join v_daily_metrics_canonical m on m.user_id=u.id" + window + " "
                        + "where " + predicate + " "
                        + "group by u.id, p.display_name "
                        + "order by calories desc, days desc, name asc limit 20",
                (rs, n) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("name", rs.getString("name"));
                    row.put("calories", rs.getLong("calories"));
                    row.put("days", rs.getLong("days"));
                    row.put("you", me.equals(rs.getObject("user_id", UUID.class)));
                    return row;
                },
                scopeArgs(scope, me));
        return run.get();
    }

    private static Object[] scopeArgs(String scope, UUID me) {
        return "friends".equals(scope) ? new Object[]{me.toString(), me.toString(), me.toString()} : new Object[]{};
    }

    private static UUID uuid(String principal) {
        try {
            return UUID.fromString(principal);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
    }

    @GetMapping("/weekly")
    public List<Map<String, Object>> weekly() {
        return jdbc.query(
                "select p.display_name as name, count(s.id) as sessions, "
                        + "coalesce(sum(s.duration_minutes),0) as minutes "
                        + "from fitness_profile p join app_users u on u.id=p.user_id "
                        + "left join workout_sessions s on s.user_id=u.id "
                        + "and s.started_at >= now() - interval '7 days' "
                        + "where p.leaderboard_opt_in = true "
                        + "group by u.id, p.display_name "
                        + "order by sessions desc, minutes desc limit 10",
                (rs, n) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("name", rs.getString("name"));
                    row.put("sessions", rs.getLong("sessions"));
                    row.put("minutes", rs.getLong("minutes"));
                    return row;
                });
    }
}
