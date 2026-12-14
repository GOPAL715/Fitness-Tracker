package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * V40 ICS calendar feeds: token lifecycle, public-by-token feed content built from
 * reminders + weekly plan, revocation, and hash-only storage.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class CalendarFeedAcceptanceTest extends AbstractAcceptanceTest {

    private MvcResult postAs(Session s, String path, String body) throws Exception {
        return mvc.perform(post(path).header("Authorization", "Bearer " + s.access())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
    }

    @Test
    @DisplayName("feed renders reminders and weekly plan; token rotation and revocation work")
    void feedLifecycle() throws Exception {
        Session user = register("calfeed-");

        assertStatus(postAs(user, "/api/v1/reminders",
                "{\"type\":\"WORKOUT\",\"title\":\"Morning, workout; go\",\"message\":\"Leg day\","
                        + "\"scheduled_time\":\"07:30:00\",\"days_of_week\":\"1,3,5\",\"enabled\":true,"
                        + "\"timezone\":\"UTC\",\"recurrence\":\"WEEKLY\"}"), 200);
        assertStatus(postAs(user, "/api/v1/plan-sessions",
                "{\"day_index\":1,\"title\":\"Tuesday Intervals\",\"workout_type\":\"Running\","
                        + "\"intensity\":\"Hard\",\"duration_minutes\":40,\"completed\":false}"), 200);

        MvcResult created = postAs(user, "/api/v1/calendar/token", "{}");
        assertStatus(created, 200);
        JsonNode createdBody = json(created);
        String raw = createdBody.path("token").asText();
        assertThat(raw).matches("[0-9a-f]{48}");
        assertThat(createdBody.path("feed_path").asText()).endsWith(raw + ".ics");
        // Only the hash is stored.
        assertThat(jdbc.queryForList("select token_hash from calendar_tokens").stream()
                .map(r -> String.valueOf(r.get("token_hash")))).noneMatch(raw::equals);

        // Public by token: no Authorization header needed.
        MvcResult feed = mvc.perform(get("/api/v1/calendar/feed/" + raw + ".ics")).andReturn();
        assertStatus(feed, 200);
        String ics = feed.getResponse().getContentAsString();
        assertThat(feed.getResponse().getContentType()).contains("text/calendar");
        assertThat(ics).contains("BEGIN:VCALENDAR").contains("VERSION:2.0");
        assertThat(ics).contains("SUMMARY:Morning\\, workout\\; go");
        assertThat(ics).contains("SUMMARY:Tuesday Intervals");
        assertThat(ics).contains("RRULE:FREQ=WEEKLY;BYDAY=TU");
        assertThat(ics).contains("END:VCALENDAR");

        // Unknown token is a plain 404.
        assertStatus(mvc.perform(get("/api/v1/calendar/feed/" + "0".repeat(48) + ".ics")).andReturn(), 404);

        // Revoke, then the same URL is dead.
        assertStatus(mvc.perform(delete("/api/v1/calendar/token")
                .header("Authorization", "Bearer " + user.access())).andReturn(), 200);
        assertStatus(mvc.perform(get("/api/v1/calendar/feed/" + raw + ".ics")).andReturn(), 404);
    }

    @Test
    @DisplayName("token management requires auth")
    void tokenManagementRequiresAuth() throws Exception {
        assertUnauthenticated(post("/api/v1/calendar/token"));
        assertUnauthenticated(delete("/api/v1/calendar/token"));
    }
}
