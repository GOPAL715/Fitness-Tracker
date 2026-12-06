package com.fittrack.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MvcResult;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Account export: the caller's own rows (including child rows reached through parents), and
 * never credential material or anyone else's data.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class AccountExportAcceptanceTest extends AbstractAcceptanceTest {

    @Test
    @DisplayName("export contains the caller's meals and their items, and no secrets or other users' rows")
    void exportContainsOwnDataOnly() throws Exception {
        Session owner = register("export-owner-");
        Session other = register("export-other-");

        UUID meal = UUID.randomUUID();
        jdbc.update("insert into meals(id,user_id,name,source) values (?,CAST(? AS uuid),?,?)",
                meal, owner.id(), "Exportable Lunch", "manual");
        jdbc.update("insert into meal_items(id,meal_id,food_name,grams) values (?,?,?,100)",
                UUID.randomUUID(), meal, "Exportable Rice");
        jdbc.update("insert into meals(id,user_id,name,source) values (?,CAST(? AS uuid),?,?)",
                UUID.randomUUID(), other.id(), "Other Users Secret Meal", "manual");

        MvcResult result = getAs(owner, "/api/v1/me/export");
        assertStatus(result, 200);
        String body = result.getResponse().getContentAsString();
        JsonNode root = json(result);

        assertThat(root.path("user").path("email").asText()).isNotBlank();
        assertThat(root.path("data").path("meals").toString()).contains("Exportable Lunch");
        assertThat(root.path("data").path("meal_items").toString()).contains("Exportable Rice");
        // Nobody else's data, and no credential material of any kind.
        assertThat(body).doesNotContain("Other Users Secret Meal");
        assertThat(body).doesNotContain("password_hash");
        assertThat(body).doesNotContain("token_hash");
        assertThat(body).doesNotContain("refresh_tokens");
        // The starter profile created at registration is part of the export.
        assertThat(root.path("data").path("fitness_profile").size()).isGreaterThanOrEqualTo(1);
    }
}
