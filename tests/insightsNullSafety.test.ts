import { describe, expect, it } from "vitest";
import { buildInsights, buildRecommendation } from "../src/lib/insights";
import type { DailyMetric, Profile } from "../src/lib/domain";

const profile: Profile = {
  id: "p", display_name: "Test", goal: "Build strength", activity_target: 4,
  weekly_minutes: 180, fitness_level: "Intermediate", equipment: "Full gym", limitations: "",
  sleep_target_hours: 8, step_target: 8000, calorie_target: 2400, protein_target_g: 150,
  water_target_oz: 100, target_weight_lb: 180,
};

const metric = (over: Partial<DailyMetric> = {}): DailyMetric => ({
  id: "m", metric_date: "2026-12-01", steps: 0, sleep_hours: 0, calories_burned: 0,
  water_oz: 0, resting_heart_rate: 0, readiness: 0, hrv: 0, stress_level: 0, ...over,
});

describe("null-safe insight text", () => {
  it("does not print null for an unmeasured sleep value", () => {
    const insights = buildInsights(metric(), [], [], profile);
    const serialized = JSON.stringify(insights);
    expect(serialized).not.toContain("null");
    expect(insights.some((i) => i.title.includes("No sleep logged"))).toBe(true);
  });

  it("uses zero for an unmeasured hydration value", () => {
    const rec = buildRecommendation(metric(), [], profile, 80);
    expect(rec.body).toContain("0 of 100 ounces");
    expect(rec.body).not.toContain("null");
  });

  it("still reports a measured sleep gap", () => {
    const insights = buildInsights(metric({ sleep_hours: 6 }), [], [], profile);
    expect(insights.some((i) => i.title.includes("2 hours short on sleep"))).toBe(true);
  });
});
