import { useMemo, useState } from "react";
import { Target, Plus, Check, Trash2, AlertTriangle, RotateCcw } from "lucide-react";
import { apiData, type Profile } from "../lib/api/dataAdapter";
import { GOAL_TYPES, type Goal } from "../lib/types";
import { EmptyState, Modal, ProgressRing, SectionHeader, UndoBanner } from "../components/ui";
import { useUndoDelete } from "../lib/useUndoDelete";
import { todayISO, round } from "../lib/utils";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

type Props = {
  goals: Goal[];
  profile: Profile | null;
  onRefresh: () => void;
};

export type GoalProgress = {
  pct: number;
  remaining: number;
  direction: "up" | "down" | "none";
  estimatedDate: string | null;
  /** English label kept for existing callers/tests; the view localizes via trendKey. */
  trend: string;
  trendKey: "reached" | "onTrack" | "started" | "notStarted";
};

/**
 * Progress toward a goal. The estimated date is deliberately phrased as a
 * projection based on the pace so far, never as a promise.
 */
export function computeGoalProgress(goal: Goal): GoalProgress {
  const span = goal.target_value - goal.start_value;
  const done = goal.current_value - goal.start_value;
  const pct = span === 0 ? (goal.current_value >= goal.target_value ? 100 : 0) : Math.round((done / span) * 100);
  const remaining = round(Math.max(0, goal.target_value - goal.current_value), 1);
  const direction: GoalProgress["direction"] = goal.target_value > goal.start_value ? "up" : goal.target_value < goal.start_value ? "down" : "none";

  const elapsedDays = Math.max(1, Math.round((Date.now() - new Date(goal.start_date + "T00:00:00").getTime()) / 86400000));
  const ratePerDay = done / elapsedDays;

  let estimatedDate: string | null = null;
  if (direction !== "none" && pct > 0 && pct < 100 && ratePerDay !== 0) {
    const daysLeft = remaining / Math.abs(ratePerDay);
    if (Number.isFinite(daysLeft) && daysLeft > 0 && daysLeft < 730) {
      const d = new Date();
      d.setDate(d.getDate() + Math.ceil(daysLeft));
      estimatedDate = d.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
    }
  }

  const trendKey = pct >= 100 ? "reached" : pct >= 60 ? "onTrack" : pct > 0 ? "started" : "notStarted";
  const trend =
    trendKey === "reached" ? "Goal reached" : trendKey === "onTrack" ? "On track" : trendKey === "started" ? "Progress started" : "Not started yet";

  return { pct: Math.max(0, Math.min(100, pct)), remaining, direction, estimatedDate, trend, trendKey };
}

export default function GoalsView({ goals, onRefresh }: Props) {
  const { t } = useLocale();
  const trendText = (key: GoalProgress["trendKey"]) =>
    t(({ reached: "goals.trendReached", onTrack: "goals.trendOnTrack", started: "goals.trendStarted", notStarted: "goals.trendNotStarted" })[key] as TranslationKey);
  const [openNew, setOpenNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Goal | null>(null);
  const { undo: undoOffer, offer: offerUndo, dismiss: dismissUndo, runUndo } = useUndoDelete();

  const [form, setForm] = useState({
    goal_type: "Build Strength",
    title: "",
    description: "",
    start_value: 0,
    target_value: 100,
    current_value: 0,
    unit: "lbs",
    target_date: "",
  });

  const active = goals.filter((g) => g.status === "active");
  const achieved = goals.filter((g) => g.status === "achieved");

  const summary = useMemo(() => {
    if (active.length === 0) return null;
    const avg = Math.round(active.reduce((s, g) => s + computeGoalProgress(g).pct, 0) / active.length);
    return { avg, onTrack: active.filter((g) => computeGoalProgress(g).pct >= 50).length };
  }, [active]);

  async function saveGoal() {
    if (!form.title.trim()) {
      setError(t("goals.titleRequired"));
      return;
    }
    if (Number(form.target_value) === Number(form.start_value)) {
      setError(t("goals.targetDifferentError"));
      return;
    }
    if (form.target_date && form.target_date < todayISO()) {
      setError(t("goals.targetDateFutureError"));
      return;
    }
    setSaving(true);
    setError(null);

    try {
      const { error: insertError } = await apiData.from("goals").insert({
        goal_type: form.goal_type,
        title: form.title.trim(),
        description: form.description.trim(),
        start_value: Number(form.start_value),
        target_value: Number(form.target_value),
        current_value: Number(form.current_value),
        unit: form.unit.trim(),
        target_date: form.target_date || null,
        status: "active",
      });

      if (insertError) {
        setError(t("goals.saveError"));
        return;
      }
      setForm({ goal_type: "Build Strength", title: "", description: "", start_value: 0, target_value: 100, current_value: 0, unit: "lbs", target_date: "" });
      setOpenNew(false);
      onRefresh();
    } catch {
      setError(t("goals.saveError"));
    } finally {
      // finally, so a thrown request can never leave the button stuck on "Saving".
      setSaving(false);
    }
  }

  /**
   * Runs a single-goal mutation, reporting a failure instead of refreshing anyway.
   *
   * <p>The adapter reports problems through `error` rather than throwing, so it has to be read
   * explicitly; the previous fire-and-forget calls refreshed unconditionally, so a failed delete
   * looked like it had worked. The row is marked busy while in flight so it cannot stay disabled.
   */
  async function runGoalMutation(id: string, failure: string, action: () => PromiseLike<{ error: unknown }>) {
    setBusyId(id);
    setError(null);
    try {
      const { error: mutationError } = await action();
      if (mutationError) {
        setError(failure);
        return;
      }
      onRefresh();
    } catch {
      setError(failure);
    } finally {
      setBusyId(null);
    }
  }

  function updateProgress(goal: Goal, value: number) {
    if (!Number.isFinite(value)) return;
    const reached =
      goal.target_value >= goal.start_value ? value >= goal.target_value : value <= goal.target_value;
    return runGoalMutation(goal.id, t("goals.updateError"), () =>
      apiData
        .from("goals")
        .update({ current_value: value, status: reached ? "achieved" : "active" })
        .eq("id", goal.id)
    );
  }

  async function deleteGoal(goal: Goal) {
    try {
      const { error: deleteError } = await apiData.from("goals").delete().eq("id", goal.id);
      if (deleteError) {
        setError(t("goals.deleteError"));
        return;
      }
      setConfirmDelete(null);
      onRefresh();
      offerUndo(t("goals.deletedGoal", { title: goal.title }), async () => {
        const { error: restoreError } = await apiData.from("goals").insert({
          goal_type: goal.goal_type,
          title: goal.title,
          description: goal.description,
          start_value: goal.start_value,
          target_value: goal.target_value,
          current_value: goal.current_value,
          unit: goal.unit,
          target_date: goal.target_date,
          status: goal.status,
        });
        if (restoreError) {
          setError(t("goals.restoreError"));
          return;
        }
        onRefresh();
      });
    } catch {
      setError(t("goals.deleteError"));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex-col" style={{ animation: "fadeInUp 0.4s ease both" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <SectionHeader title={t("goals.title")} subtitle={t("goals.subtitle")} />
        <button className="btn" onClick={() => { setError(null); setOpenNew(true); }}>
          <Plus size={16} /> {t("goals.newGoal")}
        </button>
      </div>

      {summary && (
        <div className="card">
          <div className="ring-wrap" style={{ gap: 24, flexWrap: "wrap" }}>
            <ProgressRing value={summary.avg} max={100} size={110} stroke={11} color="var(--accent)" sublabel={t("goals.avgProgress")} />
            <div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>
                {t(active.length === 1 ? "goals.halfwayOne" : "goals.halfway", { onTrack: summary.onTrack, total: active.length })}
              </div>
              <span className="stat-meta">{t("goals.keepUpdating")}</span>
            </div>
          </div>
        </div>
      )}

      {goals.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Target size={28} color="var(--text-faint)" />}
            title={t("goals.emptyTitle")}
            message={t("goals.emptyMsg")}
            action={
              <button className="btn btn-sm" onClick={() => setOpenNew(true)}>
                <Plus size={14} /> {t("goals.createGoal")}
              </button>
            }
          />
        </div>
      ) : (
        <>
          <div className="grid-2">
            {active.map((g) => {
              const p = computeGoalProgress(g);
              return (
                <div className="card" key={g.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>{g.title}</div>
                      <div className="stat-meta" style={{ marginTop: 4 }}>{g.goal_type}</div>
                    </div>
                    <span className="badge" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent)" }}>{trendText(p.trendKey)}</span>
                  </div>

                  {g.description && (
                    <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "10px 0 0", lineHeight: 1.5 }}>{g.description}</p>
                  )}

                  <div style={{ display: "flex", alignItems: "center", gap: 18, margin: "16px 0" }}>
                    <ProgressRing value={p.pct} max={100} size={92} stroke={9} color="var(--accent)" label={`${p.pct}%`} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)" }}>
                        {g.current_value} <span className="stat-unit">/ {g.target_value} {g.unit}</span>
                      </div>
                      <span className="stat-meta">{t("goals.toGo", { remaining: p.remaining, unit: g.unit })}</span>
                    </div>
                  </div>

                  <div className="form-group" style={{ marginBottom: 12 }}>
                    <label className="form-label">{t("goals.updateCurrentLabel")}</label>
                    <input
                      className="form-input"
                      type="number"
                      step="0.1"
                      defaultValue={g.current_value}
                      onBlur={(e) => updateProgress(g, Number(e.target.value))}
                    />
                  </div>

                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <button className="btn btn-secondary btn-sm" disabled={busyId === g.id} onClick={() => updateProgress(g, g.target_value)}>
                      <Check size={14} /> {t("goals.markAchieved")}
                    </button>
                    <button className="btn btn-secondary btn-sm" disabled={busyId === g.id} onClick={() => setConfirmDelete(g)} aria-label={t("goals.deleteGoalAria")}>
                      <Trash2 size={14} color="var(--danger)" />
                    </button>
                    {g.target_date && <span className="stat-meta">{t("goals.targetDate", { date: g.target_date })}</span>}
                  </div>

                  {p.estimatedDate && (
                    <p className="estimate-note" style={{ marginTop: 12 }}>
                      {t("goals.estimateNote", { date: p.estimatedDate })}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {achieved.length > 0 && (
            <div>
              <h3 style={{ fontSize: 15, fontWeight: 700, color: "var(--text-secondary)", margin: "0 0 12px" }}>{t("goals.achieved")}</h3>
              <div className="grid-3">
                {achieved.map((g) => (
                  <div className="card" key={g.id}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                      <Check size={16} color="var(--success)" />
                      <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)" }}>{g.title}</span>
                    </div>
                    <div style={{ fontSize: 20, fontWeight: 800, color: "var(--text-primary)" }}>
                      {g.current_value} <span className="stat-unit">{g.unit}</span>
                    </div>
                    <button className="btn btn-secondary btn-sm" style={{ marginTop: 12, marginRight: 8 }} disabled={busyId === g.id}
                      onClick={() => runGoalMutation(g.id, t("goals.reopenError"), () =>
                        apiData.from("goals").update({ status: "active" }).eq("id", g.id))}>
                      <RotateCcw size={14} /> {t("goals.reopen")}
                    </button>
                    <button className="btn btn-secondary btn-sm" style={{ marginTop: 12 }} disabled={busyId === g.id} onClick={() => setConfirmDelete(g)}>
                      <Trash2 size={14} color="var(--danger)" /> {t("goals.remove")}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Row mutations report here, so a failed update or delete is never silent. */}
      {error && !openNew && (
        <div className="form-error" role="alert" style={{ marginBottom: 12 }}>
          <span>{error}</span>
        </div>
      )}
      {undoOffer && !openNew && (
        <div style={{ marginBottom: 12 }}>
          <UndoBanner message={undoOffer.message} onUndo={() => void runUndo()} onDismiss={dismissUndo} />
        </div>
      )}

      {openNew && (
        <Modal title={t("goals.newGoal")} onClose={() => setOpenNew(false)}>
          <div className="flex-col" style={{ gap: 16 }}>
            {error && <div className="form-error" role="alert"><span>{error}</span></div>}

            <div className="form-group">
              <label className="form-label">{t("goals.goalType")}</label>
              <select
                className="form-select"
                value={form.goal_type}
                onChange={(e) => {
                  const t = e.target.value;
                  const unit = t === "Lose Weight" || t === "Build Muscle" || t === "Maintain Weight" ? "lbs"
                    : t === "Increase Steps" ? "steps"
                    : t === "Improve Sleep" ? "hours"
                    : t === "Improve Nutrition" ? "g protein"
                    : "lbs";
                  setForm({ ...form, goal_type: t, unit });
                }}
              >
                {GOAL_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">{t("common.title")}</label>
              <input className="form-input" placeholder={t("goals.titlePlaceholder")} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>

            <div className="form-group">
              <label className="form-label">{t("goals.descriptionLabel")}</label>
              <input className="form-input" placeholder={t("goals.descriptionPlaceholder")} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("goals.startingValue")}</label>
                <input className="form-input" type="number" step="0.1" value={form.start_value} onChange={(e) => setForm({ ...form, start_value: Number(e.target.value) })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t("goals.currentValue")}</label>
                <input className="form-input" type="number" step="0.1" value={form.current_value} onChange={(e) => setForm({ ...form, current_value: Number(e.target.value) })} />
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("goals.targetValue")}</label>
                <input className="form-input" type="number" step="0.1" value={form.target_value} onChange={(e) => setForm({ ...form, target_value: Number(e.target.value) })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t("goals.unit")}</label>
                <input className="form-input" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">{t("goals.targetDateOpt")}</label>
              <input className="form-input" type="date" min={todayISO()} value={form.target_date} onChange={(e) => setForm({ ...form, target_date: e.target.value })} />
            </div>

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn btn-secondary" onClick={() => setOpenNew(false)}>{t("common.cancel")}</button>
              <button className="btn" onClick={saveGoal} disabled={saving}>{saving ? t("common.saving") : t("goals.saveGoal")}</button>
            </div>
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <Modal title={t("goals.deleteTitle")} onClose={() => setConfirmDelete(null)}>
          <div style={{ display: "flex", gap: 10, alignItems: "flex-start", marginBottom: 16 }}>
            <AlertTriangle size={18} color="var(--warning)" style={{ flexShrink: 0, marginTop: 2 }} />
            <p style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6, margin: 0 }}>
              {t("goals.deleteMsg", { title: confirmDelete.title })}
            </p>
          </div>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button className="btn btn-secondary" onClick={() => setConfirmDelete(null)}>{t("common.keepIt")}</button>
            <button className="btn btn-danger" disabled={busyId === confirmDelete.id} onClick={() => deleteGoal(confirmDelete)}>{t("goals.deleteBtn")}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}





