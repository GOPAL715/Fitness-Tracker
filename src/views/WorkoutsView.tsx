import { useMemo, useState } from "react";
import {
  Dumbbell, Plus, Check, Trash2, Timer, Flame, Calendar, Library,
  ClipboardList, Play, TrendingUp, LayoutTemplate,
} from "lucide-react";
import { apiData, WORKOUT_TYPES, INTENSITY_LEVELS, DAY_LABELS, type Workout, type PlanSession, type PersonalRecord } from "../lib/api/dataAdapter";
import type { Exercise, WorkoutTemplate, TemplateExercise } from "../lib/types";
import type { SessionWithDetail } from "../lib/workoutMetrics";
import { computeSessionMetrics, templateSummary } from "../lib/workoutMetrics";
import { Modal, EmptyState, SectionHeader, UndoBanner } from "../components/ui";
import { useUndoDelete } from "../lib/useUndoDelete";
import { completeWorkoutSession } from "../lib/api/workoutApi";
import { formatDate, todayISO, dayIndex, round } from "../lib/utils";
import { ExerciseLibraryView } from "./ExerciseLibraryView";
import SessionLogger from "./SessionLogger";
import { OutdoorPanel } from "../components/OutdoorPanel";
import GuidedPrograms from "./GuidedPrograms";
import TemplatesView from "./TemplatesView";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

type TemplateWithItems = WorkoutTemplate & { items: (TemplateExercise & { exercise: Exercise | null })[] };

type Props = {
  workouts: Workout[];
  plan: PlanSession[];
  sessions: SessionWithDetail[];
  templates: TemplateWithItems[];
  exercises: Exercise[];
  records?: PersonalRecord[];
  onRefresh: () => void;
};

type SubTab = "plan" | "sessions" | "templates" | "library" | "history";

export default function WorkoutsView({ workouts, plan, sessions, templates, exercises, records, onRefresh }: Props) {
  const { t } = useLocale();
  const typeLabel = (value: string) =>
    t(({ Strength: "workouts.typeStrength", Cardio: "workouts.typeCardio", HIIT: "workouts.typeHIIT", Yoga: "workouts.typeYoga", Mobility: "workouts.typeMobility", Cycling: "workouts.typeCycling", Running: "workouts.typeRunning", Swimming: "workouts.typeSwimming", Walking: "workouts.typeWalking" })[value] as TranslationKey | undefined ?? (value as TranslationKey), {});
  const intensityLabel = (value: string) =>
    t(({ Easy: "workouts.intensityEasy", Moderate: "workouts.intensityModerate", Hard: "workouts.intensityHard", Max: "workouts.intensityMax" })[value] as TranslationKey | undefined ?? (value as TranslationKey), {});
  const [subTab, setSubTab] = useState<SubTab>("plan");
  const [loggerOpen, setLoggerOpen] = useState(false);
  const [loggerPreset, setLoggerPreset] = useState<{ title: string; type: string } | null>(null);
  const [quickLogOpen, setQuickLogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [quickForm, setQuickForm] = useState({
    title: "",
    workout_type: "Strength" as string,
    duration_minutes: 45,
    calories_burned: 350,
    intensity: "Moderate" as string,
    perceived_effort: 6,
    distance_miles: "",
    notes: "",
  });

  const todayDow = dayIndex(todayISO());

  // Weekly-plan creation. The plan subtab previously only listed rows another system was
  // assumed to seed, so with no seed and no create control it was permanently empty.
  const [planFormOpen, setPlanFormOpen] = useState(false);
  const [planForm, setPlanForm] = useState({
    title: "",
    day_index: todayDow,
    workout_type: "Strength" as string,
    intensity: "Moderate" as string,
    duration_minutes: 45,
  });

  const stats = useMemo(() => {
    const completedSessions = sessions.filter((s) => s.completed);
    let volume = 0;
    let sets = 0;
    for (const s of completedSessions) {
      const m = computeSessionMetrics(s);
      volume += m.totalVolume;
      sets += m.totalSets;
    }
    const minutes = completedSessions.reduce((sum, s) => sum + (s.duration_minutes ?? 0), 0);
    return { sessions: completedSessions.length, volume: Math.round(volume), sets, minutes };
  }, [sessions]);

  const [loggerExercise, setLoggerExercise] = useState<Exercise | null>(null);

  function openStructuredLogger(preset?: { title: string; type: string }) {
    setLoggerExercise(null);
    setLoggerPreset(preset ?? null);
    setLoggerOpen(true);
  }

  /**
   * Runs a single-row mutation, reporting a failure instead of silently refreshing.
   *
   * <p>The adapter reports problems through error rather than throwing, so it has to be read
   * explicitly; the previous fire-and-forget calls refreshed unconditionally and a failed delete
   * looked like a no-op. The row is marked busy while in flight so a row cannot stay disabled.
   */
  async function runRowMutation(id: string, failure: string, action: () => PromiseLike<{ error: unknown }>) {
    setBusyId(id);
    setError(null);
    try {
      const { error: mutationError } = await action();
      if (mutationError) {
        setError(failure);
        return false;
      }
      onRefresh();
      return true;
    } catch {
      setError(failure);
      return false;
    } finally {
      setBusyId(null);
    }
  }

  function togglePlan(session: PlanSession) {
    return runRowMutation(session.id, t("workouts.planUpdateError"), () =>
      apiData.from("plan_sessions").update({ completed: !session.completed }).eq("id", session.id)
    );
  }

  function startPlanSession(session: PlanSession) {
    openStructuredLogger({ title: session.title, type: session.workout_type });
  }

  /** Weekly-plan workout type for a library exercise: conditioning pieces read as HIIT, the rest by group. */
  function planWorkoutType(exercise: Exercise): string {
    const name = exercise.name.toLowerCase();
    if (name.includes("run")) return "Running";
    if (name.includes("burpee") || name.includes("mountain climber")) return "HIIT";
    if (exercise.muscle_group === "Cardio") return "Cardio";
    if (exercise.muscle_group === "Mobility") return "Mobility";
    return "Strength";
  }

  /** Opens the weekly-plan form pre-filled from a library exercise (today, its name and type). */
  function openPlanForExercise(exercise: Exercise) {
    setPlanForm({
      title: exercise.name,
      day_index: todayDow,
      workout_type: planWorkoutType(exercise),
      intensity: "Moderate",
      duration_minutes: 45,
    });
    setPlanFormOpen(true);
  }

  async function savePlanSession() {
    if (!planForm.title.trim()) {
      setError(t("workouts.planNameRequired"));
      return;
    }
    setSaving(true);
    setError(null);
    const { error: insertError } = await apiData.from("plan_sessions").insert({
      title: planForm.title.trim(),
      day_index: planForm.day_index,
      workout_type: planForm.workout_type,
      intensity: planForm.intensity,
      duration_minutes: Number(planForm.duration_minutes) || 0,
      completed: false,
    });
    setSaving(false);
    if (insertError) {
      setError(t("workouts.planSaveError"));
      return;
    }
    setPlanForm({
      title: "",
      day_index: todayDow,
      workout_type: "Strength",
      intensity: "Moderate",
      duration_minutes: 45,
    });
    setPlanFormOpen(false);
    onRefresh();
  }

  function deletePlanSession(session: PlanSession) {
    return runRowMutation(session.id, t("workouts.planDeleteError"), () =>
      apiData.from("plan_sessions").delete().eq("id", session.id));
  }

  async function saveQuickWorkout() {
    if (!quickForm.title.trim()) {
      setError(t("workouts.sessionNameRequired"));
      return;
    }
    setSaving(true);
    setError(null);
    const { error: insertError } = await apiData.from("workouts").insert({
      title: quickForm.title.trim(),
      workout_type: quickForm.workout_type,
      duration_minutes: Number(quickForm.duration_minutes) || 0,
      calories_burned: Number(quickForm.calories_burned) || 0,
      intensity: quickForm.intensity,
      perceived_effort: Number(quickForm.perceived_effort) || 6,
      distance_miles: quickForm.distance_miles ? Number(quickForm.distance_miles) : null,
      notes: quickForm.notes.trim() || null,
      workout_date: todayISO(),
      completed: true,
    });
    setSaving(false);
    if (insertError) {
      setError(t("workouts.sessionSaveError"));
      return;
    }
    setQuickForm({ ...quickForm, title: "", distance_miles: "", notes: "" });
    setQuickLogOpen(false);
    onRefresh();
  }

  function toggleWorkout(w: Workout) {
    return runRowMutation(w.id, t("workouts.workoutUpdateError"), () =>
      apiData.from("workouts").update({ completed: !w.completed }).eq("id", w.id)
    );
  }

  const { undo: undoOffer, offer: offerUndo, dismiss: dismissUndo, runUndo } = useUndoDelete();

  async function deleteWorkout(id: string) {
    const snapshot = workouts.find((w) => w.id === id);
    const removed = await runRowMutation(id, t("workouts.workoutDeleteError"), () =>
      apiData.from("workouts").delete().eq("id", id)
    );
    if (removed && snapshot) {
      offerUndo(t("workouts.deletedItem", { title: snapshot.title }), async () => {
        const { error: restoreError } = await apiData.from("workouts").insert({
          title: snapshot.title,
          workout_type: snapshot.workout_type,
          duration_minutes: snapshot.duration_minutes,
          calories_burned: snapshot.calories_burned,
          intensity: snapshot.intensity,
          perceived_effort: snapshot.perceived_effort,
          distance_miles: snapshot.distance_miles,
          notes: snapshot.notes,
          workout_date: snapshot.workout_date,
          completed: snapshot.completed,
        });
        if (restoreError) {
          setError(t("workouts.workoutRestoreError"));
          return;
        }
        onRefresh();
      });
    }
  }

  async function deleteSession(id: string) {
    const snapshot = sessions.find((s) => s.id === id);
    const removed = await runRowMutation(id, t("workouts.sessionDeleteError"), () =>
      apiData.from("workout_sessions").delete().eq("id", id)
    );
    if (removed && snapshot) {
      offerUndo(t("workouts.deletedItem", { title: snapshot.title }), async () => {
        try {
          await completeWorkoutSession({
            session: {
              title: snapshot.title,
              workout_type: snapshot.workout_type,
              session_date: (snapshot.started_at ?? "").slice(0, 10) || todayISO(),
              duration_minutes: snapshot.duration_minutes ?? 0,
              perceived_effort: snapshot.perceived_effort ?? 6,
              notes: snapshot.notes ?? null,
              completed: snapshot.completed,
            },
            exercises: (snapshot.exercises ?? []).map((e, idx) => ({
              exercise_id: e.exercise_id,
              order_index: idx,
              notes: e.notes ?? null,
              sets: e.sets.map((st) => ({
                set_number: st.set_number,
                reps: st.reps,
                weight: st.weight,
                rpe: st.rpe,
                completed: st.completed,
              })),
            })),
          });
          onRefresh();
        } catch {
          setError(t("workouts.sessionRestoreError"));
        }
      });
    }
  }

  return (
    <div className="flex-col" style={{ animation: "fadeInUp 0.4s ease both" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <SectionHeader title={t("workouts.title")} subtitle={t("workouts.subtitle")} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn" onClick={() => openStructuredLogger()}>
            <Plus size={16} /> {t("workouts.logWorkout")}
          </button>
          <button className="btn btn-secondary" onClick={() => { setError(null); setQuickLogOpen(true); }}>
            {t("workouts.quickLog")}
          </button>
        </div>
      </div>

      {/* Row mutations report here, so a failed toggle or delete is never silent. */}
      {error && !quickLogOpen && (
        <div className="form-error" role="alert" style={{ marginBottom: 12 }}>
          <span>{error}</span>
        </div>
      )}
      {undoOffer && !quickLogOpen && (
        <div style={{ marginBottom: 12 }}>
          <UndoBanner message={undoOffer.message} onUndo={() => void runUndo()} onDismiss={dismissUndo} />
        </div>
      )}

      <div className="grid-4">
        <div className="card">
          <div className="stat-tile-top" style={{ marginBottom: 8 }}>
            <span className="stat-label">{t("workouts.statSessions")}</span>
            <div className="stat-icon" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent)" }}><Dumbbell size={18} /></div>
          </div>
          <div className="stat-value">{stats.sessions}</div>
          <span className="stat-meta">{t("workouts.statSessionsMeta")}</span>
        </div>
        <div className="card">
          <div className="stat-tile-top" style={{ marginBottom: 8 }}>
            <span className="stat-label">{t("workouts.statVolume")}</span>
            <div className="stat-icon" style={{ background: "rgba(74,222,128,0.14)", color: "var(--success)" }}><TrendingUp size={18} /></div>
          </div>
          <div className="stat-value">{stats.volume.toLocaleString()}</div>
          <span className="stat-meta">{t("workouts.statVolumeMeta")}</span>
        </div>
        <div className="card">
          <div className="stat-tile-top" style={{ marginBottom: 8 }}>
            <span className="stat-label">{t("workouts.statSets")}</span>
            <div className="stat-icon" style={{ background: "rgba(251,191,36,0.14)", color: "var(--amber)" }}><ClipboardList size={18} /></div>
          </div>
          <div className="stat-value">{stats.sets}</div>
          <span className="stat-meta">{t("workouts.statSetsMeta")}</span>
        </div>
        <div className="card">
          <div className="stat-tile-top" style={{ marginBottom: 8 }}>
            <span className="stat-label">{t("workouts.statMinutes")}</span>
            <div className="stat-icon" style={{ background: "color-mix(in srgb, var(--warning) 14%, transparent)", color: "var(--warning)" }}><Timer size={18} /></div>
          </div>
          <div className="stat-value">{stats.minutes}</div>
          <span className="stat-meta">{t("workouts.statMinutesMeta")}</span>
        </div>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {([
          { id: "plan", label: t("workouts.subPlan"), icon: Calendar },
          { id: "sessions", label: t("workouts.subSessions"), icon: Dumbbell },
          { id: "templates", label: t("workouts.subTemplates"), icon: LayoutTemplate },
          { id: "library", label: t("workouts.subLibrary"), icon: Library },
          { id: "history", label: t("workouts.subHistory"), icon: ClipboardList },
        ] as const).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setSubTab(tab.id)}
            className={`nav-btn ${subTab === tab.id ? "nav-btn-active" : ""}`}
          >
            <tab.icon size={16} />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {subTab === "plan" && (
        <div className="flex-col" style={{ gap: 10 }}>
          <GuidedPrograms onEnrolled={onRefresh} />
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button className="btn btn-sm" onClick={() => setPlanFormOpen(true)}>
              <Plus size={14} /> {t("workouts.addToPlan")}
            </button>
          </div>
          {plan.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={<Calendar size={28} color="var(--text-faint)" />}
                title={t("workouts.planEmptyTitle")}
                message={t("workouts.planEmptyMsg")}
                action={
                  <button className="btn btn-sm" onClick={() => setPlanFormOpen(true)}>
                    <Plus size={14} /> {t("workouts.planSession")}
                  </button>
                }
              />
            </div>
          ) : (
            plan.map((s) => {
              const isToday = s.day_index === todayDow;
              return (
                <div
                  className="workout-item"
                  key={s.id}
                  style={isToday ? { borderColor: "var(--accent)", background: "color-mix(in srgb, var(--accent) 6%, transparent)" } : undefined}
                >
                  <div
                    className="workout-icon"
                    style={{
                      background: isToday ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "color-mix(in srgb, var(--text-muted) 10%, transparent)",
                      color: isToday ? "var(--accent)" : "var(--text-muted)",
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 800 }}>{t(`habits.dayMon${s.day_index}` as TranslationKey)}</span>
                  </div>
                  <div className="workout-info">
                    <div className="workout-title">
                      {s.title} {isToday && <span style={{ color: "var(--accent)", fontSize: 12 }}>{t("workouts.todaySuffix")}</span>}
                    </div>
                    <div className="workout-meta">
                      <span>{typeLabel(s.workout_type)}</span>
                      <span>{t("common.minutesShort", { count: s.duration_minutes })}</span>
                      <span className={`badge badge-${s.intensity.toLowerCase()}`}>{intensityLabel(s.intensity)}</span>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    {s.completed && (
                      <button className="btn btn-secondary btn-sm" onClick={() => togglePlan(s)} disabled={busyId === s.id}>
                        <Check size={14} /> {t("workouts.doneBtn")}
                      </button>
                    )}
                    <button className="btn btn-sm" onClick={() => startPlanSession(s)}>
                      <Play size={14} /> {t("workouts.startBtn")}
                    </button>
                    <button className="btn btn-secondary btn-sm" onClick={() => void deletePlanSession(s)} disabled={busyId === s.id} aria-label={t("workouts.deletePlanAria", { title: s.title })}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {subTab === "sessions" && (
        <div className="flex-col" style={{ gap: 10 }}>
          <OutdoorPanel />
          {sessions.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={<Dumbbell size={28} color="var(--text-faint)" />}
                title={t("workouts.sessionsEmptyTitle")}
                message={t("workouts.sessionsEmptyMsg")}
                action={
                  <button className="btn btn-sm" onClick={() => openStructuredLogger()}>
                    <Plus size={14} /> {t("workouts.logSessionBtn")}
                  </button>
                }
              />
            </div>
          ) : (
            sessions.map((s) => {
              const m = computeSessionMetrics(s);
              return (
                <div className="card" key={s.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, flexWrap: "wrap" }}>
                    <div>
                      <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>{s.title}</div>
                      <div className="workout-meta" style={{ marginTop: 4 }}>
                        <span>{formatDate(s.started_at.slice(0, 10))}</span>
                        <span>{typeLabel(s.workout_type)}</span>
                        <span>{t("common.minutesShort", { count: s.duration_minutes })}</span>
                        <span>RPE {s.perceived_effort}/10</span>
                      </div>
                    </div>
                    <button className="btn btn-secondary btn-sm" onClick={() => deleteSession(s.id)} disabled={busyId === s.id} aria-label={t("workouts.deleteSessionAria")}>
                      <Trash2 size={14} color="var(--danger)" />
                    </button>
                  </div>

                  <div className="set-totals" style={{ marginTop: 14, gridTemplateColumns: "repeat(4, 1fr)" }}>
                    <div><span className="stat-meta">{t("workouts.setsLabel")}</span><strong>{m.totalSets}</strong></div>
                    <div><span className="stat-meta">{t("workouts.repsLabel")}</span><strong>{m.totalReps}</strong></div>
                    <div><span className="stat-meta">{t("workouts.volumeLabel")}</span><strong>{m.totalVolume.toLocaleString()} lb</strong></div>
                    <div>
                      <span className="stat-meta">{t("workouts.topLiftLabel")}</span>
                      <strong>{m.heaviestLift ? `${m.heaviestLift.weight} × ${m.heaviestLift.reps}` : "—"}</strong>
                    </div>
                  </div>

                  <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                    {(s.exercises ?? []).map((we) => {
                      const exSets = we.sets.filter((x) => x.completed);
                      if (exSets.length === 0) return null;
                      return (
                        <div key={we.id}>
                          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                            <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)" }}>
                              {we.exercise?.name ?? t("workouts.exerciseFallback")}
                            </span>
                            <span className="stat-meta">{we.exercise?.muscle_group}</span>
                          </div>
                          <div className="workout-meta" style={{ marginTop: 4 }}>
                            {exSets.map((x) => (
                              <span key={x.id} className="set-pill">
                                {t("workouts.repsPill", { reps: x.reps ?? 0 })}{x.weight ? t("workouts.weightPill", { weight: x.weight }) : ""}
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {s.notes && (
                    <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "12px 0 0", lineHeight: 1.5 }}>{s.notes}</p>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {subTab === "templates" && (
        <TemplatesView
          templates={templates}
          exercises={exercises}
          onRefresh={onRefresh}
          onStartFromTemplate={(t) => {
            setSubTab("plan");
            openStructuredLogger({ title: t.name, type: t.workout_type });
          }}
        />
      )}

      {subTab === "library" && (
        <ExerciseLibraryView
          exercises={exercises}
          sessions={sessions}
          records={records}
          templates={templates}
          onAddToTemplate={async (templateId, exercise) => {
            const template = templates.find((t) => t.id === templateId);
            const { error } = await apiData.from("workout_template_exercises").insert({
              template_id: templateId,
              exercise_id: exercise.id,
              order_index: template?.items.length ?? 0,
              target_sets: 3,
              target_reps: "8-12",
              target_weight: null,
            });
            if (error) throw error;
            onRefresh();
          }}
          onAddToPlan={openPlanForExercise}
          onLogExercise={(exercise) => {
            setLoggerPreset({ title: exercise.name, type: planWorkoutType(exercise) });
            setLoggerExercise(exercise);
            setLoggerOpen(true);
          }}
        />
      )}

      {subTab === "history" && (
        <div className="flex-col" style={{ gap: 10 }}>
          {workouts.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={<ClipboardList size={28} color="var(--text-faint)" />}
                title={t("workouts.historyEmptyTitle")}
                message={t("workouts.historyEmptyMsg")}
                action={
                  <button className="btn btn-sm" onClick={() => setQuickLogOpen(true)}>
                    <Plus size={14} /> {t("workouts.quickLogBtn")}
                  </button>
                }
              />
            </div>
          ) : (
            workouts.map((w) => (
              <div className="workout-item" key={w.id}>
                <div
                  className="workout-icon"
                  style={{
                    background: w.completed ? "rgba(74,222,128,0.14)" : "color-mix(in srgb, var(--text-muted) 10%, transparent)",
                    color: w.completed ? "var(--success)" : "var(--text-muted)",
                  }}
                >
                  <Dumbbell size={20} />
                </div>
                <div className="workout-info">
                  <div className="workout-title">{w.title}</div>
                  <div className="workout-meta">
                    <span>{formatDate(w.workout_date)}</span>
                    <span>{typeLabel(w.workout_type)}</span>
                    <span>{t("common.minutesShort", { count: w.duration_minutes })}</span>
                    <span>{t("today.calUnit", { count: w.calories_burned })}</span>
                    {w.distance_miles ? <span>{round(w.distance_miles, 2)} mi</span> : null}
                    <span className={`badge badge-${w.intensity.toLowerCase()}`}>{intensityLabel(w.intensity)}</span>
                  </div>
                  {w.notes && (
                    <p style={{ fontSize: 12, color: "var(--text-faint)", margin: "6px 0 0", lineHeight: 1.5 }}>{w.notes}</p>
                  )}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn btn-secondary btn-sm" onClick={() => toggleWorkout(w)} disabled={busyId === w.id} aria-label={t("workouts.toggleCompletionAria")}>
                    {w.completed ? <Check size={14} /> : <Play size={14} />}
                  </button>
                  <button className="btn btn-secondary btn-sm" onClick={() => deleteWorkout(w.id)} disabled={busyId === w.id} aria-label={t("workouts.deleteWorkoutAria")}>
                    <Trash2 size={14} color="var(--danger)" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {loggerOpen && (
        <SessionLogger
          exercises={exercises}
          initialTitle={loggerPreset?.title ?? ""}
          initialType={loggerPreset?.type ?? "Strength"}
          initialExercise={loggerExercise ?? undefined}
          onClose={() => { setLoggerOpen(false); setLoggerExercise(null); }}
          onSaved={onRefresh}
          onQueued={onRefresh}
          previousSessions={sessions}
        />
      )}

      {quickLogOpen && (
        <Modal title={t("workouts.quickLogTitle")} onClose={() => setQuickLogOpen(false)}>
          <div className="flex-col" style={{ gap: 16 }}>
            {error && <div className="form-error" role="alert"><span>{error}</span></div>}

            <div className="form-group">
              <label className="form-label">{t("workouts.sessionNameLabel")}</label>
              <input className="form-input" placeholder={t("workouts.sessionNamePlaceholder")} value={quickForm.title} onChange={(e) => setQuickForm({ ...quickForm, title: e.target.value })} />
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("workouts.typeLabel")}</label>
                <select className="form-select" value={quickForm.workout_type} onChange={(e) => setQuickForm({ ...quickForm, workout_type: e.target.value })}>
                  {WORKOUT_TYPES.map((value) => <option key={value} value={value}>{typeLabel(value)}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{t("workouts.intensityLabel")}</label>
                <select className="form-select" value={quickForm.intensity} onChange={(e) => setQuickForm({ ...quickForm, intensity: e.target.value })}>
                  {INTENSITY_LEVELS.map((value) => <option key={value} value={value}>{intensityLabel(value)}</option>)}
                </select>
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("workouts.durationLabel")}</label>
                <input className="form-input" type="number" min={1} value={quickForm.duration_minutes} onChange={(e) => setQuickForm({ ...quickForm, duration_minutes: Number(e.target.value) })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t("workouts.caloriesLabel")}</label>
                <input className="form-input" type="number" min={0} value={quickForm.calories_burned} onChange={(e) => setQuickForm({ ...quickForm, calories_burned: Number(e.target.value) })} />
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("workouts.effortLabel")}</label>
                <input className="form-input" type="number" min={1} max={10} value={quickForm.perceived_effort} onChange={(e) => setQuickForm({ ...quickForm, perceived_effort: Number(e.target.value) })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t("workouts.distanceLabel")}</label>
                <input className="form-input" type="number" step="0.01" min={0} placeholder={t("workouts.distancePlaceholder")} value={quickForm.distance_miles} onChange={(e) => setQuickForm({ ...quickForm, distance_miles: e.target.value })} />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">{t("workouts.notesLabel")}</label>
              <textarea className="form-input" rows={3} placeholder={t("workouts.notesPlaceholder")} value={quickForm.notes} onChange={(e) => setQuickForm({ ...quickForm, notes: e.target.value })} />
            </div>

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn btn-secondary" onClick={() => setQuickLogOpen(false)}>{t("common.cancel")}</button>
              <button className="btn" onClick={saveQuickWorkout} disabled={saving}>{saving ? t("common.saving") : t("workouts.saveSession")}</button>
            </div>
          </div>
        </Modal>
      )}

      {planFormOpen && (
        <Modal title={t("workouts.planModalTitle")} onClose={() => setPlanFormOpen(false)}>
          <div className="flex-col" style={{ gap: 16 }}>
            {error && <div className="form-error" role="alert"><span>{error}</span></div>}

            <div className="form-group">
              <label className="form-label">{t("workouts.sessionNameLabel")}</label>
              <input
                className="form-input"
                placeholder={t("workouts.planNamePlaceholder")}
                value={planForm.title}
                onChange={(e) => setPlanForm({ ...planForm, title: e.target.value })}
              />
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("workouts.dayLabel")}</label>
                <select
                  className="form-select"
                  value={planForm.day_index}
                  onChange={(e) => setPlanForm({ ...planForm, day_index: Number(e.target.value) })}
                >
                  {DAY_LABELS.map((label, i) => (
                    <option key={label} value={i}>{t(`habits.dayMon${i}` as TranslationKey)}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{t("workouts.typeLabel")}</label>
                <select className="form-select" value={planForm.workout_type} onChange={(e) => setPlanForm({ ...planForm, workout_type: e.target.value })}>
                  {WORKOUT_TYPES.map((value) => <option key={value} value={value}>{typeLabel(value)}</option>)}
                </select>
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("workouts.intensityLabel")}</label>
                <select className="form-select" value={planForm.intensity} onChange={(e) => setPlanForm({ ...planForm, intensity: e.target.value })}>
                  {INTENSITY_LEVELS.map((value) => <option key={value} value={value}>{intensityLabel(value)}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{t("workouts.durationLabel")}</label>
                <input className="form-input" type="number" min={1} value={planForm.duration_minutes} onChange={(e) => setPlanForm({ ...planForm, duration_minutes: Number(e.target.value) })} />
              </div>
            </div>

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn btn-secondary" onClick={() => setPlanFormOpen(false)}>{t("common.cancel")}</button>
              <button className="btn" onClick={() => void savePlanSession()} disabled={saving}>{saving ? t("common.saving") : t("workouts.addToPlanBtn")}</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}



