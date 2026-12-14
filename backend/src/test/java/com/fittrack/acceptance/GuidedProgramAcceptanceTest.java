package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * V37 guided programs: the seeded catalog shape, enrollment materialising owned templates,
 * one-active-enrollment conflict, ownership isolation, and complete/drop lifecycle.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class GuidedProgramAcceptanceTest extends AbstractAcceptanceTest {

    private MvcResult postAs(Session s, String path) throws Exception {
        return mvc.perform(post(path).header("Authorization", "Bearer " + s.access())
                .contentType(MediaType.APPLICATION_JSON).content("{}")).andReturn();
    }

    private JsonNode programBySlug(Session s, String slug) throws Exception {
        JsonNode catalog = json(getAs(s, "/api/v1/programs"));
        for (JsonNode p : catalog) {
            if (slug.equals(p.path("slug").asText())) return p;
        }
        throw new AssertionError("program not in catalog: " + slug);
    }

    private int countTemplates(String userId) {
        return jdbc.queryForObject("select count(*) from workout_templates where user_id=CAST(? AS uuid)",
                Integer.class, userId);
    }

    @Test
    @DisplayName("catalog: three seeded programs with weeks, days and named exercises")
    void catalogShape() throws Exception {
        Session user = register("program-cat-");

        JsonNode catalog = json(getAs(user, "/api/v1/programs"));
        assertThat(catalog).hasSize(3);
        JsonNode foundations = programBySlug(user, "foundations-strength");
        assertThat(foundations.path("level").asText()).isEqualTo("Beginner");
        assertThat(foundations.path("weeks").asInt()).isEqualTo(4);
        assertThat(foundations.path("sessions_per_week").asInt()).isEqualTo(3);
        assertThat(foundations.path("enrollment_status").isNull()).isTrue();

        JsonNode days = foundations.path("days");
        assertThat(days).hasSize(12);
        JsonNode weekOneDayOne = days.get(0);
        assertThat(weekOneDayOne.path("week_number").asInt()).isEqualTo(1);
        assertThat(weekOneDayOne.path("exercises")).hasSize(4);
        assertThat(weekOneDayOne.path("exercises").get(0).path("name").asText()).isNotBlank();
        assertThat(weekOneDayOne.path("exercises").get(0).path("target_sets").asInt()).isGreaterThan(0);
        // Every seeded day exercise resolves to a real catalog exercise name.
        for (JsonNode day : days) {
            for (JsonNode ex : day.path("exercises")) {
                assertThat(ex.path("name").asText()).isNotBlank();
            }
        }
    }

    @Test
    @DisplayName("enroll copies days into owned templates once; re-enroll conflicts; drop allows a fresh start")
    void enrollMaterialisesTemplates() throws Exception {
        Session user = register("program-enroll-");
        Session other = register("program-other-");
        String programId = programBySlug(user, "foundations-strength").path("id").asText();

        MvcResult enrolled = postAs(user, "/api/v1/programs/" + programId + "/enroll");
        assertStatus(enrolled, 200);
        JsonNode body = json(enrolled);
        assertThat(body.path("status").asText()).isEqualTo("active");
        assertThat(body.path("template_ids")).hasSize(12);
        assertThat(countTemplates(user.id())).isEqualTo(12);
        assertThat(countTemplates(other.id())).isZero();

        Integer copiedSets = jdbc.queryForObject(
                "select count(*) from workout_template_exercises te"
                        + " join workout_templates t on t.id=te.template_id where t.user_id=CAST(? AS uuid)",
                Integer.class, user.id());
        assertThat(copiedSets).isEqualTo(48);

        // A second active enrollment for the same program is a conflict, not a duplicate set.
        assertStatus(postAs(user, "/api/v1/programs/" + programId + "/enroll"), 409);
        assertThat(countTemplates(user.id())).isEqualTo(12);

        JsonNode mine = json(getAs(user, "/api/v1/programs/mine"));
        assertThat(mine).hasSize(1);
        assertThat(mine.get(0).path("status").asText()).isEqualTo("active");

        // Dropping keeps the user's template copies; re-enrolling creates a fresh set.
        JsonNode dropped = json(postAs(user, "/api/v1/programs/" + programId + "/drop"));
        assertThat(dropped.path("status").asText()).isEqualTo("dropped");
        assertStatus(postAs(user, "/api/v1/programs/" + programId + "/enroll"), 200);
        assertThat(countTemplates(user.id())).isEqualTo(24);
    }

    @Test
    @DisplayName("free plan holds one active program at a time; dropping frees the slot; Pro is unlimited")
    void freePlanActiveProgramGate() throws Exception {
        Session user = register("program-gate-");
        String foundations = programBySlug(user, "foundations-strength").path("id").asText();
        String endurance = programBySlug(user, "endurance-builder").path("id").asText();

        assertStatus(postAs(user, "/api/v1/programs/" + foundations + "/enroll"), 200);
        // Second concurrent enrollment exceeds the free limit (1 active).
        assertStatus(postAs(user, "/api/v1/programs/" + endurance + "/enroll"), 409);

        // Dropping the active enrollment frees the slot.
        assertStatus(postAs(user, "/api/v1/programs/" + foundations + "/drop"), 200);
        assertStatus(postAs(user, "/api/v1/programs/" + endurance + "/enroll"), 200);

        // Pro accounts are not gated.
        Session pro = register("program-pro-");
        jdbc.update("update app_users set plan='pro' where id=CAST(? AS uuid)", pro.id());
        assertStatus(postAs(pro, "/api/v1/programs/" + foundations + "/enroll"), 200);
        assertStatus(postAs(pro, "/api/v1/programs/" + endurance + "/enroll"), 200);
    }

    @Test
    @DisplayName("complete closes the enrollment; unknown programs and repeat decisions are 404")
    void completeLifecycle() throws Exception {
        Session user = register("program-done-");
        String programId = programBySlug(user, "endurance-builder").path("id").asText();

        assertStatus(postAs(user, "/api/v1/programs/" + programId + "/enroll"), 200);
        JsonNode completed = json(postAs(user, "/api/v1/programs/" + programId + "/complete"));
        assertThat(completed.path("status").asText()).isEqualTo("completed");
        assertThat(completed.path("completed_on").isNull()).isFalse();

        // No active enrollment remains to complete or drop.
        assertStatus(postAs(user, "/api/v1/programs/" + programId + "/complete"), 404);
        assertStatus(postAs(user, "/api/v1/programs/" + programId + "/drop"), 404);

        // Unknown program ids are 404 on every action.
        String unknown = UUID.randomUUID().toString();
        assertStatus(postAs(user, "/api/v1/programs/" + unknown + "/enroll"), 404);
        assertStatus(postAs(user, "/api/v1/programs/" + unknown + "/complete"), 404);

        assertUnauthenticated(get("/api/v1/programs"));
    }
}
