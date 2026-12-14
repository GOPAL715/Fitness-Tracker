package com.fittrack.coach;

import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Deterministic closed-loop target review.
 *
 * <p>This is deliberately <b>not</b> model output. It reads aggregates of the user's own records and
 * applies a small, fixed set of rules with hard guards: a minimum amount of data, one bounded change
 * per target, a calorie floor, a cooldown after an applied change, and an upper bound on how many
 * targets a single proposal may touch. The result is explainable, testable and reproducible; the AI
 * Coach may discuss the proposal, but it never computes or applies it.
 *
 * <p>Every target value is an integer in the profile's own units (kcal, grams, sessions/week,
 * minutes/week, steps/day). {@link #evaluate} performs no I/O and is pure, so the rules can be
 * verified without a database.
 *
 * <h2>What the rules are, and why</h2>
 * <ul>
 *   <li><b>Calories follow the weight trend, not the scale alone.</b> A fat-loss goal only reduces
 *       intake when the trend is flat or rising over at least two weeks; a trend faster than 1.5
 *       lb/week raises it instead, because losing lean mass is not the goal. A strength goal protects
 *       against unexplained loss and caps runaway gain. The floor is 1,500 kcal.</li>
 *   <li><b>Protein is based on bodyweight.</b> 0.8 g per pound is a widely used general-training
 *       target; it is only proposed when a current weight exists.</li>
 *   <li><b>Training frequency is rebuilt from actual adherence.</b> A target the user misses by more
 *       than one session per week is lowered toward what they actually do, not kept as a source of
 *       guilt. Consistently exceeding it raises it by one.</li>
 *   <li><b>Weekly minutes follow the session target.</b> When frequency changes, minutes are aligned
 *       to the user's real average session length so the two targets cannot contradict each other.</li>
 *   <li><b>Steps are only ever raised,</b> and only when the recorded average already exceeds the
 *       target, so the app never nudges someone to move less.</li>
 * </ul>
 *
 * <p>Data that is missing produces a stable gap code, never a guess. The UI translates those codes
 * into "what to record next" rather than showing a fabricated adjustment.
 */
@Component
public class CoachAdaptationEngine {

    static final int MIN_WEIGHT_READINGS = 3;
    static final int MIN_WEIGHT_SPAN_DAYS = 14;
    static final int MIN_STEP_DAYS = 10;
    static final int MIN_TRAINING_SESSIONS = 2;
    static final int CALORIE_FLOOR = 1_500;
    static final int CALORIE_CEILING = 4_500;
    static final int MAX_CALORIE_STEP = 200;
    static final int PROTEIN_MIN = 60;
    static final int PROTEIN_MAX = 300;
    static final int PROTEIN_STEP_G = 15;
    static final int SESSIONS_MIN = 2;
    static final int SESSIONS_MAX = 7;
    static final int MINUTES_MIN = 60;
    static final int MINUTES_MAX = 900;
    static final int STEPS_MIN = 1_000;
    static final int STEPS_MAX = 50_000;
    static final int STEPS_MAX_RAISE = 5_000;
    static final int MAX_CHANGES = 5;

    /** One weigh-in. Only the date and the weight are needed by the trend. */
    public record WeightPoint(LocalDate date, double weightLb) {}

    /** Everything the rules may read. Built by the service from allowlisted aggregates. */
    public record Snapshot(
            String goal,
            int windowDays,
            Integer calorieTarget,
            Integer proteinTargetG,
            Integer activityTarget,
            Integer weeklyMinutes,
            Integer stepTarget,
            List<WeightPoint> weights,
            long sessions,
            long trainingMinutes,
            int mealDays,
            double avgCalories,
            int proteinDays,
            double avgProteinG,
            int stepDays,
            double avgSteps,
            Set<String> cooldownTargets) {

        public Snapshot {
            goal = goal == null ? "" : goal;
            weights = weights == null ? List.of() : List.copyOf(weights);
            cooldownTargets = cooldownTargets == null ? Set.of() : Set.copyOf(cooldownTargets);
        }
    }

    /**
     * One proposed target change.
     *
     * @param target profile column name, from the closed allowlist the service re-validates
     * @param from   the value the proposal was built from; apply refuses when the profile has moved
     * @param to     the proposed value
     * @param rule   stable rule code the UI translates into a localized sentence
     * @param vars   numbers for that sentence ({@code rate}, {@code delta}, {@code target}, ...)
     * @param reason English explanation for logs/support; the UI renders {@code rule + vars}
     */
    public record Change(String target, int from, int to, String rule,
                         Map<String, Object> vars, String reason) {
        public Change {
            vars = vars == null ? Map.of() : java.util.Collections.unmodifiableMap(new LinkedHashMap<>(vars));
        }
    }

    public record Result(List<Change> changes, List<String> gaps, Map<String, Object> basis) {
        public Result {
            changes = List.copyOf(changes);
            gaps = List.copyOf(gaps);
            basis = java.util.Collections.unmodifiableMap(new LinkedHashMap<>(basis));
        }
    }

    public Result evaluate(Snapshot s) {
        List<Change> changes = new ArrayList<>();
        Set<String> gaps = new LinkedHashSet<>();
        Map<String, Object> basis = basis(s);

        Trend trend = trend(s.weights());
        boolean weightGoal = "Lose fat".equals(s.goal()) || "Build strength".equals(s.goal());

        if (!weightGoal) {
            // Calories and protein are weight-goal rules. No gap is reported: this is a deliberate
            // non-application, not missing data.
        } else {
            if (s.calorieTarget() == null || s.calorieTarget() <= 0) {
                gaps.add("profile_incomplete");
            } else if (trend == null) {
                addWeightGap(s.weights(), gaps);
            } else if (!cooling(s, "calorie_target")) {
                calorieChange(s, trend, changes);
            }

            if (s.proteinTargetG() == null || s.proteinTargetG() <= 0) {
                gaps.add("profile_incomplete");
            } else if (s.weights().isEmpty()) {
                gaps.add("protein_needs_bodyweight");
            } else if (!cooling(s, "protein_target_g")) {
                proteinChange(s, changes);
            }
        }

        if (s.sessions() < MIN_TRAINING_SESSIONS) {
            gaps.add("training_needs_two_sessions");
        } else if (s.activityTarget() == null || s.activityTarget() <= 0) {
            gaps.add("profile_incomplete");
        } else if (!cooling(s, "activity_target")) {
            Integer newSessions = trainingChange(s, changes);

            if (newSessions == null) {
                // Frequency already matches reality; no minute change is needed either.
            } else if (s.weeklyMinutes() == null || s.weeklyMinutes() <= 0) {
                gaps.add("profile_incomplete");
            } else if (s.trainingMinutes() <= 0) {
                gaps.add("training_minutes_missing");
            } else if (!cooling(s, "weekly_minutes")) {
                minutesChange(s, newSessions, changes);
            }
        }

        if (s.stepDays() < MIN_STEP_DAYS) {
            gaps.add("steps_need_ten_days");
        } else if (s.stepTarget() == null || s.stepTarget() <= 0) {
            gaps.add("profile_incomplete");
        } else if (!cooling(s, "step_target")) {
            stepChange(s, changes);
        }

        return new Result(changes.stream().limit(MAX_CHANGES).toList(), List.copyOf(gaps), basis);
    }

    /* ------------------------------------------------------------------ rules */

    private void calorieChange(Snapshot s, Trend trend, List<Change> changes) {
        int current = s.calorieTarget();
        double rate = trend.weeklyRateLb();
        Integer proposed = null;
        String rule = null;
        String reason = null;

        if ("Lose fat".equals(s.goal())) {
            if (rate > -0.25) {
                proposed = current - 150;
                rule = "calorie_reduce";
                reason = String.format(Locale.ROOT,
                        "weight trend %.2f lb/week is not moving toward fat loss; reduce calories by 150",
                        rate);
            } else if (rate < -1.5) {
                proposed = current + 150;
                rule = "calorie_increase";
                reason = String.format(Locale.ROOT,
                        "weight trend %.2f lb/week is faster than 1.5 lb/week; raise calories by 150",
                        rate);
            }
        } else {
            if (rate < -0.5) {
                proposed = current + 200;
                rule = "calorie_increase";
                reason = String.format(Locale.ROOT,
                        "weight trend %.2f lb/week is falling during a strength goal; raise calories by 200",
                        rate);
            } else if (rate > 1.0) {
                proposed = current - 150;
                rule = "calorie_reduce";
                reason = String.format(Locale.ROOT,
                        "weight trend %.2f lb/week is faster than 1 lb/week; reduce calories by 150",
                        rate);
            }
        }
        if (proposed == null) return;

        int target = clamp(proposed, CALORIE_FLOOR, CALORIE_CEILING);
        // Never move more than MAX_CALORIE_STEP in one proposal, even if the rule suggested more.
        target = clamp(target, current - MAX_CALORIE_STEP, current + MAX_CALORIE_STEP);
        if (target == current) return;

        int delta = Math.abs(target - current);
        changes.add(new Change("calorie_target", current, target, rule,
                Map.of("rate", round(rate, 2), "delta", delta), reason));
    }

    private void proteinChange(Snapshot s, List<Change> changes) {
        double latestWeight = s.weights().get(s.weights().size() - 1).weightLb();
        int target = clamp((int) Math.round(latestWeight * 0.8), PROTEIN_MIN, PROTEIN_MAX);
        int current = s.proteinTargetG();
        if (Math.abs(target - current) < PROTEIN_STEP_G) return;
        changes.add(new Change("protein_target_g", current, target, "protein_bodyweight",
                Map.of("weight", round(latestWeight, 1), "grams", target),
                String.format(Locale.ROOT,
                        "0.8 g of protein per pound at %.1f lb is about %d g", latestWeight, target)));
    }

    /** @return the new session target, or null when the current target already fits. */
    private Integer trainingChange(Snapshot s, List<Change> changes) {
        int current = s.activityTarget();
        double weekly = s.sessions() / (s.windowDays() / 7.0);
        Integer proposed = null;
        String rule = null;

        if (weekly < current - 1.0) {
            // Rebuild toward what the user actually does, with one session of headroom. This can
            // move by more than one when the stored target is far above reality; calling that a
            // "small" change would be dishonest, so the reason states the real average.
            proposed = Math.max(SESSIONS_MIN, Math.min(current - 1, (int) Math.round(weekly) + 1));
            rule = "activity_reduce";
        } else if (weekly >= current + 1.0 && current < SESSIONS_MAX) {
            proposed = Math.min(SESSIONS_MAX, current + 1);
            rule = "activity_increase";
        }
        if (proposed == null || proposed == current) return null;

        changes.add(new Change("activity_target", current, proposed, rule,
                Map.of("sessions", round(weekly, 1), "target", proposed),
                String.format(Locale.ROOT,
                        "actual training is %.1f sessions/week; the %d/week target matches that better",
                        weekly, proposed)));
        return proposed;
    }

    private void minutesChange(Snapshot s, int newSessions, List<Change> changes) {
        int perSession = (int) Math.round((double) s.trainingMinutes() / s.sessions());
        if (perSession < 10) {
            // A few seconds is not a real session length; do not build a weekly number from it.
            return;
        }
        int total = roundTo(newSessions * perSession, 15);
        total = clamp(total, MINUTES_MIN, MINUTES_MAX);
        int current = s.weeklyMinutes();
        if (Math.abs(total - current) < 15) return;
        changes.add(new Change("weekly_minutes", current, total, "weekly_minutes_align",
                Map.of("minutes", perSession, "total", total),
                String.format(Locale.ROOT,
                        "sessions average %d minutes, so %d minutes/week matches the %d/week target",
                        perSession, total, newSessions)));
    }

    private void stepChange(Snapshot s, List<Change> changes) {
        int current = s.stepTarget();
        double average = s.avgSteps();
        if (average < current * 1.15) return;
        int proposed = (int) (Math.ceil(average / 500.0) * 500);
        proposed = Math.min(proposed, current + STEPS_MAX_RAISE);
        proposed = clamp(proposed, STEPS_MIN, STEPS_MAX);
        if (proposed <= current) return;
        changes.add(new Change("step_target", current, proposed, "steps_increase",
                Map.of("steps", (int) Math.round(average), "target", proposed),
                String.format(Locale.ROOT,
                        "recorded average is %d steps/day, above the %d target; raise it to %d",
                        (int) Math.round(average), current, proposed)));
    }

    /* ------------------------------------------------------------------ basis & helpers */

    private Map<String, Object> basis(Snapshot s) {
        Map<String, Object> basis = new LinkedHashMap<>();
        basis.put("window_days", s.windowDays());

        Map<String, Object> weight = new LinkedHashMap<>();
        weight.put("readings", s.weights().size());
        if (!s.weights().isEmpty()) {
            LocalDate first = s.weights().get(0).date();
            LocalDate last = s.weights().get(s.weights().size() - 1).date();
            weight.put("span_days", (int) ChronoUnit.DAYS.between(first, last));
            weight.put("latest_lb", round(s.weights().get(s.weights().size() - 1).weightLb(), 1));
            Trend trend = trend(s.weights());
            if (trend != null) weight.put("weekly_rate_lb", round(trend.weeklyRateLb(), 2));
        }
        basis.put("weight", weight);

        Map<String, Object> training = new LinkedHashMap<>();
        training.put("sessions", s.sessions());
        training.put("weekly_sessions", round(s.sessions() / (s.windowDays() / 7.0), 1));
        training.put("minutes", s.trainingMinutes());
        basis.put("training", training);

        Map<String, Object> nutrition = new LinkedHashMap<>();
        nutrition.put("meal_days", s.mealDays());
        nutrition.put("avg_calories", round(s.avgCalories(), 0));
        nutrition.put("protein_days", s.proteinDays());
        nutrition.put("avg_protein_g", round(s.avgProteinG(), 0));
        basis.put("nutrition", nutrition);

        Map<String, Object> steps = new LinkedHashMap<>();
        steps.put("days", s.stepDays());
        steps.put("avg_steps", (int) Math.round(s.avgSteps()));
        basis.put("steps", steps);
        return basis;
    }

    private record Trend(int readings, int spanDays, double latestWeight, double changeLb,
                         double weeklyRateLb) {}

    /**
     * Least-squares weekly slope over the weigh-ins. Endpoints alone are too noisy for a decision
     * that changes a calorie target, so every reading contributes.
     */
    static Trend trend(List<WeightPoint> points) {
        if (points.size() < MIN_WEIGHT_READINGS) return null;
        LocalDate firstDate = points.get(0).date();
        LocalDate lastDate = points.get(points.size() - 1).date();
        long span = ChronoUnit.DAYS.between(firstDate, lastDate);
        if (span < MIN_WEIGHT_SPAN_DAYS) return null;

        double meanX = 0;
        double meanY = 0;
        for (WeightPoint p : points) {
            meanX += ChronoUnit.DAYS.between(firstDate, p.date());
            meanY += p.weightLb();
        }
        meanX /= points.size();
        meanY /= points.size();

        double numerator = 0;
        double denominator = 0;
        for (WeightPoint p : points) {
            double x = ChronoUnit.DAYS.between(firstDate, p.date()) - meanX;
            double y = p.weightLb() - meanY;
            numerator += x * y;
            denominator += x * x;
        }
        double perDay = denominator == 0 ? 0 : numerator / denominator;
        double change = points.get(points.size() - 1).weightLb() - points.get(0).weightLb();
        return new Trend(points.size(), (int) span, points.get(points.size() - 1).weightLb(),
                round(change, 2), round(perDay * 7, 2));
    }

    private static void addWeightGap(List<WeightPoint> weights, Set<String> gaps) {
        if (weights.size() < MIN_WEIGHT_READINGS) {
            gaps.add("weight_needs_three_readings");
        } else {
            gaps.add("weight_needs_two_weeks");
        }
    }

    private static boolean cooling(Snapshot s, String target) {
        return s.cooldownTargets().contains(target);
    }

    private static int clamp(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }

    private static int roundTo(int value, int step) {
        return Math.round(value / (float) step) * step;
    }

    static double round(double value, int scale) {
        return BigDecimal.valueOf(value).setScale(scale, RoundingMode.HALF_UP).doubleValue();
    }
}
