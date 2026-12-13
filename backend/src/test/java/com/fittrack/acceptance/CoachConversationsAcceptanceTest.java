package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AiAssertions;
import com.fittrack.acceptance.support.FakeAiProvider.Mode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

/**
 * V28 Coach conversations and memories: persisted threads over the same provider/context
 * machinery as the single-turn endpoint, owner-scoped everywhere, idempotent sends, and a
 * provider failure that keeps the user turn so the same key can resume the exchange.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class CoachConversationsAcceptanceTest extends AiAssertions {

    private MvcResult postAs(Session s, String path, String body) throws Exception {
        return call(s, post(path).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private MvcResult postAs(Session s, String path, String body, String idempotencyKey) throws Exception {
        MockHttpServletRequestBuilder req = post(path).contentType(MediaType.APPLICATION_JSON).content(body);
        if (idempotencyKey != null) req = req.header("Idempotency-Key", idempotencyKey);
        return call(s, req);
    }

    private MvcResult putAs(Session s, String path, String body) throws Exception {
        return call(s, put(path).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private MvcResult deleteAs(Session s, String path) throws Exception {
        return mvc.perform(delete(path).header("Authorization", "Bearer " + s.access())).andReturn();
    }

    private String createConversation(Session s) throws Exception {
        return json(postAs(s, "/api/v1/coach/conversations", "{}")).path("id").asText();
    }

    @Test
    @DisplayName("conversation lifecycle: memory+history reach the provider context, replay is free, owners only")
    void conversationLifecycle() throws Exception {
        Session user = register("coach-conv-");
        Session other = register("coach-conv-other-");
        fake().use(Mode.SUCCESS);
        fake().reset();

        // A memory note the user authored themselves.
        assertStatus(postAs(user, "/api/v1/coach/memories",
                "{\"kind\":\"injury\",\"content\":\"Left knee ACL history\"}"), 200);

        String conversationId = createConversation(user);
        String base = "/api/v1/coach/conversations/" + conversationId + "/messages";

        MvcResult first = postAs(user, base, "{\"content\":\"Should I squat heavy?\"}", "conv-key-1");
        assertStatus(first, 200);
        var firstBody = json(first);
        assertThat(firstBody.path("replay").asBoolean()).isFalse();
        assertThat(firstBody.path("user_message").path("content").asText()).isEqualTo("Should I squat heavy?");
        assertThat(firstBody.path("assistant_message").path("insight").path("summary").asText()).isNotBlank();
        // Memory and the question both reached the provider, inside the data context.
        assertThat(fake().lastCoachContext()).contains("coach_memories").contains("Left knee ACL history");

        // The thread reads back in order, titled from the first message.
        var thread = json(getAs(user, "/api/v1/coach/conversations/" + conversationId));
        assertThat(thread.path("title").asText()).isEqualTo("Should I squat heavy?");
        assertThat(thread.path("messages").size()).isEqualTo(2);
        assertThat(thread.path("messages").get(0).path("role").asText()).isEqualTo("user");
        assertThat(thread.path("messages").get(1).path("role").asText()).isEqualTo("assistant");

        // A second turn carries the first as history.
        assertStatus(postAs(user, base, "{\"content\":\"And deadlifts?\"}", "conv-key-2"), 200);
        assertThat(fake().lastCoachContext()).contains("conversation_history").contains("Should I squat heavy?");

        // Replaying the same key returns the stored answer without another provider call.
        int callsBefore = fake().coachCalls();
        MvcResult replay = postAs(user, base, "{\"content\":\"And deadlifts?\"}", "conv-key-2");
        assertStatus(replay, 200);
        assertThat(json(replay).path("replay").asBoolean()).isTrue();
        assertThat(fake().coachCalls()).isEqualTo(callsBefore);
        assertThat(json(getAs(user, "/api/v1/coach/conversations/" + conversationId)).path("messages").size())
                .isEqualTo(4);

        // Another account sees none of it: read, send and delete are all plain 404s.
        assertStatus(getAs(other, "/api/v1/coach/conversations/" + conversationId), 404);
        assertThat(postAs(other, base, "{\"content\":\"intrude\"}", "conv-key-x").getResponse().getStatus())
                .isEqualTo(404);
        assertStatus(deleteAs(other, "/api/v1/coach/conversations/" + conversationId), 404);

        // The owner deletes; afterwards the thread is gone.
        assertStatus(deleteAs(user, "/api/v1/coach/conversations/" + conversationId), 200);
        assertStatus(getAs(user, "/api/v1/coach/conversations/" + conversationId), 404);
        assertStatus(deleteAs(user, "/api/v1/coach/conversations/" + conversationId), 404);
    }

    @Test
    @DisplayName("memories: CRUD is owner-scoped, kinds are allowlisted, blank content rejected")
    void memoryCrud() throws Exception {
        Session user = register("coach-mem-");
        Session other = register("coach-mem-other-");

        var created = json(postAs(user, "/api/v1/coach/memories",
                "{\"kind\":\"equipment\",\"content\":\"Dumbbells up to 24 kg only\"}"));
        String memoryId = created.path("id").asText();
        assertThat(created.path("kind").asText()).isEqualTo("equipment");

        var updated = json(putAs(user, "/api/v1/coach/memories/" + memoryId,
                "{\"kind\":\"goal\",\"content\":\"Hypertrophy block, 4 days a week\"}"));
        assertThat(updated.path("kind").asText()).isEqualTo("goal");
        assertThat(updated.path("content").asText()).contains("Hypertrophy");

        assertStatus(postAs(user, "/api/v1/coach/memories",
                "{\"kind\":\"allergy\",\"content\":\"Peanuts\"}"), 400);
        assertStatus(postAs(user, "/api/v1/coach/memories",
                "{\"kind\":\"fact\",\"content\":\"   \"}"), 400);

        // Isolation: the other account lists nothing and cannot touch the row.
        assertThat(json(getAs(other, "/api/v1/coach/memories"))).isEmpty();
        assertStatus(putAs(other, "/api/v1/coach/memories/" + memoryId,
                "{\"kind\":\"fact\",\"content\":\"hijacked\"}"), 404);
        assertStatus(deleteAs(other, "/api/v1/coach/memories/" + memoryId), 404);

        assertStatus(deleteAs(user, "/api/v1/coach/memories/" + memoryId), 200);
        assertStatus(deleteAs(user, "/api/v1/coach/memories/" + memoryId), 404);
    }

    @Test
    @DisplayName("provider failure keeps the user turn; retrying the same key resumes without duplicating it")
    void providerFailureResumesOnRetry() throws Exception {
        Session user = register("coach-retry-");
        String conversationId = createConversation(user);
        String base = "/api/v1/coach/conversations/" + conversationId + "/messages";

        fake().use(Mode.TIMEOUT);
        MvcResult failed = postAs(user, base, "{\"content\":\"Why am I plateauing?\"}", "retry-key-1");
        assertThat(failed.getResponse().getStatus()).isIn(502, 503, 504);

        var thread = json(getAs(user, "/api/v1/coach/conversations/" + conversationId));
        assertThat(thread.path("messages").size()).isEqualTo(1);
        assertThat(thread.path("messages").get(0).path("role").asText()).isEqualTo("user");

        fake().use(Mode.SUCCESS);
        MvcResult retried = postAs(user, base, "{\"content\":\"Why am I plateauing?\"}", "retry-key-1");
        assertStatus(retried, 200);
        assertThat(json(retried).path("assistant_message").path("insight").path("summary").asText()).isNotBlank();
        assertThat(json(getAs(user, "/api/v1/coach/conversations/" + conversationId)).path("messages").size())
                .isEqualTo(2);
    }

    @Test
    @DisplayName("proposal lifecycle: catalog enrichment, confirm creates template once, dismiss is terminal")
    void proposalLifecycle() throws Exception {
        Session user = register("coach-proposal-");
        Session other = register("coach-proposal-other-");
        fake().reset();
        fake().use(Mode.SUCCESS_WITH_PROPOSAL);
        String conversationId = createConversation(user);
        String base = "/api/v1/coach/conversations/" + conversationId + "/messages";

        MvcResult sent = postAs(user, base, "{\"content\":\"Give me a push workout\"}", "prop-key-1");
        assertStatus(sent, 200);
        var assistant = json(sent).path("assistant_message");
        String messageId = assistant.path("id").asText();
        var plan = assistant.path("insight").path("proposed_plan");
        assertThat(plan.path("title").asText()).isEqualTo("Push Day Starter");
        assertThat(plan.path("exercises").get(0).path("exercise_id").asText())
                .isEqualTo("e0000000-0000-0000-0000-000000000001");
        assertThat(plan.path("exercises").get(1).path("exercise_id").isNull()).isTrue();
        assertThat(assistant.path("proposal_status").asText()).isEqualTo("pending");
        // Nothing applied yet.
        Integer templatesBefore = jdbc.queryForObject(
                "select count(*) from workout_templates where user_id=CAST(? AS uuid)", Integer.class, user.id());
        assertThat(templatesBefore).isZero();

        String proposalBase = "/api/v1/coach/conversations/" + conversationId + "/messages/" + messageId + "/proposal";
        // Confirm is blocked while an exercise is unmatched.
        assertStatus(postAs(other, proposalBase + "/confirm", "{}"), 404);
        assertStatus(postAs(user, proposalBase + "/confirm", "{}"), 409);

        // Dismiss resolves it; confirming afterwards conflicts.
        assertStatus(postAs(user, proposalBase + "/dismiss", "{}"), 200);
        assertStatus(postAs(user, proposalBase + "/confirm", "{}"), 409);
        assertThat(json(getAs(user, "/api/v1/coach/conversations/" + conversationId))
                .path("messages").get(1).path("proposal_status").asText()).isEqualTo("dismissed");
    }

    @Test
    @DisplayName("confirming a fully-matched proposal creates the template and cannot be repeated")
    void confirmCreatesTemplate() throws Exception {
        Session user = register("coach-prop-ok-");
        fake().use(Mode.SUCCESS_WITH_PROPOSAL);
        String conversationId = createConversation(user);
        String base = "/api/v1/coach/conversations/" + conversationId + "/messages";
        String messageId = json(postAs(user, base, "{\"content\":\"plan please\"}", "prop-key-9"))
                .path("assistant_message").path("id").asText();
        // Remove the unmatched exercise from the stored proposal, as a matched-only plan would look.
        jdbc.update("update coach_messages set insight = jsonb_set(insight, '{proposed_plan,exercises,1}', 'null')"
                + " where id=CAST(? AS uuid)", messageId);
        jdbc.update("update coach_messages set insight = jsonb_set(insight, '{proposed_plan,exercises}',"
                + " (insight->'proposed_plan'->'exercises'->0) || '[]'::jsonb) where id=CAST(? AS uuid)", messageId);

        String proposalBase = "/api/v1/coach/conversations/" + conversationId + "/messages/" + messageId + "/proposal";
        MvcResult confirmed = postAs(user, proposalBase + "/confirm", "{}");
        assertStatus(confirmed, 200);
        assertThat(json(confirmed).path("proposal_status").asText()).isEqualTo("applied");
        String templateId = json(confirmed).path("template_id").asText();
        assertThat(jdbc.queryForObject("select name from workout_templates where id=CAST(? AS uuid)",
                String.class, templateId)).isEqualTo("Push Day Starter");
        assertThat(jdbc.queryForObject("select count(*) from workout_template_exercises where template_id=CAST(? AS uuid)",
                Integer.class, templateId)).isEqualTo(1);

        assertStatus(postAs(user, proposalBase + "/confirm", "{}"), 409);
        assertStatus(postAs(user, proposalBase + "/dismiss", "{}"), 409);
    }

    @Test
    @DisplayName("turn validation: blank content and bad windows are 400s that persist nothing")
    void turnValidation() throws Exception {
        Session user = register("coach-turnvalid-");
        fake().use(Mode.SUCCESS);
        fake().reset();
        String conversationId = createConversation(user);
        String base = "/api/v1/coach/conversations/" + conversationId + "/messages";

        assertStatus(postAs(user, base, "{\"content\":\"   \"}"), 400);
        assertStatus(postAs(user, base, "{\"content\":\"hi\",\"window_days\":14}"), 400);
        assertThat(fake().coachCalls()).isZero();
        assertThat(json(getAs(user, "/api/v1/coach/conversations/" + conversationId)).path("messages").size())
                .isZero();
    }
}
