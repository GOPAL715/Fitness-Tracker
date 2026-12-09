package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MvcResult;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;

/**
 * Avatar upload/read/delete, barcode catalogue lookup, and CSV metrics import.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class AccountFeaturesAcceptanceTest extends AbstractAcceptanceTest {

    @Test
    @DisplayName("avatar: upload, read back your own, remove")
    void avatarLifecycle() throws Exception {
        Session session = register("avatar-");
        byte[] png = {(byte) 0x89, 'P', 'N', 'G', 1, 2, 3};

        MvcResult upload = mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, "/api/v1/me/avatar")
                        .file(new MockMultipartFile("file", "a.png", "image/png", png))
                        .header("Authorization", "Bearer " + session.access()))
                .andReturn();
        assertStatus(upload, 200);
        assertThat(json(upload).path("hasAvatar").asBoolean()).isTrue();
        assertThat(json(getAs(session, "/api/v1/auth/me")).path("hasAvatar").asBoolean()).isTrue();

        MvcResult read = getAs(session, "/api/v1/me/avatar");
        assertStatus(read, 200);
        assertThat(read.getResponse().getContentType()).contains("image/png");
        assertThat(read.getResponse().getContentAsByteArray()).isEqualTo(png);

        // A non-image upload is refused.
        assertStatus(mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, "/api/v1/me/avatar")
                        .file(new MockMultipartFile("file", "a.txt", "text/plain", "hi".getBytes(StandardCharsets.UTF_8)))
                        .header("Authorization", "Bearer " + session.access()))
                .andReturn(), 400);

        assertStatus(call(session, org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete("/api/v1/me/avatar")), 200);
        assertStatus(getAs(session, "/api/v1/me/avatar"), 404);
    }

    @Test
    @DisplayName("barcode: known code resolves, unknown code is a clean 404")
    void barcodeLookup() throws Exception {
        Session session = register("barcode-");
        jdbc.update("insert into foods(id,name,barcode,calories,protein_g,carbs_g,fat_g) "
                        + "values (?,?,?,100,1,20,2)",
                UUID.randomUUID(), "Barcode Oats", "012345678905");

        MvcResult found = getAs(session, "/api/v1/foods/barcode/012345678905");
        assertStatus(found, 200);
        assertThat(json(found).path("name").asText()).isEqualTo("Barcode Oats");

        assertStatus(getAs(session, "/api/v1/foods/barcode/999999999999"), 404);
    }

    @Test
    @DisplayName("csv import: good rows land, bad rows are reported, blanks never wipe data")
    void csvMetricsImport() throws Exception {
        Session session = register("csv-");
        String csv = "metric_date,steps,sleep_hours,water_oz\n"
                + "2026-12-01,9000,7.5,64\n"
                + "not-a-date,100,7,16\n"
                + "2026-12-02,7500,6.5,\n";

        MvcResult result = mvc.perform(multipart("/api/v1/me/import/metrics")
                        .file(new MockMultipartFile("file", "m.csv", "text/csv", csv.getBytes(StandardCharsets.UTF_8)))
                        .header("Authorization", "Bearer " + session.access()))
                .andReturn();
        assertStatus(result, 200);
        assertThat(json(result).path("imported").asInt()).isEqualTo(2);
        assertThat(json(result).path("skipped").asInt()).isEqualTo(1);
        assertThat(json(result).path("errors").size()).isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "select steps from daily_metrics where user_id=CAST(? AS uuid) and metric_date='2026-12-01'",
                Integer.class, session.id())).isEqualTo(9000);

        // Re-import with a blank steps cell: coalesce keeps the stored measurement.
        String again = "metric_date,steps,sleep_hours\n2026-12-01,,8.0\n";
        assertStatus(mvc.perform(multipart("/api/v1/me/import/metrics")
                        .file(new MockMultipartFile("file", "m2.csv", "text/csv", again.getBytes(StandardCharsets.UTF_8)))
                        .header("Authorization", "Bearer " + session.access()))
                .andReturn(), 200);
        assertThat(jdbc.queryForObject(
                "select steps from daily_metrics where user_id=CAST(? AS uuid) and metric_date='2026-12-01'",
                Integer.class, session.id())).isEqualTo(9000);
        assertThat(jdbc.queryForObject(
                "select sleep_hours from daily_metrics where user_id=CAST(? AS uuid) and metric_date='2026-12-01'",
                java.math.BigDecimal.class, session.id()).doubleValue()).isEqualTo(8.0);
    }

    @Test
    @DisplayName("csv export: canonical rows download as text/csv with the import header")
    void csvMetricsExport() throws Exception {
        Session session = register("csv-export-");
        jdbc.update("insert into daily_metrics(id,user_id,metric_date,steps,sleep_hours,water_oz) "
                        + "values (gen_random_uuid(),CAST(? AS uuid),'2026-12-05',9000,7.5,64)",
                session.id());

        MvcResult result = getAs(session, "/api/v1/me/export/metrics.csv");
        assertStatus(result, 200);
        assertThat(result.getResponse().getContentType()).contains("text/csv");
        assertThat(result.getResponse().getHeader("Content-Disposition")).contains("fittrack-metrics.csv");
        String body = result.getResponse().getContentAsString();
        assertThat(body).startsWith("metric_date,steps,sleep_hours,water_oz,");
        assertThat(body).contains("2026-12-05,9000,7.5,64,");
    }

    @Test
    @DisplayName("malformed multipart (no file part) is a 400, never a 500")
    void malformedMultipartIs400() throws Exception {
        Session session = register("multipart-");
        MvcResult result = mvc.perform(multipart(org.springframework.http.HttpMethod.PUT, "/api/v1/me/avatar")
                        .header("Authorization", "Bearer " + session.access()))
                .andReturn();
        assertStatus(result, 400);

        // A JSON body where multipart is required is a 415, also never a 500.
        MvcResult wrongType = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .put("/api/v1/me/avatar")
                        .header("Authorization", "Bearer " + session.access())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andReturn();
        assertStatus(wrongType, 415);
    }
}
