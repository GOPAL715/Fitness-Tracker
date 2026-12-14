import { useEffect, useState } from "react";
import {
  TrendingUp,
  Trophy,
  Ruler,
  Plus,
  ArrowUpRight,
  Activity,
  Moon,
  Footprints,
  HeartPulse,
  Sparkles,
  Scale,
  Target,
  Printer,
} from "lucide-react";
import { apiData, type DailyMetric, type Workout, type BodyMetric, type PersonalRecord } from "../lib/api/dataAdapter";
import type { Goal } from "../lib/types";
import { BarChart, EmptyState, Modal, SectionHeader, ProgressRing } from "../components/ui";
import { buildProgressReportHtml } from "../lib/progressReport";
import { formatDate, round, todayISO, dateOffset } from "../lib/utils";
import { getTrendsAnalytics, type TrendBucket, type TrendPoint } from "../lib/api/analyticsApi";
import { useAnalyticsRequest } from "../features/analytics/useAnalyticsRequest";
import {
  AnalyticsEmpty,
  AnalyticsError,
  AnalyticsLoading,
  AnalyticsPanel,
  TimezoneNotice,
} from "../features/analytics/AnalyticsStates";
import {
  weeklyVolumeSeries, muscleDistribution, underTrainedMuscles, rollingAverage,
  type SessionWithDetail,
} from "../lib/workoutMetrics";
import { computeGoalProgress } from "./GoalsView";
import { apiClient } from "../lib/api/apiClient";
import {
  distanceUnit, formatLength, formatWeight, fromDisplayLength, fromDisplayWeight, lengthUnit,
  normalizeUnits, toDisplayDistance, toDisplayLength, toDisplayWeight, weightUnit,
} from "../lib/units";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

/** The API returns null for an unmeasured value; never let it become NaN or "null" on screen. */
const num = (v: number | null | undefined) =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;

type Props = {
  metrics: DailyMetric[];
  workouts: Workout[];
  records: PersonalRecord[];
  body: BodyMetric[];
  sessions: SessionWithDetail[];
  goals: Goal[];
  onRefresh: () => void;
  units?: string;
};

type ChartKind = "readiness" | "sleep" | "steps" | "hrv";

export default function ProgressView({ metrics, workouts, records, body, sessions, goals, onRefresh, units: unitsProp }: Props) {
  const { t } = useLocale();
  const units = normalizeUnits(unitsProp);
  const [leaderboard, setLeaderboard] = useState<{ name: string; sessions: number; minutes: number }[]>([]);
  useEffect(() => {
    let active = true;
    apiClient<unknown>("/leaderboard/weekly")
      .then((rows) => { if (active && Array.isArray(rows)) setLeaderboard(rows as typeof leaderboard); })
      .catch(() => { /* opt-in surface: absence is fine */ });
    return () => { active = false; };
  }, []);
  const [chartKind, setChartKind] = useState<ChartKind>("readiness");

  function printReport() {
    const html = buildProgressReportHtml({ metrics, sessions, body, goals, generatedAt: new Date() });
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  /*
   * Phase 21: the server-side trend series.
   *
   * The window is a 90-day lookback, which is the backend default and stays inside its 366-day
   * bound. `dateOffset` walks local dates, so the window ends on the caller's own today rather than
   * a UTC one, matching how the rest of this view derives its dates.
   *
   * The bucket is part of the request key, so switching it refetches; the hook then discards any
   * response that arrives after a newer request, which is what stops a slow day-bucket reply from
   * repainting a month-bucket chart.
   */
  const [bucket, setBucket] = useState<TrendBucket>("week");
  const trendRange = { from: dateOffset(89), to: todayISO() };
  const trends = useAnalyticsRequest(
    () => getTrendsAnalytics({ from: trendRange.from, to: trendRange.to, bucket }),
    `trends:${bucket}:${trendRange.from}:${trendRange.to}`
  );
  const [openBody, setOpenBody] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    weight_lb: 180,
    body_fat_pct: 18,
    waist_in: 34,
    chest_in: 41,
    arm_in: 14,
    thigh_in: 23,
  });

  const chrono = [...metrics].sort((a, b) => a.metric_date.localeCompare(b.metric_date));
  const last14 = chrono.slice(-14);

  const chartData = last14.map((m) => {
    const label = formatDate(m.metric_date).split(" ")[1] ?? "";
    switch (chartKind) {
      case "sleep":
        return { label, value: Math.round(m.sleep_hours * 10) / 10 };
      case "steps":
        return { label, value: Math.round(m.steps / 100) };
      case "hrv":
        return { label, value: m.hrv };
      default:
        return { label, value: m.readiness };
    }
  });

  const chartUnit = chartKind === "steps" ? "00" : chartKind === "sleep" ? "h" : "";
  const chartColor = chartKind === "sleep" ? "var(--violet)" : chartKind === "steps" ? "var(--success)" : chartKind === "hrv" ? "var(--cyan)" : "var(--accent)";

  const latest = chrono[chrono.length - 1];
  const first = chrono[0];
  const weekWorkouts = workouts.filter((w) => w.completed);
  const avgEffort = weekWorkouts.length
    ? round(weekWorkouts.reduce((s, w) => s + w.perceived_effort, 0) / weekWorkouts.length, 1)
    : 0;
  const totalDistance = workouts.reduce((s, w) => s + (w.distance_miles ?? 0), 0);

  const bodyChrono = [...body].sort((a, b) => a.metric_date.localeCompare(b.metric_date));
  const latestBody = bodyChrono[bodyChrono.length - 1];
  const firstBody = bodyChrono[0];
  const weightChange = latestBody && firstBody ? round(latestBody.weight_lb - firstBody.weight_lb, 1) : 0;

  async function saveBody() {
    setSaving(true);
    setError(null);
    try {
      // A POST, not an upsert: the adapter has no row id to address, and the server resolves a
      // repeat for the same day to the existing row, so one measurement per day still holds.
      const { error: insertError } = await apiData.from("body_metrics").insert({
        metric_date: todayISO(),
        weight_lb: Number(form.weight_lb),
        body_fat_pct: Number(form.body_fat_pct),
        waist_in: Number(form.waist_in),
        chest_in: Number(form.chest_in),
        arm_in: Number(form.arm_in),
        thigh_in: Number(form.thigh_in),
      });
      if (insertError) {
        setError(t("progress.measurementsSaveError"));
        return;
      }
      setOpenBody(false);
      onRefresh();
    } catch {
      setError(t("progress.measurementsSaveError"));
    } finally {
      // finally, so a thrown request can never leave the button stuck on "Saving".
      setSaving(false);
    }
  }

  const monthlyReview = buildMonthlyReview(metrics, workouts, records, weightChange);
  const volumeSeries = weeklyVolumeSeries(sessions).map((b) => ({ ...b, value: toDisplayWeight(b.value, units) }));
  const distribution = muscleDistribution(sessions);
  const lagging = underTrainedMuscles(distribution);
  const activeGoals = goals.filter((g) => g.status === "active");
  const readinessValues = chrono.map((m) => m.readiness);
  const readinessAvg = readinessValues.length ? rollingAverage(readinessValues)[readinessValues.length - 1] : 0;

  /*
   * Maps a server bucket to a bar for the hand-rolled BarChart.
   *
   * A bucket with a null measure is omitted rather than drawn as zero. The server returns only
   * buckets that hold data, but a bucket can still hold activity while having no nutrition row, and
   * a zero-height bar labelled with a date would claim the user ate nothing on a day they simply
   * did not log. The gap is left visible.
   */
  const trendBars = trendBarsFor(trends.data?.buckets ?? [], bucket);

  return (
    <div className="flex-col" style={{ animation: "fadeInUp 0.4s ease both" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <SectionHeader title={t("progress.title")} subtitle={t("progress.subtitle")} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-secondary" onClick={printReport}>
            <Printer size={16} /> {t("progress.printReport")}
          </button>
          <button className="btn btn-secondary" onClick={() => setOpenBody(true)}>
            <Plus size={16} /> {t("progress.addMeasurement")}
          </button>
        </div>
      </div>

      {/* Momentum summary */}
      <div className="grid-4">
        <div className="card">
          <div className="stat-tile-top" style={{ marginBottom: 8 }}>
            <span className="stat-label">{t("progress.readinessToday")}</span>
            <div className="stat-icon" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent)" }}><Activity size={18} /></div>
          </div>
          <div className="stat-value">{latest?.readiness ?? 0}</div>
          <span className="stat-meta">{first ? t("progress.startedAt", { value: num(first.readiness) }) : t("progress.noBaseline")}</span>
        </div>
        <div className="card">
          <div className="stat-tile-top" style={{ marginBottom: 8 }}>
            <span className="stat-label">{t("progress.avgSleep")}</span>
            <div className="stat-icon" style={{ background: "rgba(167,139,250,0.14)", color: "var(--violet)" }}><Moon size={18} /></div>
          </div>
          <div className="stat-value">
            {chrono.length ? round(chrono.reduce((s, m) => s + num(m.sleep_hours), 0) / chrono.length, 1) : 0}
          </div>
          <span className="stat-meta">{t("progress.hoursPerNight")}</span>
        </div>
        <div className="card">
          <div className="stat-tile-top" style={{ marginBottom: 8 }}>
            <span className="stat-label">{t("progress.avgSteps")}</span>
            <div className="stat-icon" style={{ background: "rgba(74,222,128,0.14)", color: "var(--success)" }}><Footprints size={18} /></div>
          </div>
          <div className="stat-value">
            {chrono.length ? Math.round(chrono.reduce((s, m) => s + num(m.steps), 0) / chrono.length).toLocaleString() : 0}
          </div>
          <span className="stat-meta">{t("progress.perDay")}</span>
        </div>
        <div className="card">
          <div className="stat-tile-top" style={{ marginBottom: 8 }}>
            <span className="stat-label">{t("progress.avgEffort")}</span>
            <div className="stat-icon" style={{ background: "color-mix(in srgb, var(--warning) 14%, transparent)", color: "var(--warning)" }}><HeartPulse size={18} /></div>
          </div>
          <div className="stat-value">{avgEffort}</div>
          <span className="stat-meta">{t("progress.rpeAcross")}</span>
        </div>
      </div>

      {/* Server-side trends: day, week or month */}
      <AnalyticsPanel
        title={t("progress.trends")}
        icon={<TrendingUp size={18} color="var(--accent)" />}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 8 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }} role="group" aria-label={t("progress.trendBucket")}>
            {(["day", "week", "month"] as TrendBucket[]).map((b) => (
              <button
                key={b}
                className={`nav-btn ${bucket === b ? "nav-btn-active" : ""}`}
                style={{ padding: "6px 12px", fontSize: 13, textTransform: "capitalize" }}
                aria-pressed={bucket === b}
                onClick={() => setBucket(b)}
              >
                {t(({ day: "progress.bucketDay", week: "progress.bucketWeek", month: "progress.bucketMonth" })[b] as TranslationKey)}
              </button>
            ))}
          </div>
          {trends.data && (
            <TimezoneNotice timezone={trends.data.timezone} resolved={trends.data.timezone_resolved} />
          )}
        </div>

        {trends.loading && !trends.data ? (
          <AnalyticsLoading label={t("progress.loadingTrends", { bucket })} />
        ) : trends.error && !trends.data ? (
          <AnalyticsError message={trends.error} onRetry={trends.reload} />
        ) : trendBars.length === 0 ? (
          <AnalyticsEmpty
            title={t("progress.noBucketData", { bucket })}
            message={t("progress.trendsEmptyMsg")}
          />
        ) : (
          <>
            <BarChart data={trendBars} color="var(--accent)" unit=" steps" />
            <p style={{ fontSize: 12, color: "var(--text-faint)", margin: "8px 0 0", lineHeight: 1.5 }}>
              {t((trends.data?.buckets.length ?? 0) === 1 ? "progress.bucketsNoteOne" : "progress.bucketsNote", {
                count: trends.data?.buckets.length ?? 0,
                bucket: t(({ day: "progress.bucketDay", week: "progress.bucketWeek", month: "progress.bucketMonth" })[bucket] as TranslationKey),
              })}
            </p>
          </>
        )}
      </AnalyticsPanel>

      {/* Chart */}
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <TrendingUp size={18} color="var(--accent)" />
            <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("progress.trend14")}</span>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {([
              { id: "readiness", label: t("progress.chartReadiness") },
              { id: "sleep", label: t("progress.chartSleep") },
              { id: "steps", label: t("progress.chartSteps") },
              { id: "hrv", label: t("progress.chartHrv") },
            ] as const).map((c) => (
              <button
                key={c.id}
                className={`nav-btn ${chartKind === c.id ? "nav-btn-active" : ""}`}
                style={{ padding: "6px 12px", fontSize: 13 }}
                onClick={() => setChartKind(c.id)}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
        {chartData.length === 0 ? (
          <EmptyState
            icon={<TrendingUp size={28} color="var(--text-faint)" />}
            title={t("progress.noTrendTitle")}
            message={t("progress.noTrendMsg")}
          />
        ) : (
          <>
            <BarChart data={chartData} color={chartColor} unit={chartUnit} />
            <p style={{ fontSize: 12, color: "var(--text-faint)", margin: "8px 0 0" }}>
              {chartKind === "readiness" && t("progress.chartNoteReadiness")}
              {chartKind === "sleep" && t("progress.chartNoteSleep")}
              {chartKind === "steps" && t("progress.chartNoteSteps")}
              {chartKind === "hrv" && t("progress.chartNoteHrv")}
            </p>
          </>
        )}
      </div>

      {/* Training volume */}
      <div className="card">
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
          <TrendingUp size={18} color="var(--success)" />
          <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("progress.volumeTitle")}</span>
        </div>
        <p style={{ fontSize: 12, color: "var(--text-faint)", margin: "0 0 4px" }}>
          {t("progress.volumeNote")}
        </p>
        {volumeSeries.every((v) => v.value === 0) ? (
          <EmptyState
            icon={<TrendingUp size={28} color="var(--text-faint)" />}
            title={t("progress.noVolumeTitle")}
            message={t("progress.noVolumeMsg")}
          />
        ) : (
          <BarChart data={volumeSeries} color="var(--success)" unit={` ${weightUnit(units)}`} />
        )}
      </div>

      {/* Muscle distribution */}
      {distribution.length > 0 && (
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
            <Activity size={18} color="var(--accent)" />
            <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("progress.muscleBalance")}</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {distribution.map((d) => (
              <div key={d.muscle}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}>
                  <span style={{ fontSize: 13, color: "var(--text-secondary)", fontWeight: 600 }}>{d.muscle}</span>
                  <span className="stat-meta">{t("progress.setsShare", { sets: d.sets, share: d.share })}</span>
                </div>
                <div className="stat-bar">
                  <div className="stat-bar-fill" style={{ width: `${d.share}%`, background: d.share > 30 ? "var(--warning)" : "var(--accent)" }} />
                </div>
              </div>
            ))}
          </div>
          {lagging.length > 0 && (
            <p className="estimate-note" style={{ marginTop: 14 }}>
              {t("progress.underTrained", { muscles: lagging.join(", ") })}
            </p>
          )}
        </div>
      )}

      {/* Goal progress on the analytics screen */}
      {activeGoals.length > 0 && (
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
            <Target size={18} color="var(--accent)" />
            <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("progress.goalProgress")}</span>
          </div>
          <div className="flex-col" style={{ gap: 14 }}>
            {activeGoals.map((g) => {
              const p = computeGoalProgress(g);
              return (
                <div key={g.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5, gap: 10 }}>
                    <span style={{ fontSize: 13, color: "var(--text-secondary)", fontWeight: 600 }}>{g.title}</span>
                    <span className="stat-meta">{g.current_value} / {g.target_value} {g.unit} · {p.pct}%</span>
                  </div>
                  <div className="stat-bar">
                    <div className="stat-bar-fill" style={{ width: `${p.pct}%`, background: p.pct >= 100 ? "var(--success)" : "var(--accent)" }} />
                  </div>
                </div>
              );
            })}
          </div>
          <p className="estimate-note" style={{ marginTop: 12 }}>
            {t("progress.readinessNote", { avg: readinessAvg })}
          </p>
        </div>
      )}

      {/* Monthly review */}
      <div className="card" style={{ background: "linear-gradient(135deg, color-mix(in srgb, var(--accent-solid) 8%, transparent), var(--surface-2))" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <Sparkles size={18} color="var(--accent)" />
          <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("progress.monthlyReview")}</span>
        </div>
        <div className="grid-2">
          <div className="flex-col" style={{ gap: 12 }}>
            {monthlyReview.map((r) => (
              <div key={r.label} style={{ display: "flex", gap: 12 }}>
                <div style={{ width: 4, borderRadius: 2, background: r.color, flexShrink: 0 }} />
                <div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", marginBottom: 2 }}>{r.labelKey ? t(r.labelKey, r.labelVars) : r.label}</div>
                  <p style={{ fontSize: 13, color: "var(--text-muted)", margin: 0, lineHeight: 1.55 }}>{r.detailKey ? t(r.detailKey, r.detailVars) : r.detail}</p>
                </div>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 24, flexWrap: "wrap" }}>
            <ProgressRing
              value={metrics.length ? round((metrics.reduce((s, m) => s + num(m.steps), 0) / metrics.length / 10000) * 100) : 0}
              max={100}
              size={120}
              stroke={11}
              color="var(--success)"
              sublabel={t("progress.stepGoal")}
            />
            <ProgressRing
              value={chrono.length ? round((chrono.reduce((s, m) => s + num(m.sleep_hours), 0) / chrono.length / 8) * 100) : 0}
              max={100}
              size={120}
              stroke={11}
              color="var(--violet)"
              sublabel={t("progress.sleepGoal")}
            />
          </div>
        </div>
      </div>

      {/* Personal records */}
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <Trophy size={18} color="var(--amber)" />
          <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-secondary)", margin: 0 }}>{t("progress.recordsTitle")}</h3>
        </div>
        {records.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<Trophy size={28} color="var(--text-faint)" />}
              title={t("progress.noRecordsTitle")}
              message={t("progress.noRecordsMsg")}
            />
          </div>
        ) : (
          <div className="grid-3">
            {records.map((r) => {
              const gain = r.previous_value !== null && r.previous_value !== undefined ? round(r.record_value - r.previous_value, 1) : null;
              return (
                <div className="card" key={r.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)" }}>{r.exercise}</div>
                      <div style={{ fontSize: 12, color: "var(--text-faint)", marginTop: 3 }}>{formatDate(r.achieved_date)}</div>
                    </div>
                    <div className="stat-icon" style={{ background: "rgba(251,191,36,0.14)", color: "var(--amber)", width: 32, height: 32 }}>
                      <Trophy size={15} />
                    </div>
                  </div>
                  <div style={{ marginTop: 12, display: "flex", alignItems: "baseline", gap: 6 }}>
                    <span style={{ fontSize: 24, fontWeight: 800, color: "var(--text-primary)" }}>{r.record_value}</span>
                    <span className="stat-unit">{r.unit}</span>
                    {gain !== null && gain > 0 && (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 2, color: "var(--success)", fontSize: 12, fontWeight: 700, marginLeft: "auto" }}>
                        <ArrowUpRight size={13} /> +{gain}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Body measurements */}
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <Ruler size={18} color="var(--cyan)" />
          <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-secondary)", margin: 0 }}>{t("progress.bodyTitle")}</h3>
        </div>
        {!latestBody ? (
          <div className="card">
            <EmptyState
              icon={<Scale size={28} color="var(--text-faint)" />}
              title={t("progress.noMeasurementsTitle")}
              message={t("progress.noMeasurementsMsg")}
              action={
                <button className="btn btn-sm" onClick={() => setOpenBody(true)}>
                  <Plus size={14} /> {t("progress.addMeasurement")}
                </button>
              }
            />
          </div>
        ) : (
          <div className="card">
            <div className="grid-4" style={{ marginBottom: 16 }}>
              <div>
                <div style={{ fontSize: 26, fontWeight: 800, color: "var(--text-primary)" }}>
                  {formatWeight(latestBody.weight_lb, units)} <span className="stat-unit">{weightUnit(units)}</span>
                </div>
                <span className="stat-meta">
                  {weightChange === 0
                    ? t("progress.unchanged")
                    : t("progress.sinceStart", {
                        delta: weightChange > 0 ? "+" : "-",
                        value: formatWeight(Math.abs(weightChange), units),
                        unit: weightUnit(units),
                      })}
                </span>
              </div>
              <div>
                <div style={{ fontSize: 26, fontWeight: 800, color: "var(--text-primary)" }}>
                  {latestBody.body_fat_pct} <span className="stat-unit">%</span>
                </div>
                <span className="stat-meta">{t("progress.bodyFat")}</span>
              </div>
              <div>
                <div style={{ fontSize: 26, fontWeight: 800, color: "var(--text-primary)" }}>
                  {formatLength(latestBody.waist_in, units)} <span className="stat-unit">{lengthUnit(units)}</span>
                </div>
                <span className="stat-meta">{t("progress.waist")}</span>
              </div>
              <div>
                <div style={{ fontSize: 26, fontWeight: 800, color: "var(--text-primary)" }}>
                  {formatLength(latestBody.arm_in, units)} <span className="stat-unit">{lengthUnit(units)}</span>
                </div>
                <span className="stat-meta">{t("progress.arm")}</span>
              </div>
            </div>
            <p style={{ fontSize: 12, color: "var(--text-faint)", margin: 0 }}>
              {t(bodyChrono.length === 1 ? "progress.measuredOnOne" : "progress.measuredOn", { date: formatDate(latestBody.metric_date), count: bodyChrono.length })}
            </p>
          </div>
        )}
      </div>

      {/* Distance */}
      {totalDistance > 0 && (
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
            <Activity size={18} color="var(--success)" />
            <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("progress.distanceTitle")}</span>
          </div>
          <div style={{ fontSize: 28, fontWeight: 800, color: "var(--text-primary)" }}>
            {toDisplayDistance(totalDistance, units)} <span className="stat-unit">{distanceUnit(units)}</span>
          </div>
          <span className="stat-meta">{t("progress.distanceMeta", { count: workouts.filter((w) => w.distance_miles).length })}</span>
        </div>
      )}

      {leaderboard.length > 0 && (
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
            <Trophy size={18} color="var(--amber)" />
            <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("progress.leaderboard")}</span>
          </div>
          <p className="stat-meta" style={{ margin: "0 0 10px" }}>{t("progress.leaderboardNote")}</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {leaderboard.map((row, i) => (
              <div key={`${row.name}-${i}`} style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                <span style={{ color: "var(--text-body)" }}>{i + 1}. {row.name}</span>
                <span className="stat-meta">{t("progress.leaderboardRow", { sessions: row.sessions, minutes: row.minutes })}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {openBody && (
        <Modal title={t("progress.measurementModal")} onClose={() => setOpenBody(false)}>
          <div className="flex-col" style={{ gap: 16 }}>
            {error && (
              <div style={{ background: "color-mix(in srgb, var(--danger) 12%, transparent)", border: "1px solid color-mix(in srgb, var(--danger) 30%, transparent)", color: "var(--danger-strong)", padding: "10px 14px", borderRadius: 10, fontSize: 13 }}>
                {error}
              </div>
            )}
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("progress.weightLabel", { unit: weightUnit(units) })}</label>
                <input className="form-input" type="number" step="0.1" value={toDisplayWeight(form.weight_lb, units)} onChange={(e) => setForm({ ...form, weight_lb: fromDisplayWeight(Number(e.target.value), units) })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t("progress.bodyFatLabel")}</label>
                <input className="form-input" type="number" step="0.1" value={form.body_fat_pct} onChange={(e) => setForm({ ...form, body_fat_pct: Number(e.target.value) })} />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("progress.waistLabel", { unit: lengthUnit(units) })}</label>
                <input className="form-input" type="number" step="0.1" value={toDisplayLength(form.waist_in, units)} onChange={(e) => setForm({ ...form, waist_in: fromDisplayLength(Number(e.target.value), units) })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t("progress.chestLabel", { unit: lengthUnit(units) })}</label>
                <input className="form-input" type="number" step="0.1" value={toDisplayLength(form.chest_in, units)} onChange={(e) => setForm({ ...form, chest_in: fromDisplayLength(Number(e.target.value), units) })} />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("progress.armLabel", { unit: lengthUnit(units) })}</label>
                <input className="form-input" type="number" step="0.1" value={toDisplayLength(form.arm_in, units)} onChange={(e) => setForm({ ...form, arm_in: fromDisplayLength(Number(e.target.value), units) })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t("progress.thighLabel", { unit: lengthUnit(units) })}</label>
                <input className="form-input" type="number" step="0.1" value={toDisplayLength(form.thigh_in, units)} onChange={(e) => setForm({ ...form, thigh_in: fromDisplayLength(Number(e.target.value), units) })} />
              </div>
            </div>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn btn-secondary" onClick={() => setOpenBody(false)}>{t("common.cancel")}</button>
              <button className="btn" onClick={saveBody} disabled={saving}>{saving ? t("common.saving") : t("progress.saveMeasurement")}</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

type MonthlyReviewItem = {
  label: string;
  detail: string;
  color: string;
  labelKey?: TranslationKey;
  labelVars?: Record<string, string | number>;
  detailKey?: TranslationKey;
  detailVars?: Record<string, string | number>;
};

function buildMonthlyReview(
  metrics: DailyMetric[],
  workouts: Workout[],
  records: PersonalRecord[],
  weightChange: number
): MonthlyReviewItem[] {
  const reviews: MonthlyReviewItem[] = [];
  const completed = workouts.filter((w) => w.completed);

  if (completed.length) {
    const totalMin = completed.reduce((s, w) => s + w.duration_minutes, 0);
    reviews.push({
      label: `${completed.length} sessions completed`,
      detail: `You logged ${totalMin} training minutes. That consistency is what drives long-term change.`,
      color: "var(--accent)",
      labelKey: "progress.reviewSessionsLabel",
      labelVars: { count: completed.length },
      detailKey: "progress.reviewSessionsDetail",
      detailVars: { minutes: totalMin },
    });
  }

  if (records.length) {
    reviews.push({
      label: `${records.length} personal records tracked`,
      detail: `Your standout is ${records[0].exercise} at ${records[0].record_value} ${records[0].unit}.`,
      color: "var(--amber)",
      labelKey: "progress.reviewRecordsLabel",
      labelVars: { count: records.length },
      detailKey: "progress.reviewRecordsDetail",
      detailVars: { exercise: records[0].exercise, value: records[0].record_value, unit: records[0].unit },
    });
  }

  if (metrics.length >= 7) {
    const half = Math.floor(metrics.length / 2);
    const recent = metrics.slice(0, half);
    const older = metrics.slice(half);
    const recentAvg = recent.reduce((s, m) => s + m.readiness, 0) / recent.length;
    const olderAvg = older.reduce((s, m) => s + m.readiness, 0) / older.length;
    const diff = Math.round(recentAvg - olderAvg);
    reviews.push({
      label: diff >= 0 ? `Readiness up ${diff} points` : `Readiness down ${Math.abs(diff)} points`,
      detail:
        diff >= 0
          ? "Recovery capacity is improving compared with the earlier part of this period."
          : "Recovery dipped recently. More sleep and fewer back to back hard days would help.",
      color: diff >= 0 ? "var(--success)" : "var(--warning)",
      labelKey: diff >= 0 ? "progress.reviewReadinessUp" : "progress.reviewReadinessDown",
      labelVars: { diff: Math.abs(diff) },
      detailKey: diff >= 0 ? "progress.reviewReadinessUpDetail" : "progress.reviewReadinessDownDetail",
    });
  }

  if (weightChange !== 0) {
    reviews.push({
      label: `Weight ${weightChange > 0 ? "up" : "down"} ${Math.abs(weightChange)} lb`,
      detail: "Body composition changes slowly. Pair this with strength and measurement trends, not weight alone.",
      color: "var(--cyan)",
      labelKey: weightChange > 0 ? "progress.reviewWeightUp" : "progress.reviewWeightDown",
      labelVars: { amount: Math.abs(weightChange) },
      detailKey: "progress.reviewWeightDetail",
    });
  }

  if (!reviews.length) {
    reviews.push({
      label: "Building your baseline",
      detail: "Log a few sessions and daily metrics to unlock a personalized monthly review.",
      color: "var(--text-muted)",
      labelKey: "progress.reviewBaselineLabel",
      detailKey: "progress.reviewBaselineDetail",
    });
  }

  return reviews.slice(0, 4);
}
/**
 * Server buckets to bars for the existing hand-rolled chart.
 *
 * Phase 21. No charting library is introduced: this maps the analytics response onto the same
 * `{ label, value }` shape `BarChart` already accepts, so the series reuses the app's own
 * component and styling.
 *
 * A bucket whose steps are null is skipped instead of drawn at zero. The server already omits
 * buckets with no data at all, but a bucket can carry activity and no step count, and rendering that
 * as a zero-height bar would state the user took no steps that day - a claim about a measurement
 * that was never made. Leaving the bar out keeps the gap visible.
 */
/**
 * Known limitation (Phase 21): only `steps` and `start` are read from each bucket.
 *
 * The server returns every measure it aggregated - activity, nutrition including fiber, and the
 * workout split - but this panel charts steps alone. That is a deliberate scope limit rather than an
 * oversight: a metric selector belongs in its own change, and reading a measure into a component that
 * has no way to show it would only obscure the contract.
 *
 * The unused fields are cheap to carry. At the 90-day default a `day` bucket is at most 90 buckets of
 * roughly 300 bytes each, about 28 KB uncompressed, and gzip cuts that to a few KB; `week` and `month`
 * return at most 13 and 4 buckets. That is a small response for a dashboard, so nothing is trimmed
 * from the payload and the backend is left unchanged.
 */
export function trendBarsFor(points: TrendPoint[], bucket: TrendBucket): { label: string; value: number }[] {
  return points
    .filter((p) => p.steps !== null && p.steps !== undefined)
    .map((p) => ({
      // A day bucket labels with the day number; a week or month needs the month, because a bare
      // "12" repeated across weeks would be ambiguous.
      label:
        bucket === "day"
          ? String(Number(p.start.slice(8, 10)))
          : new Date(p.start + "T00:00:00").toLocaleDateString(undefined, { month: "short" }),
      value: p.steps as number,
    }));
}