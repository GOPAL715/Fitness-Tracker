package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AiAssertions;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * V30 fasting periods: start/end/delete lifecycle, one running fast per account,
 * owner-scoped reads and writes, and sane-timestamp validation.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class FastingAcceptanceTest extends AiAssertions {

    private MvcResult postAs(Session s, String path, String body) throws Exception {
        return call(s, post(path).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private MvcResult deleteAs(Session s, String path) throws Exception {
        return mvc.perform(delete(path).header("Authorization", "Bearer " + s.access())).andReturn();
    }

    @Test
    @DisplayName("fasting lifecycle: one active fast, owner-scoped, validated timestamps")
    void fastingLifecycle() throws Exception {
        Session user = register("fasting-");
        Session other = register("fasting-other-");

        var started = json(postAs(user, "/api/v1/fasting/start", "{\"target_hours\":16}"));
        assertStatus(postAs(user, "/api/v1/fasting/start", "{\"target_hours\":18}"), 409);
        String id = started.path("id").asText();
        assertThat(started.path("target_hours").asInt()).isEqualTo(16);
        assertThat(started.path("running").asBoolean()).isTrue();
        assertThat(started.path("ended_at").isNull()).isTrue();

        // The other account sees nothing and cannot end or delete the row (plain 404s).
        assertThat(json(getAs(other, "/api/v1/fasting"))).isEmpty();
        assertStatus(postAs(other, "/api/v1/fasting/" + id + "/end", "{}"), 404);
        assertStatus(deleteAs(other, "/api/v1/fasting/" + id), 404);

        // Target range is enforced.
        assertStatus(postAs(user, "/api/v1/fasting/start", "{\"target_hours\":99}"), 400);

        var ended = json(postAs(user, "/api/v1/fasting/" + id + "/end", "{}"));
        assertThat(ended.path("running").asBoolean()).isFalse();
        assertThat(ended.path("ended_at").isNull()).isFalse();
        assertStatus(postAs(user, "/api/v1/fasting/" + id + "/end", "{}"), 409);

        // A completed fast no longer blocks a new one; future timestamps are rejected.
        assertStatus(postAs(user, "/api/v1/fasting/start", "{\"started_at\":\"2999-01-01T00:00:00Z\"}"), 400);
        var again = json(postAs(user, "/api/v1/fasting/start", "{\"target_hours\":20}"));
        String againId = again.path("id").asText();
        assertThat(json(getAs(user, "/api/v1/fasting"))).hasSize(2);

        assertStatus(deleteAs(user, "/api/v1/fasting/" + againId), 200);
        assertStatus(deleteAs(user, "/api/v1/fasting/" + againId), 404);
        assertThat(json(getAs(user, "/api/v1/fasting"))).hasSize(1);
    }
}
