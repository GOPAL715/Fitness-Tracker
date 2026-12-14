package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Friends and challenges: request/accept/decline lifecycle with per-pair direction
 * checks, owner-scoped visibility, challenge creation, invitation restricted to
 * accepted friends, join/leave, and leaderboard progress computed from the actual
 * workout/step data inside the challenge window.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class SocialAcceptanceTest extends AbstractAcceptanceTest {

    private static final String BENCH = "e0000000-0000-0000-0000-000000000001";

    private Session registerWithEmail(String email) throws Exception {
        MvcResult result = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("email", email, "password", "StrongPass123!"))))
                .andReturn();
        assertStatus(result, 200);
        JsonNode body = json(result);
        return new Session(body.path("user").path("id").asText(), body.path("access_token").asText(),
                body.path("refresh_token").asText(null));
    }

    private MvcResult postAs(Session s, String path, String body) throws Exception {
        return mvc.perform(post(path).header("Authorization", "Bearer " + s.access())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
    }

    private JsonNode search(Session s, String email) throws Exception {
        return json(getAs(s, "/api/v1/friends/search?email=" + email));
    }

    private void befriend(Session a, Session b) throws Exception {
        String requestId = json(postAs(a, "/api/v1/friends/requests",
                "{\"addressee_id\":\"" + b.id() + "\"}")).path("request_id").asText();
        assertStatus(postAs(b, "/api/v1/friends/requests/" + requestId + "/accept", "{}"), 200);
    }

    private void seedSession(Session s, String date, int minutes) throws Exception {
        String body = "{\"session\":{\"title\":\"Social seed\",\"workout_type\":\"Strength\","
                + "\"session_date\":\"" + date + "\",\"duration_minutes\":" + minutes + ","
                + "\"perceived_effort\":7,\"notes\":null,\"completed\":true},"
                + "\"exercises\":[{\"exercise_id\":\"" + BENCH + "\",\"order_index\":0,\"notes\":null,"
                + "\"sets\":[{\"set_number\":1,\"reps\":5,\"weight\":100,\"rpe\":8,\"completed\":true}]}]}";
        assertStatus(postAs(s, "/api/v1/workout-sessions/complete", body), 200);
    }

    @Test
    @DisplayName("friend request lifecycle: search states, accept rights, decline and revive, removal")
    void friendLifecycle() throws Exception {
        Session a = registerWithEmail("social-a@example.test");
        Session b = registerWithEmail("social-b@example.test");
        Session c = registerWithEmail("social-c@example.test");

        // Search reports the relationship from the caller's side.
        assertThat(search(a, "social-b@example.test").get(0).path("status").asText()).isEqualTo("none");
        assertThat(search(a, "nobody@example.test")).isEmpty();
        assertThat(search(a, "social-a@example.test"))
                .as("self is excluded from search").isEmpty();

        // A sends; B cannot be impersonated by a third party answering for them.
        JsonNode sent = json(postAs(a, "/api/v1/friends/requests", "{\"addressee_id\":\"" + b.id() + "\"}"));
        assertStatus(postAs(a, "/api/v1/friends/requests", "{\"addressee_id\":\"" + b.id() + "\"}"), 409);
        String requestId = sent.path("request_id").asText();
        assertThat(search(a, "social-b@example.test").get(0).path("status").asText()).isEqualTo("outgoing");
        assertThat(search(b, "social-a@example.test").get(0).path("status").asText()).isEqualTo("incoming");
        assertThat(json(getAs(b, "/api/v1/friends")).path("incoming").get(0).path("user_id").asText())
                .isEqualTo(a.id());

        assertThat(postAs(a, "/api/v1/friends/requests/" + requestId + "/accept", "{}")
                .getResponse().getStatus()).as("requester cannot accept own request").isEqualTo(404);
        assertStatus(postAs(b, "/api/v1/friends/requests/" + requestId + "/accept", "{}"), 200);
        assertThat(json(getAs(a, "/api/v1/friends")).path("friends").get(0).path("user_id").asText())
                .isEqualTo(b.id());
        assertThat(search(a, "social-b@example.test").get(0).path("status").asText()).isEqualTo("friends");

        // Removal works from either side and clears the friendship.
        assertStatus(mvc.perform(delete("/api/v1/friends/" + b.id())
                .header("Authorization", "Bearer " + a.access())).andReturn(), 200);
        assertThat(json(getAs(a, "/api/v1/friends")).path("friends")).isEmpty();
        assertThat(search(a, "social-b@example.test").get(0).path("status").asText()).isEqualTo("none");

        // Decline keeps the pair; a later re-request revives it as pending again.
        String cRequest = json(postAs(a, "/api/v1/friends/requests",
                "{\"addressee_id\":\"" + c.id() + "\"}")).path("request_id").asText();
        assertStatus(postAs(c, "/api/v1/friends/requests/" + cRequest + "/decline", "{}"), 200);
        assertThat(search(a, "social-c@example.test").get(0).path("status").asText()).isEqualTo("none");
        assertStatus(postAs(a, "/api/v1/friends/requests", "{\"addressee_id\":\"" + c.id() + "\"}"), 200);
        assertThat(search(a, "social-c@example.test").get(0).path("status").asText()).isEqualTo("outgoing");

        // Self-friendship and unknown users are rejected.
        assertThat(postAs(a, "/api/v1/friends/requests", "{\"addressee_id\":\"" + a.id() + "\"}")
                .getResponse().getStatus()).isEqualTo(400);
        assertThat(postAs(a, "/api/v1/friends/requests",
                "{\"addressee_id\":\"" + UUID.randomUUID() + "\"}")
                .getResponse().getStatus()).isEqualTo(404);
    }

    @Test
    @DisplayName("challenge flow: invite friends only, accept to join, leaderboard from real sessions")
    void challengeFlow() throws Exception {
        Session a = registerWithEmail("challenge-a@example.test");
        Session b = registerWithEmail("challenge-b@example.test");
        Session c = registerWithEmail("challenge-c@example.test");
        befriend(a, b);

        MvcResult created = postAs(a, "/api/v1/challenges",
                "{\"title\":\"December Workouts\",\"metric\":\"WORKOUTS\",\"target\":2,\"visibility\":\"public\","
                        + "\"starts_on\":\"2026-12-01\",\"ends_on\":\"2026-12-31\"}");
        assertStatus(created, 200);
        String challengeId = json(created).path("id").asText();
        assertThat(json(created).path("visibility").asText()).isEqualTo("public");
        assertThat(json(created).path("joined").asBoolean()).isTrue();

        seedSession(a, "2026-12-05", 40);
        seedSession(a, "2026-12-10", 40);
        seedSession(b, "2026-12-06", 40);

        // Non-participants cannot even see the challenge detail.
        assertStatus(getAs(c, "/api/v1/challenges/" + challengeId), 404);

        // Invites are for accepted friends only, and only from participants.
        assertThat(postAs(a, "/api/v1/challenges/" + challengeId + "/invite",
                "{\"user_id\":\"" + c.id() + "\"}").getResponse().getStatus())
                .as("C is not A's friend").isEqualTo(400);
        assertStatus(postAs(a, "/api/v1/challenges/" + challengeId + "/invite",
                "{\"user_id\":\"" + b.id() + "\"}"), 200);
        assertThat(postAs(a, "/api/v1/challenges/" + challengeId + "/invite",
                "{\"user_id\":\"" + b.id() + "\"}").getResponse().getStatus())
                .as("duplicate pending invite").isEqualTo(409);

        JsonNode invites = json(getAs(b, "/api/v1/challenges/invites/incoming"));
        assertThat(invites).hasSize(1);
        String inviteId = invites.get(0).path("invite_id").asText();
        assertThat(invites.get(0).path("title").asText()).isEqualTo("December Workouts");

        // A cannot answer B's invite; B can, and lands on the leaderboard behind A.
        assertThat(postAs(a, "/api/v1/challenges/invites/" + inviteId + "/accept", "{}")
                .getResponse().getStatus()).isEqualTo(404);
        assertStatus(postAs(b, "/api/v1/challenges/invites/" + inviteId + "/accept", "{}"), 200);

        JsonNode detail = json(getAs(b, "/api/v1/challenges/" + challengeId));
        JsonNode board = detail.path("leaderboard");
        assertThat(board).hasSize(2);
        assertThat(board.get(0).path("user_id").asText()).isEqualTo(a.id());
        assertThat(board.get(0).path("progress").asInt()).isEqualTo(2);
        assertThat(board.get(0).path("completed").asBoolean()).isTrue();
        assertThat(board.get(1).path("user_id").asText()).isEqualTo(b.id());
        assertThat(board.get(1).path("progress").asInt()).isEqualTo(1);
        assertThat(board.get(1).path("me").asBoolean()).isTrue();

        // Discoverability: C sees the challenge in discover, joins, then can read it.
        assertThat(json(getAs(c, "/api/v1/challenges/discover")).toString())
                .contains(challengeId);
        assertStatus(postAs(c, "/api/v1/challenges/" + challengeId + "/join", "{}"), 200);
        assertStatus(getAs(c, "/api/v1/challenges/" + challengeId), 200);

        // Leaving removes access again.
        assertStatus(mvc.perform(delete("/api/v1/challenges/" + challengeId + "/leave")
                .header("Authorization", "Bearer " + a.access())).andReturn(), 200);
        assertStatus(getAs(a, "/api/v1/challenges/" + challengeId), 404);
    }

    @Test
    @DisplayName("challenge visibility: private by default, hidden from discover, join-by-id 404")
    void challengeVisibilityDefaultsPrivate() throws Exception {
        Session a = registerWithEmail("vis-a@example.test");
        Session b = registerWithEmail("vis-b@example.test");

        // No visibility field: the creator opted into nothing, so the challenge is private.
        MvcResult created = postAs(a, "/api/v1/challenges",
                "{\"title\":\"Private Goal\",\"metric\":\"WORKOUTS\",\"target\":2,"
                        + "\"starts_on\":\"2026-12-01\",\"ends_on\":\"2026-12-31\"}");
        assertStatus(created, 200);
        assertThat(json(created).path("visibility").asText()).isEqualTo("private");
        String challengeId = json(created).path("id").asText();

        // A private challenge never appears in another user's discover list...
        assertThat(json(getAs(b, "/api/v1/challenges/discover")).toString())
                .as("private challenges stay out of discover").doesNotContain(challengeId);
        // ...and cannot be joined by guessing its id.
        assertStatus(postAs(b, "/api/v1/challenges/" + challengeId + "/join", "{}"), 404);

        // An unrecognised visibility is rejected, not silently treated as private or public.
        assertThat(postAs(a, "/api/v1/challenges",
                "{\"title\":\"Bad Visibility\",\"metric\":\"WORKOUTS\",\"target\":2,\"visibility\":\"everyone\"}")
                .getResponse().getStatus()).isEqualTo(400);
    }

    @Test
    @DisplayName("steps challenges measure canonical daily steps inside the window")
    void stepsChallengeProgress() throws Exception {
        Session a = registerWithEmail("steps-a@example.test");
        String challengeId = json(postAs(a, "/api/v1/challenges",
                "{\"title\":\"Walk More\",\"metric\":\"STEPS\",\"target\":10000,"
                        + "\"starts_on\":\"2026-12-01\",\"ends_on\":\"2026-12-31\"}"))
                .path("id").asText();

        jdbc.update("insert into daily_metrics(id,user_id,metric_date,steps) values (?,CAST(? AS uuid),?,?)",
                UUID.randomUUID(), a.id(), java.sql.Date.valueOf("2026-12-03"), 6000);
        jdbc.update("insert into daily_metrics(id,user_id,metric_date,steps) values (?,CAST(? AS uuid),?,?)",
                UUID.randomUUID(), a.id(), java.sql.Date.valueOf("2026-12-04"), 5000);
        jdbc.update("insert into daily_metrics(id,user_id,metric_date,steps) values (?,CAST(? AS uuid),?,?)",
                UUID.randomUUID(), a.id(), java.sql.Date.valueOf("2026-11-30"), 9000);

        JsonNode detail = json(getAs(a, "/api/v1/challenges/" + challengeId));
        assertThat(detail.path("mine").asInt())
                .as("only in-window steps count (Nov 30 is outside)")
                .isEqualTo(11000);
        assertThat(detail.path("completed").asBoolean()).isTrue();
    }

    @Test
    @DisplayName("challenge comments: participants post/read in order, authors delete own, outsiders 404")
    void challengeComments() throws Exception {
        Session a = registerWithEmail("comment-a@example.test");
        Session b = registerWithEmail("comment-b@example.test");
        Session c = registerWithEmail("comment-c@example.test");
        befriend(a, b);
        String challengeId = json(postAs(a, "/api/v1/challenges",
                "{\"title\":\"Chatty\",\"metric\":\"WORKOUTS\",\"target\":2,"
                        + "\"starts_on\":\"2026-12-01\",\"ends_on\":\"2026-12-31\"}"))
                .path("id").asText();
        String inviteId = json(postAs(a, "/api/v1/challenges/" + challengeId + "/invite",
                "{\"user_id\":\"" + b.id() + "\"}")).path("invite_id").asText();
        assertStatus(postAs(b, "/api/v1/challenges/invites/" + inviteId + "/accept", "{}"), 200);

        // Non-participants get the same 404 as a missing challenge, for reads and posts alike.
        assertStatus(getAs(c, "/api/v1/challenges/" + challengeId + "/comments"), 404);
        assertThat(postAs(c, "/api/v1/challenges/" + challengeId + "/comments",
                "{\"body\":\"sneaky\"}").getResponse().getStatus()).isEqualTo(404);

        // Blank (after trimming) and overlong bodies are rejected.
        assertThat(postAs(a, "/api/v1/challenges/" + challengeId + "/comments",
                "{\"body\":\"   \"}").getResponse().getStatus()).isEqualTo(400);
        assertThat(postAs(a, "/api/v1/challenges/" + challengeId + "/comments",
                "{\"body\":\"" + "x".repeat(1001) + "\"}").getResponse().getStatus()).isEqualTo(400);

        // A posts (stored trimmed, flagged mine for the author); B posts after.
        JsonNode first = json(postAs(a, "/api/v1/challenges/" + challengeId + "/comments",
                "{\"body\":\"  First leg day done  \"}"));
        assertThat(first.path("body").asText()).isEqualTo("First leg day done");
        assertThat(first.path("mine").asBoolean()).isTrue();
        String firstId = first.path("id").asText();
        assertStatus(postAs(b, "/api/v1/challenges/" + challengeId + "/comments",
                "{\"body\":\"Nice work\"}"), 200);

        JsonNode listForA = json(getAs(a, "/api/v1/challenges/" + challengeId + "/comments"));
        assertThat(listForA.size()).isEqualTo(2);
        assertThat(listForA.get(0).path("author_id").asText()).isEqualTo(a.id());
        assertThat(listForA.get(0).path("mine").asBoolean()).isTrue();
        assertThat(listForA.get(1).path("author_id").asText()).isEqualTo(b.id());
        assertThat(listForA.get(1).path("mine").asBoolean()).isFalse();

        // Only the author may delete: B's attempt on A's comment is a plain 404.
        assertThat(mvc.perform(delete("/api/v1/challenges/" + challengeId + "/comments/" + firstId)
                .header("Authorization", "Bearer " + b.access())).andReturn()
                .getResponse().getStatus()).isEqualTo(404);
        assertStatus(mvc.perform(delete("/api/v1/challenges/" + challengeId + "/comments/" + firstId)
                .header("Authorization", "Bearer " + a.access())).andReturn(), 200);
        assertThat(mvc.perform(delete("/api/v1/challenges/" + challengeId + "/comments/" + firstId)
                .header("Authorization", "Bearer " + a.access())).andReturn()
                .getResponse().getStatus()).isEqualTo(404);
        assertThat(json(getAs(a, "/api/v1/challenges/" + challengeId + "/comments")).size()).isEqualTo(1);

        // Leaving the challenge revokes comment access immediately.
        assertStatus(mvc.perform(delete("/api/v1/challenges/" + challengeId + "/leave")
                .header("Authorization", "Bearer " + b.access())).andReturn(), 200);
        assertStatus(getAs(b, "/api/v1/challenges/" + challengeId + "/comments"), 404);
    }

    @Test
    @DisplayName("friends' activity feed and comments: friends+owner only, author deletes, unfriending revokes")
    void friendsActivityComments() throws Exception {
        Session a = registerWithEmail("activity-a@example.test");
        Session b = registerWithEmail("activity-b@example.test");
        Session c = registerWithEmail("activity-c@example.test");
        befriend(a, b);
        seedSession(b, "2026-12-05", 40);
        String sessionId = jdbc.queryForObject(
                "select id::text from workout_sessions where user_id=CAST(? AS uuid)",
                String.class, java.util.UUID.fromString(b.id()));

        // The feed shows B's completed workout to A (a friend), with a zero comment count.
        JsonNode feed = json(getAs(a, "/api/v1/friends/activity"));
        assertThat(feed.size()).isEqualTo(1);
        assertThat(feed.get(0).path("session_id").asText()).isEqualTo(sessionId);
        assertThat(feed.get(0).path("owner_id").asText()).isEqualTo(b.id());
        assertThat(feed.get(0).path("comment_count").asInt()).isZero();
        // C has no friends: empty feed, and B's activity is a plain 404 to them.
        assertThat(json(getAs(c, "/api/v1/friends/activity"))).isEmpty();
        assertStatus(getAs(c, "/api/v1/friends/activity/" + sessionId + "/comments"), 404);
        assertThat(postAs(c, "/api/v1/friends/activity/" + sessionId + "/comments",
                "{\"body\":\"sneaky\"}").getResponse().getStatus()).isEqualTo(404);

        // Blank bodies are rejected for friends too.
        assertThat(postAs(a, "/api/v1/friends/activity/" + sessionId + "/comments",
                "{\"body\":\"  \"}").getResponse().getStatus()).isEqualTo(400);

        // A (friend) posts; the owner B posts back. Both list in order with mine flags.
        JsonNode first = json(postAs(a, "/api/v1/friends/activity/" + sessionId + "/comments",
                "{\"body\":\"  Beast mode  \"}"));
        assertThat(first.path("body").asText()).isEqualTo("Beast mode");
        assertThat(first.path("mine").asBoolean()).isTrue();
        String firstId = first.path("id").asText();
        assertStatus(postAs(b, "/api/v1/friends/activity/" + sessionId + "/comments",
                "{\"body\":\"Thanks!\"}"), 200);
        JsonNode listForB = json(getAs(b, "/api/v1/friends/activity/" + sessionId + "/comments"));
        assertThat(listForB.size()).isEqualTo(2);
        assertThat(listForB.get(0).path("mine").asBoolean()).isFalse();
        assertThat(listForB.get(1).path("mine").asBoolean()).isTrue();
        assertThat(json(getAs(a, "/api/v1/friends/activity")).get(0).path("comment_count").asInt())
                .isEqualTo(2);

        // Only the author deletes: the owner cannot delete a friend's comment either.
        assertThat(mvc.perform(delete("/api/v1/friends/activity/" + sessionId + "/comments/" + firstId)
                .header("Authorization", "Bearer " + b.access())).andReturn()
                .getResponse().getStatus()).isEqualTo(404);
        assertStatus(mvc.perform(delete("/api/v1/friends/activity/" + sessionId + "/comments/" + firstId)
                .header("Authorization", "Bearer " + a.access())).andReturn(), 200);

        // Unfriending revokes feed and comment access immediately.
        assertStatus(mvc.perform(delete("/api/v1/friends/" + b.id())
                .header("Authorization", "Bearer " + a.access())).andReturn(), 200);
        assertThat(json(getAs(a, "/api/v1/friends/activity"))).isEmpty();
        assertStatus(getAs(a, "/api/v1/friends/activity/" + sessionId + "/comments"), 404);
    }

    @Test
    @DisplayName("challenge validation rejects bad metrics, non-positive targets, and inverted windows")
    void challengeValidation() throws Exception {
        Session a = registerWithEmail("challenge-valid@example.test");
        assertThat(postAs(a, "/api/v1/challenges",
                "{\"title\":\"Bad\",\"metric\":\"PUSHUPS\",\"target\":5}").getResponse().getStatus())
                .isEqualTo(400);
        assertThat(postAs(a, "/api/v1/challenges",
                "{\"title\":\"Bad\",\"metric\":\"WORKOUTS\",\"target\":0}").getResponse().getStatus())
                .isEqualTo(400);
        assertThat(postAs(a, "/api/v1/challenges",
                "{\"title\":\"Bad\",\"metric\":\"WORKOUTS\",\"target\":5,"
                        + "\"starts_on\":\"2026-12-10\",\"ends_on\":\"2026-12-01\"}")
                .getResponse().getStatus()).isEqualTo(400);
    }
}
