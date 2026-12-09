package com.fittrack.account;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Date;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * CSV import of daily health metrics (one row per day).
 *
 * <p>Header row required; recognised columns: {@code metric_date} (yyyy-MM-dd, required),
 * {@code steps}, {@code sleep_hours}, {@code water_oz}, {@code calories_burned},
 * {@code resting_heart_rate}, {@code hrv}, {@code active_minutes} — any subset, any order,
 * unknown columns ignored, empty cells mean "no measurement" (preserved on conflict).
 * Rows land in the manual bucket ({@code provider_record_id IS NULL}) via the V10 partial
 * unique index, coalescing per-field so an import never wipes a hand-entered value with a blank.
 * Bad rows are reported, not fatal: the response carries imported/skipped counts and the
 * first row errors.
 */
@RestController
@RequestMapping("/api/v1/me")
public class MetricsImportController {

    private static final int MAX_ROWS = 1000;
    private static final List<String> METRIC_COLUMNS = List.of(
            "steps", "sleep_hours", "water_oz", "calories_burned", "resting_heart_rate", "hrv", "active_minutes");

    private final JdbcTemplate jdbc;

    public MetricsImportController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @PostMapping(value = "/import/metrics", consumes = "multipart/form-data")
    public Map<String, Object> importMetrics(@AuthenticationPrincipal String principal,
                                             @RequestParam("file") MultipartFile file) {
        UUID userId = requireUser(principal);
        String text;
        try {
            text = new String(file.getBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Could not read the uploaded file");
        }
        List<String> lines = text.lines().filter(line -> !line.isBlank()).toList();
        if (lines.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The CSV file is empty");
        }
        Map<String, Integer> header = new LinkedHashMap<>();
        String[] columns = lines.get(0).split(",", -1);
        for (int i = 0; i < columns.length; i++) {
            header.put(columns[i].trim().toLowerCase(java.util.Locale.ROOT).replace("\"", ""), i);
        }
        Integer dateIndex = header.get("metric_date");
        if (dateIndex == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "CSV must have a metric_date column (yyyy-MM-dd)");
        }
        if (lines.size() - 1 > MAX_ROWS) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "CSV has more than " + MAX_ROWS + " rows; split the import");
        }

        int imported = 0;
        List<Map<String, Object>> errors = new ArrayList<>();
        for (int row = 1; row < lines.size(); row++) {
            String[] cells = lines.get(row).split(",", -1);
            try {
                LocalDate date = LocalDate.parse(cell(cells, dateIndex).trim());
                Map<String, Object> values = new LinkedHashMap<>();
                for (String column : METRIC_COLUMNS) {
                    Integer index = header.get(column);
                    values.put(column, index == null ? null : parseNumber(cell(cells, index), column));
                }
                jdbc.update(
                        "insert into daily_metrics(id,user_id,metric_date,steps,sleep_hours,water_oz,"
                                + "calories_burned,resting_heart_rate,hrv,active_minutes) "
                                + "values (gen_random_uuid(),CAST(? AS uuid),?,?,?,?,?,?,?,?) "
                                + "on conflict (user_id,metric_date) where provider_record_id is null "
                                + "do update set "
                                + "steps=coalesce(excluded.steps,daily_metrics.steps),"
                                + "sleep_hours=coalesce(excluded.sleep_hours,daily_metrics.sleep_hours),"
                                + "water_oz=coalesce(excluded.water_oz,daily_metrics.water_oz),"
                                + "calories_burned=coalesce(excluded.calories_burned,daily_metrics.calories_burned),"
                                + "resting_heart_rate=coalesce(excluded.resting_heart_rate,daily_metrics.resting_heart_rate),"
                                + "hrv=coalesce(excluded.hrv,daily_metrics.hrv),"
                                + "active_minutes=coalesce(excluded.active_minutes,daily_metrics.active_minutes)",
                        userId.toString(), Date.valueOf(date),
                        intOrNull(values.get("steps")), decimalOrNull(values.get("sleep_hours")),
                        intOrNull(values.get("water_oz")), intOrNull(values.get("calories_burned")),
                        intOrNull(values.get("resting_heart_rate")), intOrNull(values.get("hrv")),
                        intOrNull(values.get("active_minutes")));
                imported++;
            } catch (RuntimeException e) {
                if (errors.size() < 20) {
                    errors.add(Map.of("row", row + 1, "message", String.valueOf(e.getMessage())));
                }
            }
        }
        return Map.of("imported", imported, "skipped", (lines.size() - 1) - imported, "errors", errors);
    }

    /**
     * Exports one canonical row per day as CSV — the exact inverse of the import above, so an
     * export re-imports cleanly. The canonical view coalesces manual + device rows per field,
     * so an exported day is the day the rest of the app shows.
     */
    @GetMapping(value = "/export/metrics.csv", produces = "text/csv")
    public ResponseEntity<String> exportMetrics(@AuthenticationPrincipal String principal) {
        UUID userId = requireUser(principal);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select metric_date::text as metric_date, steps, sleep_hours, water_oz, calories_burned, "
                        + "resting_heart_rate, hrv, active_minutes, stress_level, readiness "
                        + "from v_daily_metrics_canonical where user_id=CAST(? AS uuid) order by metric_date",
                userId.toString());
        StringBuilder csv = new StringBuilder(
                "metric_date,steps,sleep_hours,water_oz,calories_burned,resting_heart_rate,hrv,active_minutes,stress_level,readiness\n");
        for (Map<String, Object> row : rows) {
            csv.append(cell(row.get("metric_date"))).append(',')
                    .append(cell(row.get("steps"))).append(',')
                    .append(cell(row.get("sleep_hours"))).append(',')
                    .append(cell(row.get("water_oz"))).append(',')
                    .append(cell(row.get("calories_burned"))).append(',')
                    .append(cell(row.get("resting_heart_rate"))).append(',')
                    .append(cell(row.get("hrv"))).append(',')
                    .append(cell(row.get("active_minutes"))).append(',')
                    .append(cell(row.get("stress_level"))).append(',')
                    .append(cell(row.get("readiness"))).append('\n');
        }
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("text/csv"))
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"fittrack-metrics.csv\"")
                .body(csv.toString());
    }

    private static String cell(Object value) {
        if (value == null) return "";
        if (value instanceof BigDecimal decimal) return decimal.toPlainString();
        return String.valueOf(value);
    }

    private static String cell(String[] cells, int index) {
        return index < cells.length ? cells[index].replace("\"", "") : "";
    }

    private static Object parseNumber(String raw, String column) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) {
            return null;
        }
        try {
            return new BigDecimal(value);
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException(column + " is not a number: '" + value + "'");
        }
    }

    private static Integer intOrNull(Object decimal) {
        return decimal == null ? null : ((BigDecimal) decimal).intValue();
    }

    private static BigDecimal decimalOrNull(Object decimal) {
        return decimal == null ? null : (BigDecimal) decimal;
    }

    private static UUID requireUser(String principal) {
        try {
            return UUID.fromString(principal);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
    }
}
