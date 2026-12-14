package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.fittrack.reminder.WeeklyReviewService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * V38 weekly review producer: one deduped in-app notification per active user per ISO
 * week, none for dormant accounts, and re-running the producer changes nothing.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class WeeklyReviewAcceptanceTest extends AbstractAcceptanceTest {

    private static final String BENCH = "e0000000-0000-0000-0000-000000000001";

    @Autowired
    WeeklyReviewService weeklyReviews;

    private MvcResult postAs(Session s, String path, String body) throws Exception {
        return mvc.perform(post(path).header("Authorization", "Bearer " + s.access())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
    }

    private void seedCompletedSession(Session s) throws Exception {
        String body = "{\"session\":{\"title\":\"Review seed\",\"workout_type\":\"Strength\","
                + "\"session_date\":\"" + java.time.LocalDate.now().minusDays(1) + "\","
                + "\"duration_minutes\":40,\"perceived_effort\":7,\"notes\":null,\"completed\":true},"
                + "\"exercises\":[{\"exercise_id\":\"" + BENCH + "\",\"order_index\":0,\"notes\":null,"
                + "\"sets\":[{\"set_number\":1,\"reps\":5,\"weight\":100,\"rpe\":8,\"completed\":true}]}]}";
        assertStatus(postAs(s, "/api/v1/workout-sessions/complete", body), 200);
    }

    private long reviewCount(String userId) {
        return jdbc.queryForObject(
                "select count(*) from coach_notifications where user_id=CAST(? AS uuid) and kind='weekly_review'",
                Long.class, userId);
    }

    @Test
    @DisplayName("active user gets exactly one weekly review; re-running is a no-op; dormant users get none")
    void weeklyReviewIsProducedOncePerWeek() throws Exception {
        Session active = register("weekly-active-");
        Session dormant = register("weekly-dormant-");
        seedCompletedSession(active);

        int first = weeklyReviews.produceWeeklyReviews();
        assertThat(first).isGreaterThanOrEqualTo(1);
        assertThat(reviewCount(active.id())).isEqualTo(1);
        assertThat(reviewCount(dormant.id())).isZero();

        Map<String, Object> row = jdbc.queryForList(
                "select title, message, dedupe_key from coach_notifications"
                        + " where user_id=CAST(? AS uuid) and kind='weekly_review'", active.id()).get(0);
        assertThat(row.get("title")).isEqualTo("Your week in review");
        assertThat(String.valueOf(row.get("message"))).contains("session");
        assertThat(String.valueOf(row.get("dedupe_key"))).startsWith("weekly_review:");

        // Second run in the same ISO week inserts nothing new (V38 dedupe key).
        weeklyReviews.produceWeeklyReviews();
        assertThat(reviewCount(active.id())).isEqualTo(1);
    }
}
