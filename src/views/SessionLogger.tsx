import { useMemo, useState } from "react";
import { Plus, Trash2, Search, Dumbbell, Save, X } from "lucide-react";
import { WORKOUT_TYPES } from "../lib/api/dataAdapter";
import { submitWorkoutSession } from "../lib/offline/workoutSync";
import type { Exercise } from "../lib/types";
import { Modal } from "../components/ui";
import { estimateOneRepMax } from "../lib/workoutMetrics";
import { round, todayISO } from "../lib/utils";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

type SetDraft = { key: string; reps: string; weight: string; rpe: string };
type ExerciseDraft = { key: string; exercise: Exercise; sets: SetDraft[] };

type Props = {
  exercises: Exercise[];
  onClose: () => void;
  onSaved: () => void;
  /** Called when the session could not be sent and was queued for later sync. */
  onQueued?: () => void;
  initialTitle?: string;
  initialType?: string;
  /** Pre-adds this exercise to the draft (e.g. from the exercise library's "Log this exercise"). */
  initialExercise?: Exercise;
};

let keyCounter = 0;
const nextKey = () => `k${++keyCounter}`;
const blankSet = (): SetDraft => ({ key: nextKey(), reps: "8", weight: "", rpe: "" });

export default function SessionLogger({ exercises, onClose, onSaved, onQueued, initialTitle = "", initialType = "Strength", initialExercise }: Props) {
  const { t } = useLocale();
  const [title, setTitle] = useState(initialTitle || (initialExercise ? t("logger.sessionTitle", { group: initialExercise.muscle_group }) : ""));
  const [workoutType, setWorkoutType] = useState<string>(initialType);
  const [effort, setEffort] = useState("7");
  const [notes, setNotes] = useState("");
  const [drafts, setDrafts] = useState<ExerciseDraft[]>(() =>
    initialExercise ? [{ key: nextKey(), exercise: initialExercise, sets: [blankSet()] }] : []
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return exercises.slice(0, 40);
    return exercises
      .filter((e) => e.name.toLowerCase().includes(needle) || e.muscle_group.toLowerCase().includes(needle))
      .slice(0, 40);
  }, [exercises, search]);

  const totals = useMemo(() => {
    let sets = 0, reps = 0, volume = 0, bestOrm = 0;
    for (const d of drafts) {
      for (const s of d.sets) {
        const r = Number(s.reps);
        const w = Number(s.weight);
        if (r > 0 || w > 0) sets += 1;
        if (r > 0) reps += r;
        if (r > 0 && w > 0) volume += r * w;
        const orm = estimateOneRepMax(w || null, r || null);
        if (orm && orm > bestOrm) bestOrm = orm;
      }
    }
    return { sets, reps, volume: round(volume, 1), bestOrm: round(bestOrm, 1) };
  }, [drafts]);

  function addExercise(exercise: Exercise) {
    setDrafts((prev) => [...prev, { key: nextKey(), exercise, sets: [blankSet()] }]);
    setPickerOpen(false);
    setSearch("");
    if (!title.trim()) setTitle(t("logger.sessionTitle", { group: exercise.muscle_group }));
  }

  function updateSet(exKey: string, setKey: string, patch: Partial<SetDraft>) {
    setDrafts((prev) =>
      prev.map((d) => (d.key !== exKey ? d : { ...d, sets: d.sets.map((s) => (s.key === setKey ? { ...s, ...patch } : s)) }))
    );
  }

  function addSet(exKey: string) {
    setDrafts((prev) =>
      prev.map((d) =>
        d.key === exKey
          ? { ...d, sets: [...d.sets, { ...blankSet(), reps: d.sets[d.sets.length - 1]?.reps ?? "8", weight: d.sets[d.sets.length - 1]?.weight ?? "" }] }
          : d
      )
    );
  }

  function removeSet(exKey: string, setKey: string) {
    setDrafts((prev) => prev.map((d) => (d.key === exKey ? { ...d, sets: d.sets.filter((s) => s.key !== setKey) } : d)));
  }

  function removeExercise(exKey: string) {
    setDrafts((prev) => prev.filter((d) => d.key !== exKey));
  }

  async function save() {
    if (!title.trim()) {
      setError(t("logger.nameRequired"));
      return;
    }
    const usable = drafts.filter((d) => d.sets.some((s) => Number(s.reps) > 0 || Number(s.weight) > 0));
    if (usable.length === 0) {
      setError(t("logger.setRequired"));
      return;
    }
    for (const d of usable) {
      for (const s of d.sets) {
        if (Number(s.reps) < 0 || Number(s.weight) < 0 || Number(s.rpe) < 0) {
          setError(t("logger.negativeError"));
          return;
        }
      }
    }

    setSaving(true);
    setError(null);

    try {
      const result = await submitWorkoutSession({
        session: { title: title.trim(), workout_type: workoutType, session_date: todayISO(), duration_minutes: Math.max(10, totals.sets * 3), perceived_effort: Number(effort) || 6, notes: notes.trim() || null, completed: true },
        exercises: usable.map((d, i) => ({ exercise_id: d.exercise.id, order_index: i, notes: null, sets: d.sets.filter((s) => Number(s.reps) > 0 || Number(s.weight) > 0).map((s, idx) => ({ set_number: idx + 1, reps: Number(s.reps) > 0 ? Number(s.reps) : null, weight: Number(s.weight) > 0 ? Number(s.weight) : null, rpe: Number(s.rpe) > 0 ? Number(s.rpe) : null, completed: true })) }))
      });
      if (result.mode === "offline") onQueued?.();
      else onSaved();
    } catch {
      setSaving(false);
      setError(t("logger.saveError"));
      return;
    }

    setSaving(false);
    onClose();
  }
  return (
    <Modal title={t("logger.title")} onClose={onClose}>
      <div className="flex-col" style={{ gap: 16 }}>
        {error && <div className="form-error" role="alert"><span>{error}</span></div>}

        <div className="form-row">
          <div className="form-group">
            <label className="form-label">{t("logger.sessionName")}</label>
            <input className="form-input" placeholder={t("logger.sessionNamePlaceholder")} value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label">{t("logger.type")}</label>
            <select className="form-select" value={workoutType} onChange={(e) => setWorkoutType(e.target.value)}>
              {WORKOUT_TYPES.map((value) => (
                <option key={value} value={value}>
                  {t(({ Strength: "workouts.typeStrength", Cardio: "workouts.typeCardio", HIIT: "workouts.typeHIIT", Yoga: "workouts.typeYoga", Mobility: "workouts.typeMobility", Cycling: "workouts.typeCycling", Running: "workouts.typeRunning", Swimming: "workouts.typeSwimming", Walking: "workouts.typeWalking" })[value] as TranslationKey | undefined ?? (value as TranslationKey), {})}
                </option>
              ))}
            </select>
          </div>
        </div>

        {drafts.length === 0 && (
          <div className="set-empty">
            <Dumbbell size={22} color="var(--text-faint)" />
            <span>{t("logger.noExercises")}</span>
          </div>
        )}

        {drafts.map((d) => (
          <div key={d.key} className="set-block">
            <div className="set-block-head">
              <div>
                <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{d.exercise.name}</span>
                <span className="badge badge-pending" style={{ marginLeft: 8 }}>{d.exercise.muscle_group}</span>
              </div>
              <button className="icon-btn" onClick={() => removeExercise(d.key)} aria-label={t("logger.removeExercise", { name: d.exercise.name })}>
                <Trash2 size={15} color="var(--danger)" />
              </button>
            </div>

            <div className="set-grid-head">
              <span>{t("logger.setCol")}</span><span>{t("logger.repsCol")}</span><span>{t("logger.weightCol")}</span><span>{t("logger.rpeCol")}</span><span />
            </div>

            {d.sets.map((s, idx) => {
              const orm = estimateOneRepMax(Number(s.weight) || null, Number(s.reps) || null);
              return (
                <div key={s.key} className="set-grid-row">
                  <span className="set-index">{idx + 1}</span>
                  <input className="form-input set-input" type="number" min={0} inputMode="numeric" aria-label={t("logger.repsAria")} value={s.reps} onChange={(e) => updateSet(d.key, s.key, { reps: e.target.value })} />
                  <input className="form-input set-input" type="number" min={0} step="0.5" inputMode="decimal" aria-label={t("logger.weightAria")} placeholder="lb" value={s.weight} onChange={(e) => updateSet(d.key, s.key, { weight: e.target.value })} />
                  <input className="form-input set-input" type="number" min={0} max={10} step="0.5" aria-label={t("logger.effortAria")} placeholder="1-10" value={s.rpe} onChange={(e) => updateSet(d.key, s.key, { rpe: e.target.value })} />
                  <div className="set-row-actions">
                    {orm !== null && <span className="set-orm" title={t("logger.estimatedOrm")}>≈{orm}</span>}
                    <button className="icon-btn" onClick={() => removeSet(d.key, s.key)} aria-label={t("logger.removeSet")}>
                      <X size={14} color="var(--text-faint)" />
                    </button>
                  </div>
                </div>
              );
            })}

            <button className="btn btn-secondary btn-sm" onClick={() => addSet(d.key)}>
              <Plus size={14} /> {t("logger.addSet")}
            </button>
          </div>
        ))}

        <button className="btn btn-secondary" onClick={() => setPickerOpen(true)}>
          <Plus size={16} /> {t("logger.addExercise")}
        </button>

        {totals.sets > 0 && (
          <div className="set-totals">
            <div><span className="stat-meta">{t("logger.setsLabel")}</span><strong>{totals.sets}</strong></div>
            <div><span className="stat-meta">{t("logger.repsLabel")}</span><strong>{totals.reps}</strong></div>
            <div><span className="stat-meta">{t("logger.volumeLabel")}</span><strong>{t("logger.volumeUnit", { volume: totals.volume })}</strong></div>
            <div><span className="stat-meta">{t("logger.bestOrm")}</span><strong>{totals.bestOrm || "—"}</strong></div>
          </div>
        )}

        <div className="form-row">
          <div className="form-group">
            <label className="form-label">{t("logger.overallEffort")}</label>
            <input className="form-input" type="number" min={1} max={10} value={effort} onChange={(e) => setEffort(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label">{t("logger.notes")}</label>
            <input className="form-input" placeholder={t("logger.notesPlaceholder")} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button className="btn btn-secondary" onClick={onClose}>{t("common.cancel")}</button>
          <button className="btn" onClick={save} disabled={saving}>
            <Save size={16} /> {saving ? t("common.saving") : t("logger.saveSession")}
          </button>
        </div>

        {pickerOpen && (
          <div className="picker-overlay">
            <div className="picker">
              <div className="picker-head">
                <span style={{ fontWeight: 700, color: "var(--text-primary)" }}>{t("logger.chooseExercise")}</span>
                <button className="icon-btn" onClick={() => setPickerOpen(false)} aria-label={t("logger.close")}>
                  <X size={16} color="var(--text-muted)" />
                </button>
              </div>
              <div style={{ position: "relative", marginBottom: 12 }}>
                <Search size={16} color="var(--text-faint)" style={{ position: "absolute", left: 12, top: 12 }} />
                <input className="form-input" style={{ paddingLeft: 36 }} placeholder={t("logger.searchPlaceholder")} value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
              </div>
              <div className="picker-list">
                {filtered.length === 0 ? (
                  <p style={{ color: "var(--text-faint)", fontSize: 14, textAlign: "center", padding: 20 }}>{t("logger.noExercisesFound")}</p>
                ) : (
                  filtered.map((e) => (
                    <button key={e.id} className="picker-item" onClick={() => addExercise(e)}>
                      <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{e.name}</span>
                      <span className="stat-meta">{e.muscle_group} · {e.equipment}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}



