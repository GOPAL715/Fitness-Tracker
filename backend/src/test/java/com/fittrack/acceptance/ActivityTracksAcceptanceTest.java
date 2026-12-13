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
 * V31 activity tracks: server-side distance from points, shape validation,
 * owner-scoped get/list/delete.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class ActivityTracksAcceptanceTest extends AiAssertions {

    private MvcResult postAs(Session s, String path, String body) throws Exception {
        return call(s, post(path).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private MvcResult deleteAs(Session s, String path) throws Exception {
        return mvc.perform(delete(path).header("Authorization", "Bearer " + s.access())).andReturn();
    }

    private static final String TRACK =
            "{\"activity_type\":\"run\",\"started_at\":\"2026-12-01T06:00:00Z\",\"ended_at\":\"2026-12-01T06:10:00Z\","
                    + "\"points\":[{\"lat\":0.0,\"lng\":0.0,\"t\":1796104800},"
                    + "{\"lat\":0.001,\"lng\":0.0,\"t\":1796105100},"
                    + "{\"lat\":0.002,\"lng\":0.0,\"t\":1796105400}]}";

    @Test
    @DisplayName("tracks: server computes distance, validates shape, owner-scoped")
    void trackLifecycle() throws Exception {
        Session user = register("track-");
        Session other = register("track-other-");

        var created = json(postAs(user, "/api/v1/activities", TRACK));
        assertStatus(postAs(user, "/api/v1/activities", TRACK), 200);
        String id = created.path("id").asText();
        // Two 0.001-degree latitude segments ≈ 222 m, recomputed server-side.
        assertThat(created.path("distance_m").asInt()).isBetween(220, 225);
        assertThat(created.path("duration_seconds").asLong()).isEqualTo(600);
        assertThat(created.path("points").size()).isEqualTo(3);
        assertThat(created.path("activity_type").asText()).isEqualTo("run");

        // Shape validation: bad type, out-of-range latitude, backwards time, ended before start.
        assertStatus(postAs(user, "/api/v1/activities", TRACK.replace("\"run\"", "\"fly\"")), 400);
        assertStatus(postAs(user, "/api/v1/activities", TRACK.replace("\"lat\":0.0", "\"lat\":999.0")), 400);
        assertStatus(postAs(user, "/api/v1/activities",
                TRACK.replace("1796105100", "1796104700")), 400);
        assertStatus(postAs(user, "/api/v1/activities",
                TRACK.replace("2026-12-01T06:10:00Z", "2026-12-01T05:00:00Z")), 400);

        // Owner-scoped: the other account lists nothing and gets plain 404s.
        assertThat(json(getAs(other, "/api/v1/activities"))).isEmpty();
        assertStatus(getAs(other, "/api/v1/activities/" + id), 404);
        assertStatus(deleteAs(other, "/api/v1/activities/" + id), 404);

        // List summaries carry no points payload bloat beyond the count.
        var list = json(getAs(user, "/api/v1/activities"));
        assertThat(list.size()).isEqualTo(2);
        assertThat(list.get(0).path("point_count").asInt()).isEqualTo(3);

        assertStatus(deleteAs(user, "/api/v1/activities/" + id), 200);
        assertStatus(getAs(user, "/api/v1/activities/" + id), 404);
    }
}
