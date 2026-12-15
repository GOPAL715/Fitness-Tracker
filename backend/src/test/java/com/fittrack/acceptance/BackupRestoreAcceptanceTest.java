package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Phase 16: database backup and restore readiness.
 *
 * <p>Proves a restored copy is a usable starting point: the same migration chain initializes a
 * clean database, and recorded migration state is reproducible. The target is a second database on
 * the same Testcontainers instance, so no developer or production database is ever touched.
 */
@org.springframework.boot.test.context.SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
class BackupRestoreAcceptanceTest extends AbstractAcceptanceTest {

    private static final File MIGRATIONS = new File("src/main/resources/db/migration");

    @Test
    @DisplayName("Phase 16 database - the migration chain is complete, ordered and successful")
    void migrationChainIsCurrentAndDeterministic() {
        List<Map<String, Object>> applied = jdbc.queryForList(
                "select version, success from flyway_schema_history order by installed_rank");

        assertThat(applied).as("every migration was applied").isNotEmpty();
        assertThat(applied).allSatisfy(row -> assertThat(row.get("success")).isEqualTo(true));
        // A gap would mean a migration never ran, so the chain must be contiguous. Phase 8 adds V8
        // for the nutrition indexes and the sargable food-name lookup, and V9 for the seeded
    // USDA SR Legacy food catalog. Phase 10 adds V10 for source-aware health storage: the
    // device_id columns, the manual-only uniqueness indexes, and the canonical views. Phase 11 adds V11:
        // the user timezone, the Health Connect source-record ledger, and the Android client state columns.
        // Phase 13 adds V12: the push subscription table, unique on endpoint and indexed per user.
        // Phase 17 adds V13: the nullable reminder_deliveries.failure_category column. It is a nullable
        // ALTER rather than a new table, so every row recorded before it stays valid.
        // Phase 19 adds V14: the user_notification_preferences table, one row per account, with a check
        // constraint keeping the quiet-hours window and its timezone complete together. It creates
        // nothing that depends on an existing table's data, so every row before it stays valid.
        // V15 repairs accounts that have no fitness_profile row: accounts created before
        // createStarterProfile existed, and any whose singleton profile was deleted. It is
        // idempotent - the WHERE NOT EXISTS predicate leaves every existing profile untouched - so
        // every row recorded before it stays valid.
        // V16 seeds the global exercise catalog. It inserts reference data that depends on no
        // existing row, and ON CONFLICT DO NOTHING keeps a replay from duplicating rows, so every
        // row before it stays valid.
        // V17 adds email_verified and the auth_action_tokens table (password reset / email
        // verification). V18 adds provider_oauth_tokens for Fitbit. V19 mirrors the Stripe
        // subscription onto app_users plan columns. V20 adds the account-feature columns
        // (TOTP, avatar, refresh-token session metadata, food barcode, exercise video_url,
        // profile units/leaderboard opt-in, weekly-digest opt-in). All are additive/opt-in
        // columns or new tables, so every row recorded before them stays valid.

        // V26 adds challenge_comments for participant-only challenge discussion.
        // V27 adds activity_comments for comments on friends' completed workouts.
        // V28 adds coach_conversations, coach_messages and coach_memories.
        // V29 adds the proposal lifecycle columns on coach_messages.
        // V30 adds fasting_periods. V31 adds activity_tracks. V32 adds 16 exercises.
        // V33 adds food micronutrients. V34 adds meal and meal-item micronutrient totals.
        // V35 expands the USDA catalog to the full validated pool and backfills micros.
        // V36 adds closed-loop, user-confirmed target adaptations (one pending row per user).
        // V37 adds guided programs and opt-in public challenge visibility (default private).
        // V38 adds the coach_notifications dedupe key for scheduled weekly reviews.
        // V39 adds native (FCM) push device tokens for the store shells.
        // V40 adds hashed calendar-feed tokens for ICS subscriptions.
        // V41 adds users.token_version for global sign-out (additive column, default 0).
        // V42 collapses duplicate panel-registered Health Connect placeholder devices.
        assertThat(applied).extracting(row -> String.valueOf(row.get("version")))
        .containsExactly("1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16",
                "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28", "29", "30", "31", "32",
                "33", "34", "35", "36", "37", "38", "39", "40", "41", "42");
    }

    /**
     * Restores into a genuinely clean database on the same server.
     *
     * <p>The target is a separate database created for this test and dropped afterwards, so no
     * existing database is ever modified. The schema is built by replaying the real migration
     * scripts, which is exactly what a clean production deployment and a restored database both
     * depend on.
     */
    @Test
    @DisplayName("Phase 16 backup - a clean database is initializable by the same migration chain")
    void cleanDatabaseInitializesByMigrations() throws Exception {
        String targetDatabase = "fittrack_restore_"
                + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        boolean created = false;
        try {
            jdbc.execute("create database " + targetDatabase);
            created = true;
            JdbcTemplate target = new JdbcTemplate(new DriverManagerDataSource(
                    jdbcUrlFor(targetDatabase), container().getUsername(), container().getPassword()));

            for (String statement : migrationStatements()) {
                target.execute(statement);
            }

            // The application validates the schema on startup, so a restored database must expose
            // the same tables as the source. flyway_schema_history is written by Flyway rather
            // than by the raw scripts, so it is compared separately.
            assertThat(publicTableCount(target)).isEqualTo(sourcePublicTableCount());
            assertThat(tableExists(target, "app_users"))
                    .as("a restored database is immediately usable by the application").isTrue();

            // Owner-scoped queries must behave identically after a restore.
            UUID survivor = UUID.randomUUID();
            target.update("insert into app_users (id, email, password_hash, enabled) values (?,?,?,true)",
                    survivor, "restore-" + survivor + "@example.test", "hash");
            assertThat(target.queryForObject(
                    "select count(*) from workout_sessions where user_id=CAST(? as uuid)",
                    Integer.class, survivor)).isZero();
        } finally {
            if (created) {
                // Best effort: the target is ours, and a failure to drop it must not fail the suite.
                try {
                    jdbc.execute("drop database if exists " + targetDatabase);
                } catch (RuntimeException ignored) {
                    // The throwaway database is left behind; it is isolated from the suite.
                }
            }
        }
    }

    // ------------------------------------------------------------- helpers

    /** Whether a table exists in the target schema. */
    private boolean tableExists(JdbcTemplate target, String table) {
        Integer count = target.queryForObject(
                "select count(*) from information_schema.tables where table_schema='public' and table_name=?",
                Integer.class, table);
        return count != null && count > 0;
    }

    private int appliedMigrationCount() {
        return jdbc.queryForObject("select count(*) from flyway_schema_history", Integer.class);
    }

    private int sourcePublicTableCount() {
        return jdbc.queryForObject("select count(*) from information_schema.tables "
                + "where table_schema='public' and table_name not like 'flyway%'", Integer.class);
    }

    private int publicTableCount(JdbcTemplate target) {
        return target.queryForObject("select count(*) from information_schema.tables "
                + "where table_schema='public' and table_name not like 'flyway%'", Integer.class);
    }

    private String postgresPassword() {
        return container().getPassword();
    }

    private String jdbcUrlFor(String database) {
        return "jdbc:postgresql://" + container().getHost() + ":"
                + container().getFirstMappedPort() + "/" + database;
    }

    /** The same scripts Flyway runs, in version order, split into executable statements. */
    private List<String> migrationStatements() throws Exception {
        List<String> statements = new ArrayList<>();
        File[] files = MIGRATIONS.listFiles((dir, name) -> name.endsWith(".sql"));
        assertThat(files).as("migration scripts are present").isNotNull();
        // Ordered numerically, not as text. A string sort puts "V10" between "V1" and "V2", so a
        // tenth migration would be replayed before the ninth and could reference a column that does
        // not exist yet. Flyway itself orders by version, and this replay must match it.
        Arrays.stream(files)
                .sorted(Comparator.comparingInt(f -> Integer.parseInt(f.getName().split("__")[0].substring(1))))
                .forEach(file -> {
                    try {
                        // A UTF-8 BOM survives Files.readString and would reach the server as a
                        // syntax error; every other migration is BOM-free, so strip it defensively.
                        String content = Files.readString(file.toPath());
                        if (!content.isEmpty() && content.charAt(0) == '\uFEFF') {
                            content = content.substring(1);
                        }
                        for (String raw : content.split(";\\s*\\R")) {
                            String cleaned = stripComments(raw);
                            if (!cleaned.isBlank()) statements.add(cleaned);
                        }
                    } catch (Exception e) {
                        throw new IllegalStateException("could not read migration " + file, e);
                    }
                });
        return statements;
    }

    /** Removes SQL line comments, which would otherwise be sent to the server verbatim. */
    private String stripComments(String sql) {
        StringBuilder out = new StringBuilder();
        for (String line : sql.split("\n")) {
            if (line.strip().startsWith("--")) continue;
            out.append(line).append("\n");
        }
        return out.toString();
    }
}
