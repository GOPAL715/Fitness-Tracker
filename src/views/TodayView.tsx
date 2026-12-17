import { useState } from "react";
import {
  Footprints,
  Moon,
  Flame,
  Droplets,
  HeartPulse,
  Check,
  ChevronRight,
  Sparkles,
  Zap,
  Info,
  Lightbulb,
  TrendingUp,
  AlertTriangle,
  Plus,
  Timer,
  Award,
  Utensils,
} from "lucide-react";
import type { DailyMetric, Workout, Profile, Meal } from "../lib/domain";
import type { Habit, HabitLog } from "../lib/types";
import {
  buildInsights,
  buildRecommendation,
  buildScoreCards,
  computeReadiness,
  computeStreak,
  computeWeekProgress,
  computeTrainingLoad,
} from "../lib/insights";
import { ProgressRing, StatTile, EmptyState } from "../components/ui";
import { todayNutrition, habitsCompletedToday } from "../lib/dailySummary";
import { formatLongDate, todayISO, round } from "../lib/utils";
import { getDashboardAnalytics } from "../lib/api/analyticsApi";
import { useAnalyticsRequest } from "../features/analytics/useAnalyticsRequest";
import {
  AnalyticsError,
  AnalyticsLoading,
  AnalyticsPanel,
  Measure,
  TimezoneNotice,
} from "../features/analytics/AnalyticsStates";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";
import { useLiveTodayTotals } from "../lib/liveTodayTotals";

type Props = {
  profile: Profile | null;
  todayMetric: DailyMetric | null;
  recent: DailyMetric[];
  workouts: Workout[];
  meals: Meal[];
  habits: Habit[];
  habitLogs: HabitLog[];
  onRefresh: () => void;
  onLogWater: (oz: number) => Promise<void>;
  onOpenWorkouts: () => void;
  onOpenHabits: () => void;
  onOpenGoals: () => void;
  onQuickLog?: () => void;
};

const toneIcon = {
  positive: <TrendingUp size={16} color="var(--success)" />,
  caution: <AlertTriangle size={16} color="var(--warning)" />,
  neutral: <Info size={16} color="var(--text-muted)" />,
};

const recoIcon = {
  train: <Zap size={20} color="var(--accent)" />,
  recover: <Moon size={20} color="var(--violet)" />,
  move: <Footprints size={20} color="var(--success)" />,
  eat: <Droplets size={20} color="var(--cyan)" />,
};

export default function TodayView({
  profile,
  todayMetric,
  recent,
  meals,
  habits,
  habitLogs,
  onOpenHabits,
  onOpenGoals,
  workouts,
  onLogWater,
  onQuickLog,
  onOpenWorkouts,
}: Props) {
  const { t } = useLocale();
  const loc = (key: TranslationKey | undefined, vars: Record<string, string | number> | undefined, fallback: string) =>
    key ? t(key, vars) : fallback;
  const [loggingWater, setLoggingWater] = useState(false);
  // Live Health Connect today total while this tab is open (Android shell): steps tick up as you
  // walk without waiting for the next sync. Null on the web/iOS or without permission.
  const liveTotals = useLiveTodayTotals();
  const liveSteps = liveTotals?.steps ?? null;
  const shownSteps = liveSteps ?? todayMetric?.steps ?? 0;
  const stepsPct = Math.round((shownSteps / (profile?.step_target ?? 10000)) * 100);
  const readiness = computeReadiness(todayMetric, recent);
  const scores = buildScoreCards(todayMetric, recent, workouts, readiness, profile);
  const insights = buildInsights(todayMetric, recent, workouts, profile);
  const reco = buildRecommendation(todayMetric, workouts, profile, readiness);
  const week = computeWeekProgress(workouts, profile);
  const streak = computeStreak(workouts);
  const load = computeTrainingLoad(workouts);
  const todayWorkouts = workouts.filter((w) => w.workout_date === todayISO());
  const firstName = profile?.display_name.split(" ")[0] ?? "there";
  /*
   * Phase 21: the server owns the day's totals. `todayNutrition` used to sum the meals the app had
   * already loaded, which meant the same figure was computed in two places and could disagree with
   * the analytics API - and it had no fiber, because nothing local tracked it. The server sums the
   * same `meals` rows and adds fiber, so the local sum is no longer used for these figures.
   *
   * The prop `meals` is still passed in and still drives the rest of the view; only the duplicated
   * arithmetic moved.
   */
  const analytics = useAnalyticsRequest(() => getDashboardAnalytics(), "dashboard");
  const serverNutrition = analytics.data?.nutrition ?? null;
  // Until the server answers, fall back to the local sum rather than flashing zeros. It is a genuine
  // value the user just logged, and it is replaced by the authoritative one as soon as it arrives.
  const nutrition = serverNutrition
    ? {
        calories: serverNutrition.calories,
        protein: serverNutrition.protein_g,
        carbs: serverNutrition.carbs_g,
        fat: serverNutrition.fat_g,
        fiber: serverNutrition.fiber_g,
      }
    : { ...todayNutrition(meals), fiber: null as number | null };
  const habitsDone = habitsCompletedToday(habits, habitLogs);

  async function handleWater() {
    setLoggingWater(true);
    await onLogWater(8);
    setLoggingWater(false);
  }

  const readinessColor = readiness >= 75 ? "var(--success)" : readiness >= 55 ? "var(--accent)" : "var(--warning)";

  return (
    <div className="flex-col" style={{ animation: "fadeInUp 0.4s ease both" }}>
      <div>
        <h1 className="section-title" style={{ fontSize: 28 }}>
          {t("today.greeting", { name: firstName })}
        </h1>
        <p className="section-sub">{formatLongDate(todayISO())} · {t("today.subtitleSuffix")}</p>
      </div>

      {/* Hero readiness */}
      <div className="card" style={{ padding: 28, background: "linear-gradient(135deg, color-mix(in srgb, var(--accent-solid) 10%, transparent), var(--surface-2))" }}>
        <div className="ring-wrap" style={{ flexWrap: "wrap" }}>
          <ProgressRing
            value={readiness}
            max={100}
            size={150}
            stroke={13}
            color={readinessColor}
            sublabel={t("today.readiness")}
          />
          <div style={{ flex: 1, minWidth: 260 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <Sparkles size={18} color="var(--accent)" />
              <span style={{ fontSize: 13, fontWeight: 700, color: "var(--accent)", textTransform: "uppercase", letterSpacing: 1 }}>
                {t("today.dailyBriefing")}
              </span>
            </div>
            <p style={{ fontSize: 15, lineHeight: 1.6, color: "var(--text-secondary)", margin: "0 0 16px" }}>
              {loc(scores[0].explanationKey, scores[0].explanationVars, scores[0].explanation)}
            </p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button className="btn" onClick={onQuickLog}>
                <Plus size={16} /> {t("today.logSession")}
              </button>
              <button
                className="btn btn-secondary"
                onClick={handleWater}
                disabled={loggingWater}
              >
                <Droplets size={16} /> {loggingWater ? t("today.logging") : t("today.logWater")}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Recommendation */}
      <div className="reco">
        <div className="reco-icon">{recoIcon[reco.kind]}</div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: "var(--text-primary)", marginBottom: 4 }}>{loc(reco.headlineKey, reco.headlineVars, reco.headline)}</div>
          <p className="reco-text" style={{ margin: 0 }}>{loc(reco.bodyKey, reco.bodyVars, reco.body)}</p>
        </div>
        <button
          className="btn btn-secondary btn-sm"
          style={{ alignSelf: "center" }}
          onClick={reco.kind === "train" ? onOpenWorkouts : onQuickLog}
        >
          {loc(reco.actionKey, undefined, reco.action)} <ChevronRight size={14} />
        </button>
      </div>

      {/* Today's vital stats */}
      <div>
        <h2 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-secondary)", margin: "0 0 12px" }}>{t("today.numbers")}</h2>
        <div className="grid-4">
          <StatTile
            icon={<Footprints size={18} />}
            label={t("today.steps")}
            value={shownSteps.toLocaleString()}
            color="var(--success)"
            barValue={shownSteps}
            barMax={profile?.step_target ?? 10000}
            meta={
              liveSteps !== null
                ? `${t("today.stepsMeta", { pct: stepsPct })} · ${t("today.stepsLive")}`
                : t("today.stepsMeta", { pct: stepsPct })
            }
          />
          <StatTile
            icon={<Moon size={18} />}
            label={t("today.sleep")}
            value={todayMetric?.sleep_hours ?? 0}
            unit={t("today.hoursUnit")}
            color="var(--violet)"
            barValue={todayMetric?.sleep_hours ?? 0}
            barMax={profile?.sleep_target_hours ?? 8}
            meta={t("today.sleepMeta", { target: profile?.sleep_target_hours ?? 8 })}
          />
          <StatTile
            icon={<Flame size={18} />}
            label={t("today.caloriesBurned")}
            value={(todayMetric?.calories_burned ?? 0).toLocaleString()}
            color="var(--warning)"
            meta={t("today.activeMinutes", { count: todayMetric?.active_minutes ?? 0 })}
          />
          <StatTile
            icon={<Droplets size={18} />}
            label={t("today.water")}
            value={todayMetric?.water_oz ?? 0}
            unit={`/ ${profile?.water_target_oz ?? 100} oz`}
            color="var(--cyan)"
            barValue={todayMetric?.water_oz ?? 0}
            barMax={profile?.water_target_oz ?? 100}
          />
        </div>
      </div>

      {/* Health scores */}
      <div>
        <h2 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-secondary)", margin: "0 0 12px" }}>{t("today.healthScores")}</h2>
        <div className="grid-3">
          {scores.slice(1).map((s) => (
            <div className="card" key={s.label}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 10 }}>
                <span className="stat-label">{loc(s.labelKey, undefined, s.label)}</span>
                <span style={{ fontSize: 24, fontWeight: 800, color: "var(--text-primary)" }}>
                  {s.value}
                  <span style={{ fontSize: 12, color: "var(--text-faint)", fontWeight: 600 }}>/{s.max}</span>
                </span>
              </div>
              <div className="stat-bar" style={{ marginBottom: 10 }}>
                <div
                  className="stat-bar-fill"
                  style={{
                    width: `${(s.value / s.max) * 100}%`,
                    background: s.value >= 70 ? "var(--success)" : s.value >= 45 ? "var(--accent)" : "var(--warning)",
                  }}
                />
              </div>
              <p style={{ fontSize: 12, color: "var(--text-muted)", margin: 0, lineHeight: 1.5 }}>{loc(s.explanationKey, s.explanationVars, s.explanation)}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Week + streak */}
      <div className="grid-2">
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
            <Award size={18} color="var(--amber)" />
            <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("today.weeklyGoal")}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
            <ProgressRing
              value={week.count}
              max={week.target}
              size={110}
              stroke={10}
              color="var(--accent)"
              label={`${week.count}/${week.target}`}
              sublabel={t("today.sessionsSub")}
            />
            <div style={{ flex: 1 }}>
              <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "0 0 10px", lineHeight: 1.5 }}>
                {week.count >= week.target
                  ? t("today.weekComplete")
                  : t(week.target - week.count === 1 ? "today.moreSessionsOne" : "today.moreSessions", { count: week.target - week.count })}
              </p>
              <div className="stat-bar" style={{ marginBottom: 6 }}>
                <div
                  className="stat-bar-fill"
                  style={{ width: `${Math.min(100, (week.minutes / week.minuteTarget) * 100)}%`, background: "var(--success)" }}
                />
              </div>
              <span className="stat-meta">
                {t("today.trainingMinutes", { minutes: week.minutes, target: week.minuteTarget })}
              </span>
            </div>
          </div>
        </div>

        <div className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
            <Flame size={18} color="var(--warning)" />
            <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("today.momentum")}</span>
          </div>
          <div className="grid-2" style={{ gap: 12 }}>
            <div>
              <div style={{ fontSize: 32, fontWeight: 800, color: "var(--text-primary)", letterSpacing: -1 }}>{streak}</div>
              <span className="stat-meta">{t("today.dayActiveStreak")}</span>
            </div>
            <div>
              <div style={{ fontSize: 32, fontWeight: 800, color: "var(--text-primary)", letterSpacing: -1 }}>{load.load}</div>
              <span className="stat-meta">{t("today.loadPoints", {
                points: load.load,
                label: t(({ Light: "today.loadLight", Moderate: "today.loadModerate", High: "today.loadHigh", "Very high": "today.loadVeryHigh" })[load.label] as TranslationKey),
              })}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Today's sessions */}
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-secondary)", margin: 0 }}>{t("today.sessionsTitle")}</h2>
          <button className="btn btn-secondary btn-sm" onClick={onOpenWorkouts}>
            {t("today.viewAll")} <ChevronRight size={14} />
          </button>
        </div>
        {todayWorkouts.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<Timer size={28} color="var(--text-faint)" />}
              title={t("today.nothingTitle")}
              message={t("today.nothingMsg")}
              action={
                <button className="btn btn-sm" onClick={onQuickLog}>
                  <Plus size={14} /> {t("today.logWorkout")}
                </button>
              }
            />
          </div>
        ) : (
          <div className="flex-col" style={{ gap: 10 }}>
            {todayWorkouts.map((w) => (
              <div className="workout-item" key={w.id}>
                <div className="workout-icon" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent)" }}>
                  {w.completed ? <Check size={20} /> : <Timer size={20} />}
                </div>
                <div className="workout-info">
                  <div className="workout-title">{w.title}</div>
                  <div className="workout-meta">
                    <span>{w.workout_type}</span>
                    <span>{t("common.minutesShort", { count: w.duration_minutes })}</span>
                    <span>{t("today.calUnit", { count: w.calories_burned })}</span>
                    {w.distance_miles ? <span>{round(w.distance_miles, 2)} mi</span> : null}
                  </div>
                </div>
                <span className={`badge ${w.completed ? "badge-done" : "badge-pending"}`}>
                  {w.completed ? t("common.completed") : t("today.planned")}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Nutrition + habits snapshot */}
      <div className="grid-2">
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Utensils size={18} color="var(--warning)" />
              <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("today.nutritionToday")}</span>
            </div>
            <span className="stat-meta">{nutrition.calories} / {profile?.calorie_target ?? 2400} kcal</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <NutritionBar label={t("today.protein")} value={nutrition.protein} target={profile?.protein_target_g ?? 150} color="var(--accent)" />
            <NutritionBar label={t("today.carbs")} value={nutrition.carbs} target={Math.round((profile?.calorie_target ?? 2400) * 0.45 / 4)} color="var(--success)" />
            <NutritionBar label={t("today.fat")} value={nutrition.fat} target={Math.round((profile?.calorie_target ?? 2400) * 0.28 / 9)} color="var(--violet)" />
            {/*
              Fiber is new in Phase 21. It is only rendered once the server has answered, because
              before that there is genuinely no fiber figure in the app: the local meal sum did not
              carry one. Showing 0 g while loading would claim the user ate no fiber today.
            */}
            {serverNutrition && (
              <NutritionBar label={t("today.fiber")} value={serverNutrition.fiber_g} target={30} color="var(--text-body)" />
            )}
          </div>
        </div>

        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Award size={18} color="var(--success)" />
              <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("today.habitsToday")}</span>
            </div>
            <button className="btn btn-secondary btn-sm" onClick={onOpenHabits}>
              {t("today.openHabits")} <ChevronRight size={12} />
            </button>
          </div>
          {habits.length === 0 ? (
            <p style={{ fontSize: 13, color: "var(--text-muted)", margin: 0, lineHeight: 1.55 }}>
              {t("today.noHabitsToday")}
            </p>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 10 }}>
                <span style={{ fontSize: 30, fontWeight: 800, color: "var(--text-primary)", letterSpacing: -1 }}>{habitsDone}</span>
                <span className="stat-meta">{t("today.ofCompleted", { total: habits.length })}</span>
              </div>
              <div className="stat-bar" style={{ marginBottom: 12 }}>
                <div className="stat-bar-fill" style={{ width: `${(habitsDone / habits.length) * 100}%`, background: "var(--success)" }} />
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {habits.map((h) => {
                  const done = habitLogs.some((l) => l.habit_id === h.id && l.log_date === todayISO() && l.completed);
                  return (
                    <span key={h.id} className={`chip ${done ? "chip-on" : ""}`} style={{ cursor: "default" }}>
                      {done ? "✓ " : ""}{h.name}
                    </span>
                  );
                })}
              </div>
            </>
          )}
          <button className="btn btn-secondary btn-sm" style={{ marginTop: 14 }} onClick={onOpenGoals}>
            {t("today.viewGoals")} <ChevronRight size={12} />
          </button>
        </div>
      </div>

      {/* Insights */}
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <Lightbulb size={18} color="var(--amber)" />
          <h2 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-secondary)", margin: 0 }}>{t("today.insightsTitle")}</h2>
        </div>
        {insights.length === 0 ? (
          <div className="card">
            <p style={{ fontSize: 14, color: "var(--text-muted)", margin: 0 }}>
              {t("today.insightsEmpty")}
            </p>
          </div>
        ) : (
          <div className="grid-2">
            {insights.map((ins) => (
              <div className="card" key={ins.title}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  {toneIcon[ins.tone]}
                  <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)" }}>{loc(ins.titleKey, ins.titleVars, ins.title)}</span>
                </div>
                <p style={{ fontSize: 13, color: "var(--text-muted)", margin: 0, lineHeight: 1.55 }}>{loc(ins.detailKey, ins.detailVars, ins.detail)}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/*
        Phase 21: the day's figures as the server computed them.

        This block exists to be honest about provenance. Everything above it is derived from the
        rows the browser happens to hold; these numbers come from the analytics API, which resolves
        the day in the caller's timezone. Two consequences are visible on purpose:

          * workout calories are shown as their own figure, never added to the activity estimate.
            One is a per-session number the user typed, the other a whole-day device estimate, and
            summing them would invent a third quantity that nobody measured.
          * a null workout calorie total reads "Not recorded" rather than 0, because
            `workout_sessions` has no calorie column and a zero would assert one.
      */}
      <AnalyticsPanel
        title={t("today.analyticsTitle")}
        icon={<TrendingUp size={18} color="var(--accent)" />}
      >
        {analytics.loading && !analytics.data ? (
          <AnalyticsLoading label={t("today.loadingAnalytics")} />
        ) : analytics.error && !analytics.data ? (
          <AnalyticsError message={analytics.error} onRetry={analytics.reload} />
        ) : analytics.data ? (
          <>
            <TimezoneNotice
              timezone={analytics.data.timezone}
              resolved={analytics.data.timezone_resolved}
            />
            <div className="grid-3" style={{ marginTop: 10 }}>
              <div>
                <div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)" }}>
                  <Measure value={analytics.data.activity.steps} format={(v) => v.toLocaleString()} />
                </div>
                <span className="stat-meta">{t("today.stepsLower")}</span>
              </div>
              <div>
                <div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)" }}>
                  <Measure value={analytics.data.activity.calories_burned} format={(v) => v.toLocaleString()} />
                </div>
                <span className="stat-meta">{t("today.activityCalories")}</span>
              </div>
              <div>
                <div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)" }}>
                  <Measure
                    value={analytics.data.workout.calories}
                    format={(v) => v.toLocaleString()}
                    absent={t("today.notRecorded")}
                  />
                </div>
                <span className="stat-meta">{t("today.sessionCalories")}</span>
              </div>
            </div>
            <p style={{ fontSize: 12, color: "var(--text-faint)", margin: "12px 0 0", lineHeight: 1.5 }}>
              {t(analytics.data.workout.sessions === 1 ? "today.sessionsTodayOne" : "today.sessionsToday", { count: analytics.data.workout.sessions })}
              {analytics.data.workout.logged_sessions > 0 && (
                <> · {t("today.loggedDetail", { count: analytics.data.workout.logged_sessions })}</>
              )}
              {analytics.data.workout.quick_logged > 0 && (
                <> · {t("today.quickLogged", { count: analytics.data.workout.quick_logged })}</>
              )}
              . {t("today.analyticsNote")}
            </p>
          </>
        ) : null}
      </AnalyticsPanel>

      {/* Heart metrics */}
      <div className="card">
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <HeartPulse size={18} color="var(--danger)" />
          <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("today.heartTitle")}</span>
        </div>
        <div className="grid-3">
          <div>
            <div style={{ fontSize: 24, fontWeight: 800, color: "var(--text-primary)" }}>
              {todayMetric?.resting_heart_rate ?? 0} <span className="stat-unit">bpm</span>
            </div>
            <span className="stat-meta">{t("today.restingHr")}</span>
          </div>
          <div>
            <div style={{ fontSize: 24, fontWeight: 800, color: "var(--text-primary)" }}>
              {todayMetric?.hrv ?? 0} <span className="stat-unit">ms</span>
            </div>
            <span className="stat-meta">{t("today.hrv")}</span>
          </div>
          <div>
            <div style={{ fontSize: 24, fontWeight: 800, color: "var(--text-primary)" }}>
              {todayMetric?.stress_level ?? 0} <span className="stat-unit">/ 10</span>
            </div>
            <span className="stat-meta">{t("today.stress")}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function NutritionBar({ label, value, target, color }: { label: string; value: number; target: number; color: string }) {
  const pct = target > 0 ? Math.min(100, Math.round((value / target) * 100)) : 0;
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}>
        <span style={{ fontSize: 13, color: "var(--text-secondary)", fontWeight: 600 }}>{label}</span>
        <span className="stat-meta">{Math.round(value)} / {target} g</span>
      </div>
      <div className="stat-bar">
        <div className="stat-bar-fill" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  );
}


