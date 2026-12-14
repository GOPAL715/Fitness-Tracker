import { describe, expect, it } from "vitest";
import { buildProgressReportHtml } from "../src/lib/progressReport";

describe("buildProgressReportHtml", () => {
  const html = buildProgressReportHtml({
    generatedAt: new Date("2026-12-14T10:00:00Z"),
    metrics: [
      { metric_date: "2026-12-13", steps: 9000, sleep_hours: 8, readiness: 80 },
      { metric_date: "2026-11-20", steps: 100, sleep_hours: 5, readiness: 40 },
    ],
    sessions: [
      { title: "Leg <Day> & Co", workout_type: "Strength", duration_minutes: 60, completed: true, session_date: "2026-12-13" },
      { title: "Skipped one", duration_minutes: 30, completed: false, session_date: "2026-12-12" },
    ],
    body: [{ metric_date: "2026-12-13", weight_lb: 181.5 }],
    goals: [{ title: "Bench 140", status: "active", current_value: 110, target_value: 140, unit: "lb" }],
  });

  it("renders a standalone report with KPIs from the last 14 days only", () => {
    expect(html).not.toContain("BEGIN:VCALENDAR");
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("2026-12-13");
    expect(html).not.toContain("2026-11-20");
    expect(html).toContain("9000");
    expect(html).toContain("181.5");
  });

  it("escapes user text and excludes unfinished sessions", () => {
    expect(html).toContain("Leg &lt;Day&gt; &amp; Co");
    expect(html).not.toContain("Leg <Day>");
    expect(html).not.toContain("Skipped one");
  });
});
