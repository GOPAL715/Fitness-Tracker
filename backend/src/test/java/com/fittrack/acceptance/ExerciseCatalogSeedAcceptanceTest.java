package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Regression coverage for the V16 exercise catalog seed migration.
 *
 * <p>An earlier revision of V16 shipped a row whose VALUES list had one value too many for its
 * column list, plus a coda row holding placeholder text. Neither fault is visible to a unit test,
 * but together they make Flyway fail at startup, which then errors out <em>every</em>
 * {@code @SpringBootTest} in the suite instead of the migration's own test - a one-line data
 * mistake surfaced as hundreds of unrelated failures.
 *
 * <p>This class runs as a Spring Boot test so the migration has already been applied by the time
 * these queries run. A malformed VALUES list fails the migration, fails the context, and therefore
 * fails this test directly, which is what makes it a regression test rather than a duplicate
 * assertion. It also pins the shape and coverage of the catalog the Exercise library screen
 * depends on: a row with a blank name or description would render an unusable picker entry.
 *
 * <p>{@code @AutoConfigureMockMvc} is required because {@code AbstractAcceptanceTest} autowires a
 * {@code MockMvc} bean, even though these particular tests only read through {@code JdbcTemplate}.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@AutoConfigureMockMvc
class ExerciseCatalogSeedAcceptanceTest extends AbstractAcceptanceTest {

    /** The nine muscle groups the UI filters on (src/lib/types.ts MUSCLE_GROUPS). */
    private static final List<String> MUSCLE_GROUPS =
            List.of("Chest", "Back", "Shoulders", "Arms", "Legs", "Core", "Cardio", "Full Body", "Mobility");

    /**
     * The ids V16 assigns. These are stable, versioned values, so a change in the seed is a new
     * migration - asserting the exact set catches an accidental edit to an applied migration,
     * which Flyway's checksum guard would reject at runtime anyway.
     */
    private static final List<String> SEEDED_IDS = List.of(
            "e0000000-0000-0000-0000-000000000001",
            "e0000000-0000-0000-0000-000000000002",
            "e0000000-0000-0000-0000-000000000003",
            "e0000000-0000-0000-0000-000000000004",
            "e0000000-0000-0000-0000-000000000005",
            "e0000000-0000-0000-0000-000000000006",
            "e0000000-0000-0000-0000-000000000007",
            "e0000000-0000-0000-0000-000000000008",
            "e0000000-0000-0000-0000-000000000009",
            "e0000000-0000-0000-0000-000000000010",
            "e0000000-0000-0000-0000-000000000011",
            "e0000000-0000-0000-0000-000000000012",
            "e0000000-0000-0000-0000-000000000013",
            "e0000000-0000-0000-0000-000000000014",
            "e0000000-0000-0000-0000-000000000015",
            "e0000000-0000-0000-0000-000000000016",
            "e0000000-0000-0000-0000-000000000017",
            "e0000000-0000-0000-0000-000000000018",
            "e0000000-0000-0000-0000-000000000019",
            "e0000000-0000-0000-0000-000000000020",
            "e0000000-0000-0000-0000-000000000021",
            "e0000000-0000-0000-0000-000000000022",
            "e0000000-0000-0000-0000-000000000023");

    @Test
    @DisplayName("every V16 seed row migrated and applied cleanly")
    void seedRowsExist() {
        for (String id : SEEDED_IDS) {
            Integer count = jdbc.queryForObject(
                    "select count(*) from exercises where id = ?", Integer.class, UUID.fromString(id));
            assertThat(count)
                    .as("exercise " + id + " should have been seeded")
                    .isEqualTo(1);
        }
    }

    @Test
    @DisplayName("the seed covers every muscle group the UI filters on")
    void seedCoversEveryMuscleGroup() {
        for (String group : MUSCLE_GROUPS) {
            Integer count = jdbc.queryForObject(
                    "select count(*) from exercises where muscle_group = ?", Integer.class, group);
            assertThat(count)
                    .as("the catalog should contain at least one " + group + " exercise")
                    .isGreaterThan(0);
        }
    }

    @Test
    @DisplayName("no seeded row has a missing or blank required field")
    void seedHasNoBlankRequiredFields() {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select id, name, description, muscle_group, equipment, difficulty, instructions "
                        + "from exercises where id in ("
                        + "?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        SEEDED_IDS.stream().map(UUID::fromString).toArray());
        assertThat(rows).hasSize(SEEDED_IDS.size());
        for (Map<String, Object> row : rows) {
            for (String column : List.of("name", "description", "muscle_group", "equipment", "difficulty", "instructions")) {
                Object value = row.get(column);
                assertThat(value)
                        .as("exercise " + row.get("id") + " must have a " + column)
                        .isNotNull();
                assertThat(value.toString().trim())
                        .as("exercise " + row.get("id") + " must have a non-blank " + column)
                        .isNotEmpty();
            }
        }
    }

    @Test
    @DisplayName("every seeded exercise carries an animated demo (V22)")
    void seedHasDemoMedia() {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select id, name, video_url from exercises where id in ("
                        + "?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                SEEDED_IDS.stream().map(UUID::fromString).toArray());
        assertThat(rows).hasSize(SEEDED_IDS.size());
        for (Map<String, Object> row : rows) {
            Object url = row.get("video_url");
            assertThat(url)
                    .as("exercise " + row.get("name") + " must catalogue demo media")
                    .isNotNull();
            // V22 vendored looping WebM animations (same-origin) replaced V21's static
            // photos; V23 catalogues filmed Commons demos where they genuinely match.
            // Either way the Demo section must show movement: a .webm animation URL.
            String demo = url.toString();
            assertThat(demo)
                    .as("exercise " + row.get("name") + " demo must be an animation")
                    .endsWith(".webm");
            assertThat(demo.startsWith("/exercises/") || demo.startsWith("https://upload.wikimedia.org/"))
                    .as("exercise " + row.get("name") + " demo must be vendored or Commons-hosted")
                    .isTrue();
        }
    }

    @Test
    @DisplayName("no seeded row carries the placeholder the malformed migration used")
    void noPlaceholderRowsExist() {
        Long count = jdbc.queryForObject(
                "select count(*) from exercises where name = 'Watermelon'", Long.class);
        assertThat(count).isZero();
    }
}
