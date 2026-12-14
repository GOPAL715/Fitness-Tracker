import { useMemo, useState } from "react";
import { Plus, Play, Trash2, Copy, Star, Search, X, ClipboardList } from "lucide-react";
import { apiData, WORKOUT_TYPES } from "../lib/api/dataAdapter";
import { completeWorkoutTemplate, updateWorkoutTemplate } from "../lib/api/workoutApi";
import type { Exercise, WorkoutTemplate, TemplateExercise } from "../lib/types";
import { EmptyState, Modal, SectionHeader, UndoBanner } from "../components/ui";
import { useUndoDelete } from "../lib/useUndoDelete";
import { templateSummary } from "../lib/workoutMetrics";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

type TemplateWithItems = WorkoutTemplate & { items: (TemplateExercise & { exercise: Exercise | null })[] };

type Props = {
  templates: TemplateWithItems[];
  exercises: Exercise[];
  onRefresh: () => void;
  onStartFromTemplate: (template: TemplateWithItems) => void;
};

export default function TemplatesView({ templates, exercises, onRefresh, onStartFromTemplate }: Props) {
  const { t: tr } = useLocale();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<TemplateWithItems | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<TemplateWithItems | null>(null);
  const { undo: undoOffer, offer: offerUndo, dismiss: dismissUndo, runUndo } = useUndoDelete();
  /** List-level failures (duplicate), shown outside the editor modal which owns `error`. */
  const [listError, setListError] = useState<string | null>(null);

  const [form, setForm] = useState({ name: "", description: "", workout_type: "Strength", estimated_minutes: 45 });
  const [picked, setPicked] = useState<{ exercise: Exercise; target_sets: number; target_reps: string }[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return exercises.slice(0, 40);
    return exercises.filter((e) => e.name.toLowerCase().includes(needle) || e.muscle_group.toLowerCase().includes(needle)).slice(0, 40);
  }, [exercises, search]);

  function openNew() {
    setEditing(null);
    setForm({ name: "", description: "", workout_type: "Strength", estimated_minutes: 45 });
    setPicked([]);
    setError(null);
    setEditorOpen(true);
  }

  function openEdit(t: TemplateWithItems) {
    setEditing(t);
    setForm({ name: t.name, description: t.description, workout_type: t.workout_type, estimated_minutes: t.estimated_minutes });
    setPicked(
      (t.items ?? []).filter((i) => i.exercise).map((i) => ({ exercise: i.exercise as Exercise, target_sets: i.target_sets, target_reps: i.target_reps }))
    );
    setError(null);
    setEditorOpen(true);
  }

  async function saveTemplate() {
    if (!form.name.trim()) {
      setError(tr("templates.nameRequired"));
      return;
    }
    if (picked.length === 0) {
      setError(tr("templates.exerciseRequired"));
      return;
    }
    setSaving(true);
    setError(null);

    try {
      // The body is shared by both paths; only the endpoint differs.
      const payload = {
        template: { name: form.name.trim(), description: form.description.trim(), workout_type: form.workout_type, estimated_minutes: Number(form.estimated_minutes), favorite: editing?.is_favorite ?? false },
        exercises: picked.map((p, i) => ({
          exercise_id: p.exercise.id,
          order_index: i,
          target_sets: Number(p.target_sets) || 3,
          target_reps: p.target_reps || "8-12",
          target_weight: null,
        })),
      };

      if (editing) {
        // One atomic request: the template and its exercises change together, so a rejected
        // exercise can no longer leave the template with no exercises at all.
        await updateWorkoutTemplate(editing.id, payload);
      } else {
        await completeWorkoutTemplate(payload);
      }
    } catch { setSaving(false); setError(tr("templates.saveError")); return; }
    setSaving(false);
    setEditorOpen(false);
    onRefresh();
  }

  async function duplicate(t: TemplateWithItems) {
    // One atomic composite request, exactly like saveTemplate: the old two-step version created
    // the template, then posted its exercises to a collection the API does not accept writes on —
    // and ignored the failure, so the "copy" silently had no exercises at all.
    try {
      await completeWorkoutTemplate({
        template: {
          name: `${t.name}${tr("templates.copySuffix")}`,
          description: t.description,
          workout_type: t.workout_type,
          estimated_minutes: t.estimated_minutes,
          favorite: false,
        },
        exercises: (t.items ?? []).map((i, idx) => ({
          exercise_id: i.exercise_id,
          order_index: idx,
          target_sets: i.target_sets,
          target_reps: i.target_reps,
          target_weight: i.target_weight ?? null,
        })),
      });
    } catch {
      setListError(tr("templates.duplicateError"));
      return;
    }
    onRefresh();
  }

  async function toggleFavorite(t: TemplateWithItems) {
    await apiData.from("workout_templates").update({ is_favorite: !t.is_favorite }).eq("id", t.id);
    onRefresh();
  }

  async function doDelete(t: TemplateWithItems) {
    const { error } = await apiData.from("workout_templates").delete().eq("id", t.id);
    setConfirmDelete(null);
    if (error) {
      setListError(tr("templates.deleteError"));
      return;
    }
    onRefresh();
    offerUndo(tr("templates.deletedUndo", { name: t.name }), async () => {
      try {
        await completeWorkoutTemplate({
          template: {
            name: t.name,
            description: t.description,
            workout_type: t.workout_type,
            estimated_minutes: t.estimated_minutes,
            favorite: t.is_favorite,
          },
          exercises: (t.items ?? []).map((i, idx) => ({
            exercise_id: i.exercise_id,
            order_index: idx,
            target_sets: i.target_sets,
            target_reps: i.target_reps,
            target_weight: i.target_weight ?? null,
          })),
        });
        onRefresh();
      } catch {
        setListError(tr("templates.restoreError"));
      }
    });
  }

  return (
    <div className="flex-col">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <SectionHeader headingLevel={2} title={tr("templates.title")} subtitle={tr("templates.subtitle")} />
        <button className="btn" onClick={openNew}>
          <Plus size={16} /> {tr("templates.new")}
        </button>
      </div>

      {listError && <div className="form-error" role="alert"><span>{listError}</span></div>}
      {undoOffer && <UndoBanner message={undoOffer.message} onUndo={() => void runUndo()} onDismiss={dismissUndo} />}

      {templates.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<ClipboardList size={28} color="var(--text-faint)" />}
            title={tr("templates.emptyTitle")}
            message={tr("templates.emptyMsg")}
            action={
              <button className="btn btn-sm" onClick={openNew}>
                <Plus size={14} /> {tr("templates.create")}
              </button>
            }
          />
        </div>
      ) : (
        <div className="grid-2">
          {templates.map((t) => (
            <div className="card" key={t.id}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>
                    {t.name}
                    {t.is_favorite && <Star size={13} color="var(--amber)" style={{ marginLeft: 6 }} fill="var(--amber)" />}
                  </div>
                  <div className="stat-meta" style={{ marginTop: 4 }}>{templateSummary(t, t.items)}</div>
                </div>
                <span className="badge" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent)" }}>{t.workout_type}</span>
              </div>

              {t.description && (
                <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "10px 0 0", lineHeight: 1.5 }}>{t.description}</p>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: 6, margin: "14px 0" }}>
                {(t.items ?? []).slice(0, 4).map((i) => (
                  <div key={i.id} className="template-row">
                    <span style={{ color: "var(--text-secondary)", fontSize: 13 }}>{i.exercise?.name ?? tr("templates.unknownExercise")}</span>
                    <span className="stat-meta">{i.target_sets} × {i.target_reps}</span>
                  </div>
                ))}
                {(t.items ?? []).length > 4 && <span className="stat-meta">{tr("templates.moreExercises", { count: (t.items ?? []).length - 4 })}</span>}
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn btn-sm" onClick={() => onStartFromTemplate(t)}>
                  <Play size={14} /> {tr("templates.startWorkout")}
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => openEdit(t)}>{tr("templates.edit")}</button>
                <button className="btn btn-secondary btn-sm" onClick={() => duplicate(t)} aria-label={tr("templates.duplicateAria")}>
                  <Copy size={14} />
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => toggleFavorite(t)} aria-label={tr("templates.favoriteAria")}>
                  <Star size={14} color={t.is_favorite ? "var(--amber)" : "var(--text-faint)"} />
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => setConfirmDelete(t)} aria-label={tr("templates.deleteAria")}>
                  <Trash2 size={14} color="var(--danger)" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {editorOpen && (
        <Modal title={editing ? tr("templates.editTitle") : tr("templates.new")} onClose={() => setEditorOpen(false)}>
          <div className="flex-col" style={{ gap: 16 }}>
            {error && <div className="form-error" role="alert"><span>{error}</span></div>}

            <div className="form-group">
              <label className="form-label">{tr("templates.nameLabel")}</label>
              <input className="form-input" placeholder={tr("templates.namePlaceholder")} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{tr("templates.typeLabel")}</label>
                <select className="form-select" value={form.workout_type} onChange={(e) => setForm({ ...form, workout_type: e.target.value })}>
                  {WORKOUT_TYPES.map((value) => (
                    <option key={value} value={value}>
                      {tr(({ Strength: "workouts.typeStrength", Cardio: "workouts.typeCardio", HIIT: "workouts.typeHIIT", Yoga: "workouts.typeYoga", Mobility: "workouts.typeMobility", Cycling: "workouts.typeCycling", Running: "workouts.typeRunning", Swimming: "workouts.typeSwimming", Walking: "workouts.typeWalking" })[value] as TranslationKey | undefined ?? (value as TranslationKey), {})}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{tr("templates.estimatedMinutes")}</label>
                <input className="form-input" type="number" min={5} step={5} value={form.estimated_minutes} onChange={(e) => setForm({ ...form, estimated_minutes: Number(e.target.value) })} />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">{tr("templates.descriptionLabel")}</label>
              <input className="form-input" placeholder={tr("templates.descriptionPlaceholder")} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>

            <div>
              <div className="stat-label" style={{ marginBottom: 8 }}>{tr("templates.exercisesLabel")}</div>
              {picked.length === 0 && <p style={{ fontSize: 13, color: "var(--text-faint)", margin: "0 0 10px" }}>{tr("templates.noExercisesYet")}</p>}
              <div className="flex-col" style={{ gap: 8 }}>
                {picked.map((p, idx) => (
                  <div key={`${p.exercise.id}-${idx}`} className="picked-row">
                    <span style={{ flex: 1, fontSize: 13, color: "var(--text-primary)", fontWeight: 600 }}>{p.exercise.name}</span>
                    <input
                      className="form-input set-input"
                      type="number"
                      min={1}
                      max={10}
                      aria-label={tr("templates.targetSetsAria")}
                      value={p.target_sets}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setPicked((prev) => prev.map((x, i) => (i === idx ? { ...x, target_sets: v } : x)));
                      }}
                    />
                    <input
                      className="form-input set-input"
                      style={{ width: 78 }}
                      aria-label={tr("templates.targetRepsAria")}
                      value={p.target_reps}
                      onChange={(e) => {
                        const v = e.target.value;
                        setPicked((prev) => prev.map((x, i) => (i === idx ? { ...x, target_reps: v } : x)));
                      }}
                    />
                    <button className="icon-btn" onClick={() => setPicked((prev) => prev.filter((_, i) => i !== idx))} aria-label={tr("templates.removeExerciseAria")}>
                      <X size={14} color="var(--danger)" />
                    </button>
                  </div>
                ))}
              </div>
              <button className="btn btn-secondary btn-sm" style={{ marginTop: 10 }} onClick={() => setPickerOpen(true)}>
                <Plus size={14} /> {tr("templates.addExercise")}
              </button>
            </div>

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn btn-secondary" onClick={() => setEditorOpen(false)}>{tr("common.cancel")}</button>
              <button className="btn" onClick={saveTemplate} disabled={saving}>{saving ? tr("common.saving") : tr("templates.save")}</button>
            </div>

            {pickerOpen && (
              <div className="picker-overlay">
                <div className="picker">
                  <div className="picker-head">
                    <span style={{ fontWeight: 700, color: "var(--text-primary)" }}>{tr("templates.chooseExercise")}</span>
                    <button className="icon-btn" onClick={() => setPickerOpen(false)} aria-label={tr("templates.close")}>
                      <X size={16} color="var(--text-muted)" />
                    </button>
                  </div>
                  <div style={{ position: "relative", marginBottom: 12 }}>
                    <Search size={16} color="var(--text-faint)" style={{ position: "absolute", left: 12, top: 12 }} />
                    <input className="form-input" style={{ paddingLeft: 36 }} placeholder={tr("templates.searchPlaceholder")} value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
                  </div>
                  <div className="picker-list">
                    {filtered.map((e) => (
                      <button
                        key={e.id}
                        className="picker-item"
                        onClick={() => {
                          setPicked((prev) => [...prev, { exercise: e, target_sets: 3, target_reps: "8-12" }]);
                          setPickerOpen(false);
                          setSearch("");
                        }}
                      >
                        <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{e.name}</span>
                        <span className="stat-meta">{e.muscle_group}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <Modal title={tr("templates.deleteTitle")} onClose={() => setConfirmDelete(null)}>
          <p style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6, marginTop: 0 }}>
            {tr("templates.deleteMsg", { name: confirmDelete.name })}
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 20 }}>
            <button className="btn btn-secondary" onClick={() => setConfirmDelete(null)}>{tr("common.keepIt")}</button>
            <button className="btn btn-danger" onClick={() => doDelete(confirmDelete)}>{tr("templates.deleteBtn")}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
