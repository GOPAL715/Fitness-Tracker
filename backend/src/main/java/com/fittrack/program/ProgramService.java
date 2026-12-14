package com.fittrack.program;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.UUID;

/**
 * Guided programs (V37): a small authored catalog over the seeded exercise library.
 *
 * <p>The catalog itself ({@code guided_programs} and its days/exercises) is read-only shared
 * content. Enrolling is the one write path with a side effect the user asked for: each program
 * day is copied into the caller's own {@code workout_templates} rows (with their exercises), so
 * the days become ordinary owned templates the user can start, edit or delete. The enrollment
 * records the template ids it created; dropping or completing an enrollment never deletes those
 * templates, because they are the user's copies from that point on.
 *
 * <p>At most one <em>active</em> enrollment per user and program is enforced by a partial unique
 * index; re-enrolling after completing or dropping is allowed and creates fresh templates.
 */
@Service
public class ProgramService {

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final com.fittrack.billing.EntitlementService entitlements;

    public ProgramService(JdbcTemplate jdbc, ObjectMapper mapper,
                          com.fittrack.billing.EntitlementService entitlements) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.entitlements = entitlements;
    }

    // ------------------------------------------------------------------ catalog

    public List<Map<String, Object>> catalog(UUID user) {
        Map<UUID, String> activeByProgram = new LinkedHashMap<>();
        for (Map<String, Object> row : jdbc.queryForList(
                "select program_id, status from program_enrollments where user_id=CAST(? AS uuid)"
                        + " order by created_at desc", user)) {
            activeByProgram.putIfAbsent(uuidOf(row.get("program_id")), String.valueOf(row.get("status")));
        }
        return jdbc.queryForList(
                "select * from guided_programs where is_active order by weeks asc, title asc")
                .stream().map(row -> programView(row, activeByProgram.get(uuidOf(row.get("id"))))).toList();
    }

    private Map<String, Object> programView(Map<String, Object> row, String enrollmentStatus) {
        UUID id = uuidOf(row.get("id"));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", id);
        out.put("slug", row.get("slug"));
        out.put("title", row.get("title"));
        out.put("description", row.get("description"));
        out.put("level", row.get("level"));
        out.put("weeks", row.get("weeks"));
        out.put("sessions_per_week", row.get("sessions_per_week"));
        out.put("equipment", row.get("equipment"));
        out.put("enrollment_status", enrollmentStatus);
        List<Map<String, Object>> days = jdbc.queryForList(
                "select * from guided_program_days where program_id=CAST(? AS uuid)"
                        + " order by week_number asc, day_index asc", id)
                .stream().map(day -> dayView(day)).toList();
        out.put("days", days);
        return out;
    }

    private Map<String, Object> dayView(Map<String, Object> row) {
        UUID id = uuidOf(row.get("id"));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", id);
        out.put("week_number", row.get("week_number"));
        out.put("day_index", row.get("day_index"));
        out.put("title", row.get("title"));
        out.put("workout_type", row.get("workout_type"));
        out.put("intensity", row.get("intensity"));
        out.put("duration_minutes", row.get("duration_minutes"));
        out.put("notes", row.get("notes"));
        out.put("exercises", jdbc.queryForList(
                "select e.exercise_id, e.order_index, e.target_sets, e.target_reps, e.target_weight,"
                        + " x.name as exercise_name, x.muscle_group, x.equipment"
                        + " from guided_program_day_exercises e join exercises x on x.id=e.exercise_id"
                        + " where e.day_id=CAST(? AS uuid) order by e.order_index asc", id)
                .stream().map(ex -> {
                    Map<String, Object> view = new LinkedHashMap<>();
                    view.put("exercise_id", ex.get("exercise_id"));
                    view.put("name", ex.get("exercise_name"));
                    view.put("muscle_group", ex.get("muscle_group"));
                    view.put("equipment", ex.get("equipment"));
                    view.put("order_index", ex.get("order_index"));
                    view.put("target_sets", ex.get("target_sets"));
                    view.put("target_reps", ex.get("target_reps"));
                    view.put("target_weight", ex.get("target_weight"));
                    return view;
                }).toList());
        return out;
    }

    // ------------------------------------------------------------------ enrollments

    public List<Map<String, Object>> mine(UUID user) {
        return jdbc.queryForList(
                "select e.*, p.title as program_title, p.slug as program_slug"
                        + " from program_enrollments e join guided_programs p on p.id=e.program_id"
                        + " where e.user_id=CAST(? AS uuid) order by e.created_at desc", user)
                .stream().map(this::enrollmentView).toList();
    }

    private Map<String, Object> enrollmentView(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", row.get("id"));
        out.put("program_id", row.get("program_id"));
        out.put("program_title", row.get("program_title"));
        out.put("program_slug", row.get("program_slug"));
        out.put("status", row.get("status"));
        out.put("started_on", String.valueOf(row.get("started_on")));
        out.put("completed_on", row.get("completed_on") == null ? null : String.valueOf(row.get("completed_on")));
        out.put("template_ids", parseTemplateIds(row.get("template_ids")));
        return out;
    }

    @Transactional
    public Map<String, Object> enroll(UUID user, UUID programId) {
        Map<String, Object> program = programRow(programId);
        Map<String, Object> active = activeEnrollment(user, programId);
        if (active != null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "You are already enrolled in this program");
        }
        entitlements.assertProgramEnrollmentAllowed(user);
        List<Map<String, Object>> days = jdbc.queryForList(
                "select * from guided_program_days where program_id=CAST(? AS uuid)"
                        + " order by week_number asc, day_index asc", programId);
        if (days.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This program has no days yet");
        }
        List<UUID> templateIds = new ArrayList<>();
        String programTitle = String.valueOf(program.get("title"));
        for (Map<String, Object> day : days) {
            UUID dayId = uuidOf(day.get("id"));
            UUID templateId = UUID.randomUUID();
            jdbc.update("insert into workout_templates(id,user_id,name,description,workout_type,estimated_minutes,is_favorite)"
                            + " values (CAST(? AS uuid),CAST(? AS uuid),?,?,?,?,false)",
                    templateId, user,
                    programTitle + " · " + day.get("title"),
                    day.get("notes"),
                    day.get("workout_type"),
                    day.get("duration_minutes"));
            for (Map<String, Object> ex : jdbc.queryForList(
                    "select * from guided_program_day_exercises where day_id=CAST(? AS uuid) order by order_index asc", dayId)) {
                jdbc.update("insert into workout_template_exercises(id,template_id,exercise_id,order_index,target_sets,target_reps,target_weight)"
                                + " values (CAST(? AS uuid),CAST(? AS uuid),CAST(? AS uuid),?,?,?,?)",
                        UUID.randomUUID(), templateId, uuidOf(ex.get("exercise_id")),
                        ex.get("order_index"), ex.get("target_sets"), ex.get("target_reps"), ex.get("target_weight"));
            }
            templateIds.add(templateId);
        }
        UUID enrollmentId = UUID.randomUUID();
        jdbc.update("insert into program_enrollments(id,user_id,program_id,status,started_on,template_ids)"
                        + " values (CAST(? AS uuid),CAST(? AS uuid),CAST(? AS uuid),'active',?,CAST(? AS jsonb))",
                enrollmentId, user, programId, LocalDate.now(ZoneOffset.UTC), toJson(templateIds));
        return enrollmentView(enrollmentRow(enrollmentId));
    }

    @Transactional
    public Map<String, Object> complete(UUID user, UUID programId) {
        return decide(user, programId, "completed");
    }

    @Transactional
    public Map<String, Object> drop(UUID user, UUID programId) {
        return decide(user, programId, "dropped");
    }

    private Map<String, Object> decide(UUID user, UUID programId, String status) {
        programRow(programId);
        Map<String, Object> active = activeEnrollment(user, programId);
        if (active == null) throw new NoSuchElementException("Enrollment not found");
        UUID id = uuidOf(active.get("id"));
        if ("completed".equals(status)) {
            jdbc.update("update program_enrollments set status='completed', completed_on=?, updated_at=now()"
                            + " where id=CAST(? AS uuid)",
                    LocalDate.now(ZoneOffset.UTC), id);
        } else {
            jdbc.update("update program_enrollments set status='dropped', updated_at=now() where id=CAST(? AS uuid)", id);
        }
        return enrollmentView(enrollmentRow(id));
    }

    // ------------------------------------------------------------------ helpers

    private Map<String, Object> programRow(UUID programId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from guided_programs where id=CAST(? AS uuid) and is_active", programId);
        if (rows.isEmpty()) throw new NoSuchElementException("Program not found");
        return rows.get(0);
    }

    private Map<String, Object> activeEnrollment(UUID user, UUID programId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from program_enrollments where user_id=CAST(? AS uuid) and program_id=CAST(? AS uuid)"
                        + " and status='active' order by created_at desc limit 1", user, programId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Map<String, Object> enrollmentRow(UUID enrollmentId) {
        return jdbc.queryForList(
                "select e.*, p.title as program_title, p.slug as program_slug"
                        + " from program_enrollments e join guided_programs p on p.id=e.program_id"
                        + " where e.id=CAST(? AS uuid)", enrollmentId).stream().findFirst()
                .orElseThrow(() -> new NoSuchElementException("Enrollment not found"));
    }

    private String toJson(List<UUID> ids) {
        try {
            return mapper.writeValueAsString(ids.stream().map(UUID::toString).toList());
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Could not serialise template ids", e);
        }
    }

    private List<String> parseTemplateIds(Object raw) {
        if (raw == null) return List.of();
        try {
            return mapper.readValue(String.valueOf(raw),
                    mapper.getTypeFactory().constructCollectionType(List.class, String.class));
        } catch (JsonProcessingException e) {
            return List.of();
        }
    }

    private static UUID uuidOf(Object v) {
        return v instanceof UUID u ? u : UUID.fromString(String.valueOf(v));
    }
}
