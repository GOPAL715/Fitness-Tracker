/**
 * Printable progress report: a standalone HTML document (blob URL opened in a new
 * tab for the browser's print/PDF flow) summarising the last 14 days from the same
 * in-memory data the Progress tab renders. Pure string building — no server round
 * trip, no health values beyond what the user already sees on screen, and every
 * user-supplied string is HTML-escaped.
 */
export type ReportMetric = { metric_date: string; steps?: number | null; sleep_hours?: number | null; readiness?: number | null };
export type ReportSession = {
  title?: string | null;
  workout_type?: string | null;
  duration_minutes?: number | null;
  completed?: boolean | null;
  session_date?: string | null;
  started_at?: string | null;
};
export type ReportBody = { metric_date: string; weight_lb?: number | null };
export type ReportGoal = { title?: string | null; status?: string | null; current_value?: number | null; target_value?: number | null; unit?: string | null };

export type ProgressReportInput = {
  metrics: ReportMetric[];
  sessions: ReportSession[];
  body: ReportBody[];
  goals: ReportGoal[];
  generatedAt: Date;
};

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sessionDay(s: ReportSession): string {
  return (s.session_date ?? s.started_at ?? "").slice(0, 10);
}

export function buildProgressReportHtml(input: ProgressReportInput): string {
  const { metrics, sessions, body, goals, generatedAt } = input;
  const cutoff = new Date(generatedAt.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const recentMetrics = metrics.filter((m) => m.metric_date >= cutoff).slice().sort((a, b) => a.metric_date.localeCompare(b.metric_date));
  const recentSessions = sessions.filter((s) => s.completed).slice().sort((a, b) => sessionDay(b).localeCompare(sessionDay(a)));
  const totalMinutes = recentSessions.reduce((sum, s) => sum + (s.duration_minutes ?? 0), 0);
  const slept = recentMetrics.filter((m) => m.sleep_hours != null);
  const avgSleep = slept.length ? slept.reduce((s, m) => s + (m.sleep_hours ?? 0), 0) / slept.length : null;
  const stepped = recentMetrics.filter((m) => m.steps != null);
  const avgSteps = stepped.length ? Math.round(stepped.reduce((s, m) => s + (m.steps ?? 0), 0) / stepped.length) : null;
  const latestBody = body.slice().sort((a, b) => b.metric_date.localeCompare(a.metric_date))[0] ?? null;

  const metricRows = recentMetrics
    .map((m) => `<tr><td>${esc(m.metric_date)}</td><td>${m.steps ?? "—"}</td><td>${m.readiness ?? "—"}</td><td>${m.sleep_hours ?? "—"}</td></tr>`)
    .join("\n");
  const sessionRows = recentSessions.slice(0, 15)
    .map((s) => `<tr><td>${esc(sessionDay(s))}</td><td>${esc(s.title ?? "Workout")}</td><td>${esc(s.workout_type ?? "")}</td><td>${s.duration_minutes ?? "—"}</td></tr>`)
    .join("\n");
  const goalItems = goals
    .map((g) => `<li><strong>${esc(g.title ?? "Goal")}</strong> — ${g.current_value ?? "—"} / ${g.target_value ?? "—"} ${esc(g.unit ?? "")} (${esc(g.status ?? "")})</li>`)
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>AI FitTrack — Progress report</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 32px; color: #111827; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 16px; margin: 24px 0 8px; }
  .sub { color: #4b5563; font-size: 13px; }
  table { border-collapse: collapse; width: 100%; font-size: 13px; }
  th, td { border: 1px solid #d1d5db; padding: 6px 8px; text-align: left; }
  th { background: #f3f4f6; }
  .kpis { display: flex; gap: 16px; flex-wrap: wrap; margin-top: 12px; }
  .kpi { border: 1px solid #d1d5db; border-radius: 8px; padding: 10px 14px; }
  .kpi b { display: block; font-size: 18px; }
</style>
</head>
<body>
<h1>AI FitTrack — Progress report</h1>
<p class="sub">Generated ${esc(generatedAt.toISOString().slice(0, 19).replace("T", " "))} · Last 14 days from your logged data</p>
<div class="kpis">
  <div class="kpi"><b>${recentSessions.length}</b>workouts</div>
  <div class="kpi"><b>${totalMinutes}</b>minutes</div>
  <div class="kpi"><b>${avgSteps ?? "—"}</b>avg steps/day</div>
  <div class="kpi"><b>${avgSleep != null ? avgSleep.toFixed(1) : "—"}</b>avg sleep (h)</div>
  <div class="kpi"><b>${latestBody?.weight_lb ?? "—"}</b>latest weight (lb)</div>
</div>
<h2>Daily metrics</h2>
<table><thead><tr><th>Date</th><th>Steps</th><th>Readiness</th><th>Sleep (h)</th></tr></thead>
<tbody>
${metricRows || '<tr><td colspan="4">No metrics recorded in this window.</td></tr>'}
</tbody></table>
<h2>Recent workouts</h2>
<table><thead><tr><th>Date</th><th>Title</th><th>Type</th><th>Minutes</th></tr></thead>
<tbody>
${sessionRows || '<tr><td colspan="4">No completed workouts in this window.</td></tr>'}
</tbody></table>
<h2>Goals</h2>
<ul>
${goalItems || "<li>No goals yet.</li>"}
</ul>
<p class="sub">General fitness tracking record — not medical advice.</p>
</body>
</html>`;
}
