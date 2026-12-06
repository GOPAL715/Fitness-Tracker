package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Free-plan entitlements: daily ceilings on AI scans and coach insights; Pro (plan mirror)
 * lifts them. The fake AI provider answers successfully, so limits are the only refusal.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class EntitlementsAcceptanceTest extends AbstractAcceptanceTest {

    private static final byte[] JPEG = {(byte) 0xff, (byte) 0xd8, (byte) 0xff, 1};

    private MvcResult upload(Session user) throws Exception {
        return mvc.perform(multipart("/api/v1/food-scans")
                        .file(new MockMultipartFile("file", "meal.jpg", "image/jpeg", JPEG))
                        .header("Authorization", "Bearer " + user.access()))
                .andReturn();
    }

    private MvcResult coach(Session user) throws Exception {
        return mvc.perform(post("/api/v1/coach/insights")
                        .header("Authorization", "Bearer " + user.access())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of()))).andReturn();
    }

    private void upgradeToPro(Session user) {
        jdbc.update("update app_users set plan='pro' where id=CAST(? AS uuid)", user.id());
    }

    @Test
    @DisplayName("entitlements: the 6th free food scan is refused; Pro lifts the ceiling")
    void freeScanLimit() throws Exception {
        Session user = register("ent-scan-");
        for (int i = 0; i < 5; i++) {
            assertThat(upload(user).getResponse().getStatus()).isIn(200, 201);
        }
        MvcResult blocked = upload(user);
        assertThat(blocked.getResponse().getStatus()).isEqualTo(429);
        assertThat(blocked.getResponse().getContentAsString()).contains("Free plan");

        upgradeToPro(user);
        assertThat(upload(user).getResponse().getStatus()).isIn(200, 201);
    }

    @Test
    @DisplayName("entitlements: the 6th free coach insight is refused; Pro lifts the ceiling")
    void freeCoachLimit() throws Exception {
        Session user = register("ent-coach-");
        for (int i = 0; i < 5; i++) {
            assertStatus(coach(user), 200);
        }
        MvcResult blocked = coach(user);
        assertThat(blocked.getResponse().getStatus()).isEqualTo(429);
        assertThat(blocked.getResponse().getContentAsString()).contains("Free plan");

        upgradeToPro(user);
        assertStatus(coach(user), 200);
        assertThat(UUID.fromString(user.id())).isNotNull();
    }
}
