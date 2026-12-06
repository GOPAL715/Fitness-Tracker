package com.fittrack.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.fittrack.auth.AuthMailer;
import com.fittrack.reminder.WeeklyDigestService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

/**
 * Opt-in social surface: the weekly leaderboard only lists users who turned it on, and the
 * weekly digest email only goes to users who asked for it.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class SocialDigestAcceptanceTest extends AbstractAcceptanceTest {

    @MockBean
    private AuthMailer mailer;

    @Autowired
    private WeeklyDigestService digest;

    @Test
    @DisplayName("leaderboard lists only opt-in users, ranked by this week's sessions")
    void leaderboardOnlyOptIn() throws Exception {
        Session optedIn = register("board-in-");
        Session optedOut = register("board-out-");
        jdbc.update("update fitness_profile set leaderboard_opt_in=true where user_id=CAST(? AS uuid)",
                optedIn.id());
        for (int i = 0; i < 2; i++) {
            jdbc.update("insert into workout_sessions(id,user_id,title,started_at,duration_minutes) "
                            + "values (?,CAST(? AS uuid),?,now(),45)",
                    UUID.randomUUID(), optedIn.id(), "Board Session");
        }
        jdbc.update("insert into workout_sessions(id,user_id,title,started_at,duration_minutes) "
                        + "values (?,CAST(? AS uuid),?,now(),30)",
                UUID.randomUUID(), optedOut.id(), "Quiet Session");

        MvcResult result = getAs(optedOut, "/api/v1/leaderboard/weekly");
        assertStatus(result, 200);
        JsonNode rows = json(result);
        assertThat(rows.size()).isEqualTo(1);
        assertThat(rows.get(0).path("sessions").asLong()).isEqualTo(2);
        assertThat(rows.get(0).path("minutes").asLong()).isEqualTo(90);
    }

    @Test
    @DisplayName("weekly digest mails only opt-in users, with their real numbers")
    void weeklyDigestHonoursOptIn() throws Exception {
        Session optedIn = register("digest-in-");
        register("digest-out-");
        jdbc.update("insert into workout_sessions(id,user_id,title,started_at,duration_minutes) "
                        + "values (?,CAST(? AS uuid),?,now(),45)",
                UUID.randomUUID(), optedIn.id(), "Digest Session");
        jdbc.update("insert into daily_metrics(id,user_id,metric_date,steps,sleep_hours) "
                        + "values (gen_random_uuid(),CAST(? AS uuid),current_date,9000,7.5)", optedIn.id());

        MvcResult put = mvc.perform(put("/api/v1/notification-preferences/weekly-digest")
                        .header("Authorization", "Bearer " + optedIn.access())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("enabled", true))))
                .andReturn();
        assertStatus(put, 200);
        assertThat(json(getAs(optedIn, "/api/v1/notification-preferences/weekly-digest"))
                .path("enabled").asBoolean()).isTrue();

        Mockito.clearInvocations(mailer);
        int sent = digest.sendWeeklyDigests();
        assertThat(sent).isEqualTo(1);
        ArgumentCaptor<String> bodies = ArgumentCaptor.forClass(String.class);
        Mockito.verify(mailer, Mockito.times(1)).send(anyString(), eq("Your AI FitTrack weekly summary"), bodies.capture());
        assertThat(bodies.getValue()).contains("1 sessions").contains("9000");
    }
}
