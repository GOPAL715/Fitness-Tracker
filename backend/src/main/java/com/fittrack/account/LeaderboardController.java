package com.fittrack.account;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Weekly leaderboard over opt-in profiles only.
 *
 * <p>Visibility is the profile owner's explicit choice ({@code leaderboard_opt_in}, toggled in
 * Profile); nobody appears here by default, and only an aggregate (sessions + minutes, last
 * 7 days) is ever exposed — never per-day health detail.
 */
@RestController
@RequestMapping("/api/v1/leaderboard")
public class LeaderboardController {

    private final JdbcTemplate jdbc;

    public LeaderboardController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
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
