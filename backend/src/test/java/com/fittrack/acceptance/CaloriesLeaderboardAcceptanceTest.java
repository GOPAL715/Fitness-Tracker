package com.fittrack.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

/**
 * Calories leaderboard (/leaderboard/calories): summed canonical daily calories over
 * week/month/all windows. Friends scope = caller + accepted friends who opted in
 * (pending, declined-by-opt-out and strangers excluded); global scope = opted-in
 * profiles only. Rows expose display name + aggregates only — never emails or ids.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.rate-limit.auth-requests=100000",
        "app.rate-limit.api-requests=100000",
        "app.rate-limit.ai-requests=100000"
})
class CaloriesLeaderboardAcceptanceTest extends AbstractAcceptanceTest {

    private static final ZoneId UTC = ZoneId.of("UTC");

    /**
     * The suite shares one PostgreSQL database across classes, and the global
     * leaderboard/WEEKLY board assertions in sibling suites assume opted-in users are
     * only their own. Remove everything this class seeded (cascades to profiles,
     * friendships and daily metrics) so other suites see the database as they found it.
     */
    @AfterEach
    void cleanupSeededUsers() {
        jdbc.update("delete from app_users where email like 'cal-%@example.test'");
    }

    private Session user(String prefix, String displayName, boolean optIn) throws Exception {
        Session s = register(prefix);
        jdbc.update("update fitness_profile set display_name=?, leaderboard_opt_in=? "
                        + "where user_id=CAST(? AS uuid)",
                displayName, optIn, s.id());
        return s;
    }

    private void friendship(Session a, Session b, String status) {
        jdbc.update("insert into friendships(requester_id,addressee_id,status) "
                        + "values (CAST(? AS uuid),CAST(? AS uuid),?)",
                a.id(), b.id(), status);
    }

    private void calories(Session user, int daysAgo, int kcal) {
        jdbc.update("insert into daily_metrics(id,user_id,metric_date,calories_burned,source,provider_record_id) "
                        + "values (gen_random_uuid(),CAST(? AS uuid),?,?,'manual',null)",
                user.id(), java.sql.Date.valueOf(LocalDate.now(UTC).minusDays(daysAgo)), kcal);
    }

    private JsonNode board(Session caller, String query) throws Exception {
        MvcResult result = getAs(caller, "/api/v1/leaderboard/calories" + query);
        assertStatus(result, 200);
        return json(result);
    }

    @Test
    @DisplayName("calories leaderboard: friends scope ranks caller + accepted opted-in friends only; "
            + "global scope ranks opted-in profiles; ranges window the totals")
    void caloriesScopesAndRanges() throws Exception {
        Session me = user("cal-me-", "Me Myself", false);
        Session alice = user("cal-a-", "Alice", true);
        Session bob = user("cal-b-", "Bob Optout", false);
        Session pam = user("cal-p-", "Pam Pending", true);
        Session sam = user("cal-s-", "Sam Stranger", true);

        friendship(me, alice, "accepted");
        friendship(me, bob, "accepted");
        friendship(me, pam, "pending");

        calories(me, 0, 600);
        calories(me, 1, 400);
        calories(me, 40, 600); // outside month/week, inside all-time
        calories(alice, 0, 1500);
        calories(bob, 0, 9999);   // opted out: invisible everywhere
        calories(pam, 0, 8888);   // pending friend: not a friend yet
        calories(sam, 0, 2000);   // stranger: global only

        JsonNode friendsWeek = board(me, "?range=week&scope=friends");
        assertThat(friendsWeek.size()).isEqualTo(2);
        assertThat(friendsWeek.get(0).path("name").asText()).isEqualTo("Alice");
        assertThat(friendsWeek.get(0).path("calories").asLong()).isEqualTo(1500);
        assertThat(friendsWeek.get(0).path("you").asBoolean()).isFalse();
        assertThat(friendsWeek.get(1).path("name").asText()).isEqualTo("Me Myself");
        assertThat(friendsWeek.get(1).path("calories").asLong()).isEqualTo(1000);
        assertThat(friendsWeek.get(1).path("you").asBoolean()).isTrue();
        // Aggregates only: no emails, no user ids leak into a board row.
        assertThat(friendsWeek.get(0).has("email")).isFalse();
        assertThat(friendsWeek.get(0).has("user_id")).isFalse();

        JsonNode globalWeek = board(me, "?range=week&scope=global");
        // Global scope includes every opted-in profile — including Pam, whose friend
        // request is still pending (pending only blocks her from the friends scope).
        // Other suites share this database, so assert relative order + exclusion of
        // the opted-out caller rather than an exact global list.
        List<String> globalNames = new ArrayList<>();
        globalWeek.forEach(r -> globalNames.add(r.path("name").asText()));
        assertThat(globalNames).containsSubsequence("Pam Pending", "Sam Stranger", "Alice");
        assertThat(globalNames).doesNotContain("Me Myself");

        JsonNode friendsAll = board(me, "?range=all&scope=friends");
        assertThat(friendsAll.get(0).path("name").asText()).isEqualTo("Me Myself");
        assertThat(friendsAll.get(0).path("calories").asLong()).isEqualTo(1600);
        assertThat(friendsAll.get(0).path("you").asBoolean()).isTrue();

        JsonNode friendsMonth = board(me, "?range=month&scope=friends");
        assertThat(friendsMonth.get(0).path("name").asText()).isEqualTo("Alice");
        assertThat(friendsMonth.get(1).path("calories").asLong()).isEqualTo(1000);

        // Today resets daily: yesterday's 400 for me must not leak into today's duel.
        JsonNode friendsToday = board(me, "?range=today&scope=friends");
        assertThat(friendsToday.size()).isEqualTo(2);
        assertThat(friendsToday.get(0).path("name").asText()).isEqualTo("Alice");
        assertThat(friendsToday.get(0).path("calories").asLong()).isEqualTo(1500);
        assertThat(friendsToday.get(1).path("name").asText()).isEqualTo("Me Myself");
        assertThat(friendsToday.get(1).path("calories").asLong()).isEqualTo(600);
    }

    @Test
    @DisplayName("calories leaderboard: invalid range/scope are 400 and anonymous calls are 401")
    void caloriesValidation() throws Exception {
        Session me = user("cal-val-", "Val", true);
        assertStatus(getAs(me, "/api/v1/leaderboard/calories?range=year"), 400);
        assertStatus(getAs(me, "/api/v1/leaderboard/calories?scope=everyone"), 400);
        assertThat(mvc.perform(get("/api/v1/leaderboard/calories")).andReturn().getResponse().getStatus())
                .isEqualTo(401);
    }
}
