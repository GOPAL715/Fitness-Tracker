// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { appleHealthToCsv, parseAppleDate } from "../src/lib/appleHealth";

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<HealthData locale="en_US">
  <Record type="HKQuantityTypeIdentifierStepCount" sourceName="iPhone" unit="count" startDate="2026-11-30 08:00:00 +0530" endDate="2026-11-30 08:05:00 +0530" value="1200"/>
  <Record type="HKQuantityTypeIdentifierStepCount" sourceName="iPhone" unit="count" startDate="2026-11-30 20:00:00 +0530" endDate="2026-11-30 20:05:00 +0530" value="800"/>
  <Record type="HKQuantityTypeIdentifierStepCount" sourceName="iPhone" unit="count" startDate="2026-12-01 09:00:00 +0530" endDate="2026-12-01 09:05:00 +0530" value="3000"/>
  <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Watch" startDate="2026-11-30 23:00:00 +0530" endDate="2026-12-01 06:30:00 +0530" value="HKCategoryValueSleepAnalysisAsleepCore"/>
  <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Watch" startDate="2026-12-01 06:30:00 +0530" endDate="2026-12-01 07:00:00 +0530" value="HKCategoryValueSleepAnalysisAwake"/>
  <Record type="HKQuantityTypeIdentifierRestingHeartRate" unit="count/min" startDate="2026-11-30 07:00:00 +0530" endDate="2026-11-30 07:01:00 +0530" value="58"/>
  <Record type="HKQuantityTypeIdentifierRestingHeartRate" unit="count/min" startDate="2026-11-30 22:00:00 +0530" endDate="2026-11-30 22:01:00 +0530" value="62"/>
  <Record type="HKQuantityTypeIdentifierHeartRateVariabilitySDNN" unit="ms" startDate="2026-11-30 07:00:00 +0530" endDate="2026-11-30 07:01:00 +0530" value="45.5"/>
  <Record type="HKQuantityTypeIdentifierActiveEnergyBurned" unit="kcal" startDate="2026-11-30 18:00:00 +0530" endDate="2026-11-30 18:30:00 +0530" value="250"/>
  <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="32.4" durationUnit="min" sourceName="Watch" startDate="2026-11-30 18:00:00 +0530" endDate="2026-11-30 18:32:24 +0530"/>
</HealthData>`;

describe("appleHealthToCsv", () => {
  it("aggregates records by day into the import CSV contract", () => {
    const { csv, days } = appleHealthToCsv(SAMPLE);
    expect(days).toBe(2);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("metric_date,steps,sleep_hours,water_oz,calories_burned,resting_heart_rate,hrv,active_minutes");
    // 2026-11-30: steps 2000, sleep 7.5h, kcal 250, RHR avg 60, HRV 45.5, active 32 min
    expect(lines[1]).toBe("2026-11-30,2000,7.5,,250,60,45.5,32");
    // 2026-12-01: only steps recorded
    expect(lines[2]).toBe("2026-12-01,3000,,,,,,");
  });

  it("ignores awake/in-bed sleep stages", () => {
    const { csv } = appleHealthToCsv(SAMPLE);
    expect(csv).not.toContain("8");
  });

  it("throws on malformed XML", () => {
    expect(() => appleHealthToCsv("<HealthData><Record></HealthData>")).toThrow();
  });

  it("parses Apple timestamps with numeric offsets", () => {
    const d = parseAppleDate("2026-01-01 08:00:00 +0530");
    expect(d?.toISOString()).toBe("2026-01-01T02:30:00.000Z");
    expect(parseAppleDate("not a date")).toBeNull();
  });
});
