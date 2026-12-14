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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * V39 native push devices: registration upsert moves a token to its current owner,
 * deletion is owner-scoped, and tokens are never echoed back.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class NativePushAcceptanceTest extends AbstractAcceptanceTest {

    private MvcResult postAs(Session s, String path, String body) throws Exception {
        return mvc.perform(post(path).header("Authorization", "Bearer " + s.access())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
    }

    private MvcResult deleteAs(Session s, String token) throws Exception {
        return mvc.perform(delete("/api/v1/push/devices").header("Authorization", "Bearer " + s.access())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"token\":\"" + token + "\"}")).andReturn();
    }

    private String ownerOf(String token) {
        return jdbc.queryForList("select user_id from native_push_devices where token=?", token)
                .stream().findFirst().map(r -> String.valueOf(r.get("user_id"))).orElse(null);
    }

    @Test
    @DisplayName("device registration upserts by token and moves ownership; delete is owner-scoped")
    void deviceLifecycle() throws Exception {
        Session a = register("npush-a-");
        Session b = register("npush-b-");

        MvcResult reg = postAs(a, "/api/v1/push/devices",
                "{\"token\":\"fcm-token-123\",\"platform\":\"android\"}");
        assertStatus(reg, 200);
        assertThat(reg.getResponse().getContentAsString()).doesNotContain("fcm-token-123");
        assertThat(ownerOf("fcm-token-123")).isEqualTo(a.id());

        // Same token from another account (phone changed hands): ownership moves.
        assertStatus(postAs(b, "/api/v1/push/devices",
                "{\"token\":\"fcm-token-123\",\"platform\":\"ios\"}"), 200);
        assertThat(ownerOf("fcm-token-123")).isEqualTo(b.id());

        // The previous owner can no longer delete it; the current owner can.
        JsonNode removedByA = json(deleteAs(a, "fcm-token-123"));
        assertThat(removedByA.path("removed").asBoolean()).isFalse();
        JsonNode removedByB = json(deleteAs(b, "fcm-token-123"));
        assertThat(removedByB.path("removed").asBoolean()).isTrue();
        assertThat(ownerOf("fcm-token-123")).isNull();
    }

    @Test
    @DisplayName("registration validates the body and requires auth")
    void validationAndAuth() throws Exception {
        Session a = register("npush-val-");
        assertThat(postAs(a, "/api/v1/push/devices", "{\"token\":\"  \"}")
                .getResponse().getStatus()).isEqualTo(400);
        assertThat(postAs(a, "/api/v1/push/devices",
                "{\"token\":\"tok\",\"platform\":\"windows\"}").getResponse().getStatus()).isEqualTo(400);
        assertUnauthenticated(post("/api/v1/push/devices"));
    }
}
