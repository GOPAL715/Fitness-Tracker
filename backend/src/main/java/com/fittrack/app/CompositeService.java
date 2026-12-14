package com.fittrack.app;

import com.fittrack.app.CompositeDtos.*;
import com.fittrack.nutrition.NutritionCalculator;
import com.fittrack.nutrition.NutritionCalculator.FoodNutrition;
import com.fittrack.nutrition.NutritionCalculator.Portion;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;

@Service
public class CompositeService {
    private final JdbcTemplate jdbc;
    private final NutritionCalculator nutrition;
    public CompositeService(JdbcTemplate jdbc, NutritionCalculator nutrition) {
        this.jdbc = jdbc;
        this.nutrition = nutrition;
    }

    @Transactional
    public CompositeResponse completeSession(WorkoutSessionCompleteRequest request, String userId) {
        UUID user = owner(userId);
        UUID session = UUID.randomUUID();
        var s = request.session();
        // started_at is server-generated and never client-supplied: it is the real instant the
        // session was recorded. session_date, supplied by the client, is the user's own calendar day
        // and is the field the calendar groups by, because started_at is a UTC instant and would file
        // an early-morning session under the previous day.
        java.sql.Timestamp now = java.sql.Timestamp.from(Instant.now());
        // A session records a day that has already happened, so a clearly future calendar date is a
        // client mistake. One day of tolerance is allowed, matching habit logs: the furthest any real
        // calendar is from UTC is +14:00, so a caller's local today can be a day ahead of the server's.
        if (s.sessionDate().isAfter(java.time.LocalDate.now(java.time.ZoneOffset.UTC).plusDays(1))) {
            throw new IllegalArgumentException("session_date must not be in the future");
        }
        jdbc.update("INSERT INTO workout_sessions(id,user_id,title,workout_type,started_at,session_date,duration_minutes,perceived_effort,notes,completed,completed_at) VALUES (?,?::uuid,?,?,?,?,?,?,?,?,?)",
                session,user,s.title(),s.workoutType(),now,s.sessionDate(),s.durationMinutes(),s.perceivedEffort(),s.notes(),s.completed(),s.completed()?now:null);
        int childCount=0;
        for (SessionExerciseData e : request.exercises()) {
            String exerciseName = requireCatalogName(e.exerciseId());
            UUID we=UUID.randomUUID();
            jdbc.update("INSERT INTO workout_exercises(id,workout_session_id,exercise_id,order_index,notes) VALUES (?,?,?,?,?)",we,session,e.exerciseId(),e.orderIndex(),e.notes());
            for (ExerciseSetData set : e.sets()) {
                jdbc.update("INSERT INTO exercise_sets(id,workout_exercise_id,set_number,reps,weight,rpe,completed) VALUES (?,?,?,?,?,?,?)",UUID.randomUUID(),we,set.setNumber(),set.reps(),set.weight(),set.rpe(),set.completed());
                childCount++;
            }
            // Personal records are derived from the sets just written, inside this transaction,
            // so a logged session can never leave the Progress records permanently empty (the
            // previous behaviour: nothing anywhere computed them) and a rejected session can
            // never leave a record behind. Only a completed session counts.
            if (s.completed()) updatePersonalRecord(user, exerciseName, e.sets(), s.sessionDate());
        }
        return new CompositeResponse(session,"workout_session",childCount);
    }

    /**
     * Replaces an existing template and all of its exercise rows atomically.
     *
     * <p>The previous approach updated the parent, deleted the children and re-inserted them as three
     * separate requests, so a failure between them left the template with no exercises. Doing it in
     * one transaction means a rejected exercise, a bad id or a vanished template rolls the whole
     * change back and the stored template is left exactly as it was.
     *
     * <p>Ownership is resolved from the authenticated user before anything is written, so another
     * account's template is not even confirmed to exist.
     */
    @Transactional
    public CompositeResponse updateTemplate(String value, WorkoutTemplateUpdateRequest request, String userId) {
        UUID user = owner(userId);
        java.util.UUID template = id(value);
        var t = request.template();
        // Throws when the template is missing or belongs to somebody else, before any write happens.
        if (jdbc.queryForObject("select count(*) from workout_templates where id=? and user_id=?::uuid",
                Integer.class, template, user) == 0) {
            throw new NoSuchElementException("Resource not found");
        }
        jdbc.update("UPDATE workout_templates SET name=?,description=?,workout_type=?,estimated_minutes=?,is_favorite=? WHERE id=?",
                t.name(), t.description(), t.workoutType(), t.estimatedMinutes(), t.favorite(), template);
        jdbc.update("DELETE FROM workout_template_exercises WHERE template_id=?", template);
        for (TemplateExerciseData e : request.exercises()) {
            requireCatalog("exercises", e.exerciseId());
            jdbc.update("INSERT INTO workout_template_exercises(id,template_id,exercise_id,order_index,target_sets,target_reps,target_weight) VALUES (?,?,?,?,?,?,?)",
                    UUID.randomUUID(), template, e.exerciseId(), e.orderIndex(), e.targetSets(), e.targetReps(), e.targetWeight());
        }
        return new CompositeResponse(template, "workout_template", request.exercises().size());
    }

    /** Parses a path id, reporting a malformed value as a client error rather than a server fault. */
    private java.util.UUID id(String value) {
        try { return java.util.UUID.fromString(value); }
        catch (RuntimeException e) { throw new IllegalArgumentException("Invalid template id"); }
    }

    @Transactional
    public CompositeResponse completeTemplate(WorkoutTemplateCompleteRequest request, String userId) {
        UUID user=owner(userId); UUID template=UUID.randomUUID(); var t=request.template();
        jdbc.update("INSERT INTO workout_templates(id,user_id,name,description,workout_type,estimated_minutes,is_favorite) VALUES (?,?::uuid,?,?,?,?,?)",template,user,t.name(),t.description(),t.workoutType(),t.estimatedMinutes(),t.favorite());
        int childCount=0;
        for(TemplateExerciseData e:request.exercises()){requireCatalog("exercises",e.exerciseId());jdbc.update("INSERT INTO workout_template_exercises(id,template_id,exercise_id,order_index,target_sets,target_reps,target_weight) VALUES (?,?,?,?,?,?,?)",UUID.randomUUID(),template,e.exerciseId(),e.orderIndex(),e.targetSets(),e.targetReps(),e.targetWeight());childCount++;}
        return new CompositeResponse(template,"workout_template",childCount);
    }

    @Transactional
    public CompositeResponse completeMeal(MealCompleteRequest request, String userId) {
        UUID user=owner(userId); UUID meal=UUID.randomUUID(); var m=request.meal();
        // Totals are derived here and never read from the request: the client sends foods and
        // portion weights, and NutritionCalculator is the single place the per-100g basis lives.
        NutritionCalculator.Portion total = NutritionCalculator.Portion.zero();
        var rows=new ArrayList<Map<String,Object>>();
        for(MealItemData i:request.items()){
            Map<String,Object> food=food(i.foodId(), user);
            BigDecimal grams=i.grams();
            NutritionCalculator.Portion p=NutritionCalculator.forGrams(
                    new FoodNutrition(num(food.get("calories")),num(food.get("protein_g")),num(food.get("carbs_g")),
                            num(food.get("fat_g")),num(food.get("fiber_g")),num(food.get("sugar_g")),num(food.get("sodium_mg")),
                            nullable(food.get("vitamin_c_mg")),nullable(food.get("calcium_mg")),
                            nullable(food.get("iron_mg")),nullable(food.get("potassium_mg")),
                            nullable(food.get("vitamin_a_ug"))),grams);
            total=NutritionCalculator.add(total,p);
            rows.add(row("id", UUID.randomUUID(), "food_id", i.foodId(), "food_name", food.get("name"),
                    "quantity", i.quantity(), "grams", grams, "calories", p.calories(), "protein_g", p.proteinG(),
                    "carbs_g", p.carbsG(), "fat_g", p.fatG(), "fiber_g", p.fiberG(),
                    "vitamin_c_mg", p.vitaminCMg(), "calcium_mg", p.calciumMg(), "iron_mg", p.ironMg(),
                    "potassium_mg", p.potassiumMg(), "vitamin_a_ug", p.vitaminAUg(),
                    "source", m.source()==null?"manual":m.source()));
        }
        jdbc.update("INSERT INTO meals(id,user_id,meal_date,meal_type,name,source,calories,protein_g,carbs_g,fat_g,fiber_g,vitamin_c_mg,calcium_mg,iron_mg,potassium_mg,vitamin_a_ug) VALUES (?,?::uuid,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",meal,user,m.mealDate(),m.mealType(),m.name(),m.source()==null?"manual":m.source(),total.calories(),total.proteinG(),total.carbsG(),total.fatG(),total.fiberG(),total.vitaminCMg(),total.calciumMg(),total.ironMg(),total.potassiumMg(),total.vitaminAUg());
        for(var r:rows)jdbc.update("INSERT INTO meal_items(id,meal_id,food_id,food_name,quantity,grams,calories,protein_g,carbs_g,fat_g,fiber_g,vitamin_c_mg,calcium_mg,iron_mg,potassium_mg,vitamin_a_ug,source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",r.get("id"),meal,r.get("food_id"),r.get("food_name"),r.get("quantity"),r.get("grams"),r.get("calories"),r.get("protein_g"),r.get("carbs_g"),r.get("fat_g"),r.get("fiber_g"),r.get("vitamin_c_mg"),r.get("calcium_mg"),r.get("iron_mg"),r.get("potassium_mg"),r.get("vitamin_a_ug"),r.get("source"));
        return new CompositeResponse(meal,"meal",rows.size());
    }

    private Map<String,Object> row(Object... values){Map<String,Object> row=new LinkedHashMap<>();for(int i=0;i<values.length;i+=2)row.put(values[i].toString(),values[i+1]);return row;}
    private void requireCatalog(String table,UUID id){Integer n=jdbc.queryForObject("SELECT count(*) FROM "+table+" WHERE id=?",Integer.class,id);if(n==null||n==0)throw new NoSuchElementException("Catalog reference not found");}
    private String requireCatalogName(UUID id){return jdbc.queryForList("SELECT name FROM exercises WHERE id=?",String.class,id).stream().findFirst().orElseThrow(()->new NoSuchElementException("Catalog reference not found"));}

    /**
     * Raises the stored personal record for one exercise when this session's best estimated
     * one-rep max beats it, and records a coach notification for the new record.
     *
     * <p>The estimate is the frontend's Epley formula (see estimateOneRepMax in workoutMetrics.ts:
     * weight × (1 + reps/30), reps over 15 excluded as unreliable, bodyweight sets excluded), so
     * the number stored here is the same number the app already shows per session. Records are
     * historical: they are only ever raised, never lowered or deleted, so undoing a session
     * removal cannot rewrite the date a record was achieved on.
     */
    private void updatePersonalRecord(UUID user, String exerciseName, List<ExerciseSetData> sets, java.time.LocalDate sessionDate) {
        BigDecimal best = null;
        for (ExerciseSetData set : sets) {
            if (!set.completed()) continue;
            BigDecimal estimate = estimatedOneRepMax(set.weight(), set.reps());
            if (estimate != null && (best == null || estimate.compareTo(best) > 0)) best = estimate;
        }
        if (best == null) return;
        List<Map<String,Object>> existing = jdbc.queryForList(
                "SELECT id,record_value FROM personal_records WHERE user_id=CAST(? AS uuid) AND exercise=? ORDER BY record_value DESC LIMIT 1",
                user, exerciseName);
        if (existing.isEmpty()) {
            jdbc.update("INSERT INTO personal_records(id,user_id,exercise,record_value,unit,achieved_date,previous_value) VALUES (CAST(? AS uuid),CAST(? AS uuid),?,?,'lb',?,null)",
                    UUID.randomUUID(), user, exerciseName, best, sessionDate);
            notifyCoach(user, "New personal record",
                    "Estimated 1RM of " + best.toPlainString() + " lb on " + exerciseName + ".", "personal_record");
            return;
        }
        BigDecimal previous = num(existing.get(0).get("record_value"));
        if (best.compareTo(previous) > 0) {
            jdbc.update("UPDATE personal_records SET record_value=?,previous_value=?,achieved_date=? WHERE id=CAST(? AS uuid)",
                    best, previous, sessionDate, existing.get(0).get("id"));
            notifyCoach(user, "New personal record",
                    "Estimated 1RM of " + best.toPlainString() + " lb on " + exerciseName
                            + ", up from " + previous.toPlainString() + " lb.", "personal_record");
        }
    }

    /** Epley estimate mirroring the frontend: one decimal, reps above 15 excluded. */
    private BigDecimal estimatedOneRepMax(BigDecimal weight, Integer reps) {
        if (weight == null || reps == null || weight.signum() <= 0 || reps <= 0 || reps > 15) return null;
        double value = reps == 1 ? weight.doubleValue() : weight.doubleValue() * (1.0 + reps / 30.0);
        return BigDecimal.valueOf(Math.round(value * 10.0) / 10.0);
    }

    /** Inserts one coach notification; ids are generated here (the column has no DB default). */
    private void notifyCoach(UUID userId, String title, String message, String kind) {
        jdbc.update("INSERT INTO coach_notifications(id,user_id,title,message,kind,is_read) VALUES (gen_random_uuid(),CAST(? AS uuid),?,?,?,false)",
                userId, title, message, kind);
    }
    // Reads every per-100g macro the canonical calculation needs. serving_size is deliberately not
    // selected: it is display metadata, and reading it here is what invited it to become a divisor.
    private Map<String,Object> food(UUID id,UUID user){return jdbc.queryForList("SELECT id,name,calories,protein_g,carbs_g,fat_g,fiber_g,sugar_g,sodium_mg,vitamin_c_mg,calcium_mg,iron_mg,potassium_mg,vitamin_a_ug FROM foods WHERE id=? AND (user_id IS NULL OR user_id=CAST(? AS uuid))",id,user).stream().findFirst().orElseThrow(()->new NoSuchElementException("Food not found"));}
    private BigDecimal num(Object v){return v==null?BigDecimal.ZERO:new BigDecimal(v.toString());}
    private BigDecimal nullable(Object v){return v==null?null:new BigDecimal(v.toString());} private BigDecimal scale(BigDecimal v){return v.setScale(2,java.math.RoundingMode.HALF_UP);} private UUID owner(String s){try{return UUID.fromString(s);}catch(Exception e){throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED);}}
}
