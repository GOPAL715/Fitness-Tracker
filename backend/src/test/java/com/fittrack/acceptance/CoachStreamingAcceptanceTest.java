package com.fittrack.acceptance;

import com.fittrack.acceptance.support.FakeAiProvider;
import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;

/**
 * Product decisions, 2026-12-14: SSE streaming for the Coach (insights + chat turns) and
 * the deterministic output-safety check. The stream must deliver the identical payload
 * the classic endpoints return; unsafe provider text must never reach the user.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class CoachStreamingAcceptanceTest extends AbstractAcceptanceTest {

    @Autowired
    FakeAiProvider ai;

    private MvcResult postAs(Session s, String path, String body) throws Exception {
        return mvc.perform(post(path).header("Authorization", "Bearer " + s.access())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
    }

    /**
     * Starts the SSE request and polls the (already-committed) mock response until the
     * async emitter has flushed its terminal event. MockMvc's asyncDispatch re-enters the
     * security filter chain against a committed response, which is a test-harness artifact
     * for SseEmitter; polling the response content asserts the same wire behaviour.
     */
    private String dispatchStream(Session s, String path, String body) throws Exception {
        MvcResult started = mvc.perform(post(path).header("Authorization", "Bearer " + s.access())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(request().asyncStarted())
                .andReturn();
        long deadline = System.currentTimeMillis() + 15_000;
        String content = "";
        while (System.currentTimeMillis() < deadline) {
            content = started.getResponse().getContentAsString();
            if (content.contains("event:result") || content.contains("event:error")) break;
            Thread.sleep(50);
        }
        assertThat(started.getResponse().getStatus()).isEqualTo(200);
        return content;
    }

    @Test
    @DisplayName("insights stream delivers the same payload as the classic endpoint")
    void insightsStreamDeliversResultEvent() throws Exception {
        Session user = register("coach-stream-");
        ai.reset();
        ai.use(FakeAiProvider.Mode.SUCCESS);

        String body = dispatchStream(user, "/api/v1/coach/insights/stream", "{\"window_days\":7}");
        assertThat(body).contains("event:started").contains("event:result").contains("event:token");
        assertThat(body).contains("trained consistently this week");
    }

    @Test
    @DisplayName("unsafe provider text is withheld by the safety check, classic and stream alike")
    void unsafePayloadIsWithheld() throws Exception {
        Session user = register("coach-unsafe-");
        ai.reset();
        ai.use(FakeAiProvider.Mode.SUCCESS_UNSAFE);

        MvcResult classic = postAs(user, "/api/v1/coach/insights", "{\"window_days\":7}");
        assertStatus(classic, 200);
        String classicBody = classic.getResponse().getContentAsString();
        assertThat(classicBody).contains("withheld by FitTrack's safety check");
        assertThat(classicBody).doesNotContain("tendinitis").doesNotContain("400 mg");

        String streamed = dispatchStream(user, "/api/v1/coach/insights/stream", "{\"window_days\":7}");
        assertThat(streamed).contains("event:result").contains("withheld by FitTrack's safety check");
        assertThat(streamed).doesNotContain("tendinitis").doesNotContain("400 mg");
    }

    @Test
    @DisplayName("chat stream persists the turn and streams the assistant result")
    void conversationStreamDeliversAssistantMessage() throws Exception {
        Session user = register("coach-chat-stream-");
        ai.reset();
        ai.use(FakeAiProvider.Mode.SUCCESS);

        String conversationId = json(postAs(user, "/api/v1/coach/conversations", "{}"))
                .path("id").asText();
        String body = dispatchStream(user,
                "/api/v1/coach/conversations/" + conversationId + "/messages/stream",
                "{\"content\":\"How did I train this week?\",\"window_days\":7}");
        assertThat(body).contains("event:result").contains("event:token").contains("assistant_message");
        assertThat(body).contains("trained consistently this week");
    }
}
