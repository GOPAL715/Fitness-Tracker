package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AiAssertions;
import com.fittrack.acceptance.support.FakeAiProvider.Mode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * V36 closed-loop target adaptation.
 *
 * <p>The review is deterministic and provider-free. These tests pin the properties that make it
 * trustworthy rather than merely functional: every change is bounded and explained by a stable rule,
 * missing data produces a gap instead of a guess, apply is atomic and refuses a proposal built from
 * an older profile, ownership is a plain 404, and an applied target enters a cooldown so repeated
 * reviews cannot walk it.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class CoachAdaptationAcceptanceTest extends AiAssertions {

    private static LocalDate today() {
        return LocalDate.now(ZoneOffset.UTC);
    }

    private void seedProfile(Session s, String goal, int calories, int protein,
                             int sessions, int minutes, int steps) {
        jdbc.update("update fitness_profile set goal=?, calorie_target=?, protein_target_g=?,"
                        + " activity_target=?, weekly_minutes=?, step_target=? where user_id=CAST(? AS uuid)",
                goal, calories, protein, sessions, minutes, steps, s.id());
    }

    private void seedWeights(Session s, double... weights) {
        LocalDate today = today();
        for (int i = 0; i < weights.length; i++) {
            int daysAgo = (weights.length - 1 - i) * 7;
            jdbc.update("insert into body_metrics(id,user_id,metric_date,weight_lb)"
                            + " values (CAST(? AS uuid),CAST(? AS uuid),?,?)",
                    UUID.randomUUID(), s.id(), today.minusDays(daysAgo), weights[i]);
        }
    }

    private void seedSessions(Session s, int count, int minutes) {
        LocalDate today = today();
        for (int i = 0; i < count; i++) {
            jdbc.update("insert into workouts(id,user_id,title,workout_type,duration_minutes,workout_date,completed)"
                            + " values (CAST(? AS uuid),CAST(? AS uuid),'Session','Strength',?,?,true)",
                    UUID.randomUUID(), s.id(), minutes, today.minusDays(1 + i * 7L));
        }
    }

    private void seedSteps(Session s, int days, int steps) {
        LocalDate today = today();
        for (int i = 0; i < days; i++) {
            jdbc.update("insert into daily_metrics(id,user_id,metric_date,steps)"
                            + " values (CAST(? AS uuid),CAST(? AS uuid),?,?)",
                    UUID.randomUUID(), s.id(), today.minusDays(i), steps);
        }
    }

    private org.springframework.test.web.servlet.MvcResult postNoBody(Session s, String path) throws Exception {
        return call(s, post(path));
    }

    @Test
    @DisplayName("review -> apply: bounded changes are proposed from real data, then targets are written once")
    void reviewAndApply() throws Exception {
        Session user = register("adapt-apply-");
        seedProfile(user, "Lose fat", 2400, 120, 4, 180, 8000);
        seedWeights(user, 200.0, 200.4, 199.8, 200.1); // flat over three weeks
        seedSessions(user, 4, 60);                     // 1 session/week
        seedSteps(user, 12, 12000);                    // above the 8,000 target

        var evaluation = json(postNoBody(user, "/api/v1/coach/adaptations/evaluate"));
        assertThat(evaluation.path("status").asText()).isEqualTo("pending");
        assertThat(evaluation.path("window_days").asInt()).isEqualTo(28);
        assertThat(evaluation.path("targets").path("calorie_target").asInt()).isEqualTo(2400);

        var changes = evaluation.path("pending").path("changes");
        assertThat(changes.size()).isBetween(1, 5);
        List<String> targets = new java.util.ArrayList<>();
        for (var change : changes) targets.add(change.path("target").asText());
        assertThat(targets).contains("calorie_target", "protein_target_g", "activity_target",
                "weekly_minutes", "step_target");

        // Every change is a closed, explainable rule with integer from/to values.
        for (var change : changes) {
            assertThat(change.path("rule").asText()).isNotBlank();
            assertThat(change.path("from").isInt()).isTrue();
            assertThat(change.path("to").isInt()).isTrue();
            assertThat(change.path("reason").asText()).isNotBlank();
            assertThat(change.path("vars").isObject()).isTrue();
        }
        var byTarget = new java.util.HashMap<String, com.fasterxml.jackson.databind.JsonNode>();
        for (var change : changes) byTarget.put(change.path("target").asText(), change);
        assertThat(byTarget.get("calorie_target").path("to").asInt()).isEqualTo(2250);
        assertThat(byTarget.get("protein_target_g").path("to").asInt()).isEqualTo(160);
        assertThat(byTarget.get("activity_target").path("to").asInt()).isEqualTo(2);
        assertThat(byTarget.get("weekly_minutes").path("to").asInt()).isEqualTo(120);
        assertThat(byTarget.get("step_target").path("to").asInt()).isEqualTo(12000);

        // A second review reuses the pending row instead of creating another.
        assertThat(json(postNoBody(user, "/api/v1/coach/adaptations/evaluate"))
                .path("pending").path("id").asText())
                .isEqualTo(evaluation.path("pending").path("id").asText());
        assertThat(jdbc.queryForObject("select count(*) from coach_adaptations where user_id=CAST(? AS uuid)",
                Integer.class, user.id())).isEqualTo(1);

        String proposalId = evaluation.path("pending").path("id").asText();
        var applied = json(postNoBody(user, "/api/v1/coach/adaptations/" + proposalId + "/apply"));
        assertThat(applied.path("proposal").path("status").asText()).isEqualTo("applied");
        assertThat(applied.path("proposal").path("applied_values").size()).isEqualTo(changes.size());
        assertThat(applied.path("targets").path("calorie_target").asInt()).isEqualTo(2250);
        assertThat(applied.path("targets").path("protein_target_g").asInt()).isEqualTo(160);
        assertThat(applied.path("targets").path("activity_target").asInt()).isEqualTo(2);
        assertThat(applied.path("targets").path("weekly_minutes").asInt()).isEqualTo(120);
        assertThat(applied.path("targets").path("step_target").asInt()).isEqualTo(12000);

        Map<String, Object> profile = jdbc.queryForMap(
                "select calorie_target, protein_target_g, activity_target, weekly_minutes, step_target"
                        + " from fitness_profile where user_id=CAST(? AS uuid)", user.id());
        assertThat(((Number) profile.get("calorie_target")).intValue()).isEqualTo(2250);

        // Applied again is a conflict, not a second write of the same values.
        assertStatus(postNoBody(user, "/api/v1/coach/adaptations/" + proposalId + "/apply"), 409);

        // Cooldown: a fresh review right after an apply cannot move the same targets again.
        var after = json(postNoBody(user, "/api/v1/coach/adaptations/evaluate"));
        assertThat(after.path("status").asText()).isEqualTo("none");
        assertThat(after.path("pending").isNull()).isTrue();
        assertThat(after.path("changes").isMissingNode()).isTrue();

        var overview = json(getAs(user, "/api/v1/coach/adaptations"));
        assertThat(overview.path("pending").isNull()).isTrue();
        assertThat(overview.path("recent").size()).isEqualTo(1);
        assertThat(overview.path("recent").get(0).path("status").asText()).isEqualTo("applied");
    }

    @Test
    @DisplayName("missing data produces explicit gaps and never a fabricated adjustment")
    void insufficientDataIsHonest() throws Exception {
        Session user = register("adapt-empty-");

        var evaluation = json(postNoBody(user, "/api/v1/coach/adaptations/evaluate"));
        assertThat(evaluation.path("status").asText()).isEqualTo("none");
        assertThat(evaluation.path("pending").isNull()).isTrue();
        List<String> gaps = new java.util.ArrayList<>();
        for (var gap : evaluation.path("gaps")) gaps.add(gap.asText());
        assertThat(gaps).contains("weight_needs_three_readings", "protein_needs_bodyweight",
                "training_needs_two_sessions", "steps_need_ten_days");
        assertThat(jdbc.queryForObject("select count(*) from coach_adaptations where user_id=CAST(? AS uuid)",
                Integer.class, user.id())).isZero();

        // The basis is still returned, so the UI can say what was actually read (all zeros here).
        assertThat(evaluation.path("basis").path("weight").path("readings").asInt()).isZero();
        assertThat(evaluation.path("basis").path("window_days").asInt()).isEqualTo(28);
    }

    @Test
    @DisplayName("dismiss: the proposal closes, targets stay untouched, and ownership is a 404")
    void dismissKeepsTargets() throws Exception {
        Session user = register("adapt-dismiss-");
        Session other = register("adapt-dismiss-other-");
        seedProfile(user, "General health", 2400, 150, 4, 180, 8000);
        seedSteps(user, 12, 10000);

        var evaluation = json(postNoBody(user, "/api/v1/coach/adaptations/evaluate"));
        assertThat(evaluation.path("status").asText()).isEqualTo("pending");
        String proposalId = evaluation.path("pending").path("id").asText();
        assertThat(evaluation.path("pending").path("changes").size()).isEqualTo(1);
        assertThat(evaluation.path("pending").path("changes").get(0).path("target").asText())
                .isEqualTo("step_target");

        assertStatus(postNoBody(other, "/api/v1/coach/adaptations/" + proposalId + "/dismiss"), 404);
        assertStatus(postNoBody(other, "/api/v1/coach/adaptations/" + proposalId + "/apply"), 404);

        var dismissed = json(postNoBody(user, "/api/v1/coach/adaptations/" + proposalId + "/dismiss"));
        assertThat(dismissed.path("status").asText()).isEqualTo("dismissed");
        assertThat(jdbc.queryForObject("select step_target from fitness_profile where user_id=CAST(? AS uuid)",
                Integer.class, user.id())).isEqualTo(8000);
        assertStatus(postNoBody(user, "/api/v1/coach/adaptations/" + proposalId + "/dismiss"), 409);

        var overview = json(getAs(user, "/api/v1/coach/adaptations"));
        assertThat(overview.path("pending").isNull()).isTrue();
        assertThat(overview.path("recent").get(0).path("status").asText()).isEqualTo("dismissed");
    }

    @Test
    @DisplayName("apply refuses a stale proposal instead of overwriting a manual target edit")
    void staleProposalDoesNotOverwrite() throws Exception {
        Session user = register("adapt-stale-");
        seedProfile(user, "Lose fat", 2400, 120, 4, 180, 8000);
        seedWeights(user, 200.0, 200.4, 199.8, 200.1);
        seedSessions(user, 4, 60);
        seedSteps(user, 12, 12000);

        var evaluation = json(postNoBody(user, "/api/v1/coach/adaptations/evaluate"));
        String proposalId = evaluation.path("pending").path("id").asText();

        // The owner edits one target while the proposal is pending.
        jdbc.update("update fitness_profile set calorie_target=2300 where user_id=CAST(? AS uuid)", user.id());

        assertStatus(postNoBody(user, "/api/v1/coach/adaptations/" + proposalId + "/apply"), 409);
        assertThat(jdbc.queryForObject("select calorie_target from fitness_profile where user_id=CAST(? AS uuid)",
                Integer.class, user.id())).isEqualTo(2300);
        assertThat(jdbc.queryForObject("select status from coach_adaptations where id=CAST(? AS uuid)",
                String.class, UUID.fromString(proposalId))).isEqualTo("pending");

        // Dismissing the stale proposal is still allowed, and then a fresh review can be run.
        assertStatus(postNoBody(user, "/api/v1/coach/adaptations/" + proposalId + "/dismiss"), 200);
        var fresh = json(postNoBody(user, "/api/v1/coach/adaptations/evaluate"));
        assertThat(fresh.path("status").asText()).isEqualTo("pending");
        assertThat(fresh.path("pending").path("id").asText()).isNotEqualTo(proposalId);
    }

    @Test
    @DisplayName("the Coach context carries current targets and recent adaptation decisions")
    void coachContextIncludesAdaptations() throws Exception {
        Session user = register("adapt-context-");
        seedProfile(user, "General health", 2400, 150, 4, 180, 8000);
        seedSteps(user, 12, 10000);

        var evaluation = json(postNoBody(user, "/api/v1/coach/adaptations/evaluate"));
        String proposalId = evaluation.path("pending").path("id").asText();
        assertStatus(postNoBody(user, "/api/v1/coach/adaptations/" + proposalId + "/apply"), 200);

        fake().use(Mode.SUCCESS);
        assertStatus(call(user, post("/api/v1/coach/insights")
                .contentType(MediaType.APPLICATION_JSON).content("{}")), 200);
        String context = fake().lastCoachContext();
        assertThat(context).contains("\"targets\"").contains("\"calorie_target\"");
        assertThat(context).contains("\"adaptation_history\"").contains("\"applied\"")
                .contains("\"step_target\"");
        // The history projection carries values, not the English rule explanations.
        assertThat(context).doesNotContain("raise it to");
    }

    @Test
    @DisplayName("the adaptation endpoints require authentication")
    void requiresAuthentication() throws Exception {
        assertUnauthenticated(get("/api/v1/coach/adaptations"));
        assertUnauthenticated(post("/api/v1/coach/adaptations/evaluate"));
        assertUnauthenticated(post("/api/v1/coach/adaptations/" + UUID.randomUUID() + "/apply"));
    }
}
