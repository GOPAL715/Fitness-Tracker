import { useMemo, useState } from "react";
import {
  Plus, Check, Trash2, Flame, Droplet, Footprints, Dumbbell, Moon, Beef,
  Activity, Sparkles, Utensils, Bell, Repeat,
} from "lucide-react";
import { apiData } from "../lib/api/dataAdapter";
import { HABIT_PRESETS, REMINDER_TYPES, type Habit, type HabitLog, type Reminder } from "../lib/types";
import { EmptyState, Modal, ProgressRing, SectionHeader, UndoBanner } from "../components/ui";
import { useUndoDelete } from "../lib/useUndoDelete";
import { habitStreak, habitWeeklyRate } from "../lib/workoutMetrics";
import { todayISO, dateOffset, DAY_LABELS_MON } from "../lib/utils";

type Props = {
  habits: Habit[];
  logs: HabitLog[];
  reminders: Reminder[];
  onRefresh: () => void;
};

const iconMap: Record<string, typeof Flame> = {
  droplet: Droplet,
  footprints: Footprints,
  dumbbell: Dumbbell,
  moon: Moon,
  beef: Beef,
  activity: Activity,
  sparkles: Sparkles,
  utensils: Utensils,
  check: Check,
};

function HabitIcon({ name, color }: { name: string; color: string }) {
  const Icon = iconMap[name] ?? Check;
  return <Icon size={17} color={color} />;
}

export default function HabitsView({ habits, logs, reminders, onRefresh }: Props) {
  const [openNew, setOpenNew] = useState(false);
  const [openReminder, setOpenReminder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Habit | null>(null);
  const { undo: undoOffer, offer: offerUndo, dismiss: dismissUndo, runUndo } = useUndoDelete();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", icon: "check", color: "#38bdf8", target_per_week: 7 });
  const [reminderForm, setReminderForm] = useState({
    type: "WORKOUT",
    title: "",
    message: "",
    scheduled_time: "18:00",
    days: [0, 1, 2, 3, 4, 5, 6] as number[],
    quiet_hours_start: "22:00",
    quiet_hours_end: "07:00",
  });

  const today = todayISO();
  const last7 = useMemo(() => Array.from({ length: 7 }, (_, i) => dateOffset(6 - i)), []);

  const completedToday = useMemo(() => {
    const set = new Set(logs.filter((l) => l.log_date === today && l.completed).map((l) => l.habit_id));
    return habits.filter((h) => set.has(h.id)).length;
  }, [logs, habits, today]);

  function isDone(habitId: string, date: string) {
    return logs.some((l) => l.habit_id === habitId && l.log_date === date && l.completed);
  }

  /**
   * Runs a single habit or reminder mutation, reporting a failure instead of refreshing anyway.
   *
   * <p>The adapter reports problems through `error` rather than throwing, so it has to be read
   * explicitly; the previous fire-and-forget calls refreshed unconditionally, so a rejected
   * check-in looked like it had been saved. The row is marked busy while in flight so a slow
   * request cannot be started twice, and on success the caller decides what else to reset.
   *
   * @returns true when the mutation succeeded.
   */
  async function runMutation(id: string, failure: string, action: () => PromiseLike<{ error: unknown }>) {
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
      // finally, so a thrown request can never leave a row stuck on its busy state.
      setBusyId(null);
    }
  }

  async function toggle(habit: Habit, date: string) {
    const existing = logs.find((l) => l.habit_id === habit.id && l.log_date === date);
    // Un-checking an existing day deletes the row; checking a day inserts one. The toggle
    // reads the current logs, so a stale list produces a duplicate request rather than a wrong
    // state, and the server-side unique constraint is what actually prevents a second row.
    if (existing) {
      await runMutation(habit.id, "That check-in could not be removed. Please try again.", () =>
        apiData.from("habit_logs").delete().eq("id", existing.id),
      );
      return;
    }
    await runMutation(habit.id, "That check-in could not be saved. Please try again.", () =>
      apiData.from("habit_logs").insert({ habit_id: habit.id, log_date: date, completed: true }),
    );
  }

  async function createHabit() {
    if (!form.name.trim()) {
      setError("Give the habit a name.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { error: insertError } = await apiData.from("habits").insert({
        name: form.name.trim(),
        icon: form.icon,
        color: form.color,
        target_per_week: Number(form.target_per_week) || 7,
      });

      if (insertError) {
        setError("That habit could not be saved. Please try again.");
        return;
      }
      setForm({ name: "", icon: "check", color: "#38bdf8", target_per_week: 7 });
      setOpenNew(false);
      onRefresh();
    } catch {
      setError("That habit could not be saved. Please try again.");
    } finally {
      // finally, so a thrown request can never leave the button stuck on "Saving".
      setSaving(false);
    }
  }

  async function createReminder() {
    if (!reminderForm.title.trim()) {
      setError("Give the reminder a title.");
      return;
    }
    if (reminderForm.days.length === 0) {
      setError("Choose at least one day for the reminder.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { error: insertError } = await apiData.from("reminders").insert({
        type: reminderForm.type,
        title: reminderForm.title.trim(),
        message: reminderForm.message.trim(),
        scheduled_time: reminderForm.scheduled_time,
        days_of_week: reminderForm.days,
        quiet_hours_start: reminderForm.quiet_hours_start,
        quiet_hours_end: reminderForm.quiet_hours_end,
        enabled: true,
      });

      if (insertError) {
        setError("That reminder could not be saved. Please try again.");
        return;
      }
      setReminderForm({ ...reminderForm, title: "", message: "" });
      setOpenReminder(false);
      onRefresh();
    } catch {
      setError("That reminder could not be saved. Please try again.");
    } finally {
      // finally, so a thrown request can never leave the button stuck on "Saving".
      setSaving(false);
    }
  }

  async function toggleReminder(r: Reminder) {
    await runMutation(r.id, "That reminder could not be updated. Please try again.", () =>
      apiData.from("reminders").update({ enabled: !r.enabled }).eq("id", r.id),
    );
  }

  async function deleteReminder(id: string) {
    await runMutation(id, "That reminder could not be removed. Please try again.", () =>
      apiData.from("reminders").delete().eq("id", id),
    );
  }

  async function deleteHabit(h: Habit) {
    // The dialog is only closed once the delete is known to have succeeded, so a failure leaves
    // the confirmation on screen with the error beside it rather than quietly discarding it.
    const habitLogs = logs.filter((l) => l.habit_id === h.id);
    const removed = await runMutation(h.id, "That habit could not be removed. Please try again.", () =>
      apiData.from("habits").delete().eq("id", h.id),
    );
    if (removed) {
      setConfirmDelete(null);
      offerUndo(`Deleted habit ${h.name}`, async () => {
        const { data, error: restoreError } = await apiData.from("habits").insert({
          name: h.name, icon: h.icon, color: h.color, target_per_week: h.target_per_week,
        }).select("id").maybeSingle();
        if (restoreError || !data?.id) {
          setError("That habit could not be restored.");
          return;
        }
        for (const log of habitLogs) {
          await apiData.from("habit_logs").insert({ habit_id: data.id, log_date: log.log_date, completed: log.completed });
        }
        onRefresh();
      });
    }
  }

  return (
    <div className="flex-col" style={{ animation: "fadeInUp 0.4s ease both" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <SectionHeader title="Habits" subtitle="Small daily actions that compound into results" />
        <button className="btn" onClick={() => { setError(null); setOpenNew(true); }}>
          <Plus size={16} /> New habit
        </button>
      </div>

      {habits.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Repeat size={28} color="var(--text-faint)" />}
            title="No habits yet"
            message="Add habits like drinking water, hitting your step goal or sleeping 7+ hours."
            action={
              <button className="btn btn-sm" onClick={() => setOpenNew(true)}>
                <Plus size={14} /> Add your first habit
              </button>
            }
          />
        </div>
      ) : (
        <>
          <div className="card">
            <div className="ring-wrap" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 20 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
                <ProgressRing
                  value={completedToday}
                  max={habits.length}
                  size={110}
                  stroke={11}
                  color="var(--success)"
                  label={`${completedToday}/${habits.length}`}
                  sublabel="TODAY"
                />
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>
                    {completedToday === habits.length ? "Every habit done today" : `${habits.length - completedToday} habit${habits.length - completedToday === 1 ? "" : "s"} left today`}
                  </div>
                  <span className="stat-meta">Consistency beats intensity</span>
                </div>
              </div>
              <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: 26, fontWeight: 800, color: "var(--text-primary)" }}>
                    {Math.max(0, ...habits.map((h) => habitStreak(h.id, logs)))}
                  </div>
                  <span className="stat-meta">current streak</span>
                </div>
                <div>
                  <div style={{ fontSize: 26, fontWeight: 800, color: "var(--text-primary)" }}>{habits.length}</div>
                  <span className="stat-meta">habits tracked</span>
                </div>
              </div>
            </div>
          </div>

          <div className="flex-col" style={{ gap: 10 }}>
            {habits.map((h) => {
              const thisWeek = logs.filter((l) => l.habit_id === h.id && l.completed && l.log_date >= dateOffset(6));
              const doneCount = new Set(thisWeek.map((l) => l.log_date)).size;
              const streak = habitStreak(h.id, logs);
              const rate = habitWeeklyRate(h, logs);

              return (
                <div className="card habit-row" key={h.id}>
                  <div className="habit-head">
                    <div className="habit-icon" style={{ background: `color-mix(in srgb, ${h.color} 13%, transparent)` }}>
                      <HabitIcon name={h.icon} color={h.color} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{h.name}</div>
                      <div className="workout-meta">
                        <span>{doneCount}/{h.target_per_week} this week</span>
                        {streak > 0 && (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--warning)", fontWeight: 600 }}>
                            <Flame size={13} /> {streak} day streak
                          </span>
                        )}
                        <span>{rate}% of target</span>
                      </div>
                    </div>
                    <button className="icon-btn" onClick={() => setConfirmDelete(h)} aria-label={`Delete ${h.name}`}>
                      <Trash2 size={15} color="var(--danger)" />
                    </button>
                  </div>

                  <div className="habit-days">
                    {last7.map((d) => {
                      const done = isDone(h.id, d);
                      const isToday = d === today;
                      return (
                        <button
                          key={d}
                          className={`habit-day ${done ? "habit-day-done" : ""} ${isToday ? "habit-day-today" : ""}`}
                          style={done ? { background: `color-mix(in srgb, ${h.color} 18%, transparent)`, borderColor: h.color } : undefined}
                          onClick={() => toggle(h, d)}
                          disabled={busyId === h.id}
                          aria-label={`${h.name} on ${d}`}
                          aria-pressed={done}
                        >
                          <span>{DAY_LABELS_MON[(new Date(d + "T00:00:00").getDay() + 6) % 7].slice(0, 1)}</span>
                          {done && <Check size={13} color={h.color} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Reminders */}
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Bell size={18} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-secondary)", margin: 0 }}>Reminders</h3>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={() => { setError(null); setOpenReminder(true); }}>
            <Plus size={14} /> Add reminder
          </button>
        </div>

        {reminders.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<Bell size={28} color="var(--text-faint)" />}
              title="No reminders set"
              message="Schedule nudges for workouts, water, meals and sleep with quiet hours respected."
            />
          </div>
        ) : (
          <div className="flex-col" style={{ gap: 10 }}>
            {reminders.map((r) => (
              <div className="workout-item" key={r.id}>
                <div className="workout-icon" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent)" }}>
                  <Bell size={18} />
                </div>
                <div className="workout-info">
                  <div className="workout-title">{r.title}</div>
                  <div className="workout-meta">
                    <span>{r.type.replace("_", " ")}</span>
                    <span>{r.scheduled_time.slice(0, 5)}</span>
                    <span>{r.days_of_week.length === 7 ? "Every day" : r.days_of_week.map((d) => DAY_LABELS_MON[d]).join(", ")}</span>
                    {r.quiet_hours_start && <span>Quiet {r.quiet_hours_start.slice(0, 5)}–{r.quiet_hours_end?.slice(0, 5)}</span>}
                    <span className={`badge ${r.enabled ? "badge-done" : "badge-pending"}`}>{r.enabled ? "On" : "Off"}</span>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn btn-secondary btn-sm" onClick={() => toggleReminder(r)} disabled={busyId === r.id}>
                    {r.enabled ? "Disable" : "Enable"}
                  </button>
                  <button className="btn btn-secondary btn-sm" onClick={() => deleteReminder(r.id)} disabled={busyId === r.id} aria-label="Delete reminder">
                    <Trash2 size={14} color="var(--danger)" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {/* Row mutations report here, so a failed check-in or delete is never silent. */}
      {error && !openNew && !openReminder && !confirmDelete && (
        <div className="form-error" role="alert" style={{ marginBottom: 12 }}>
          <span>{error}</span>
        </div>
      )}
      {undoOffer && !openNew && !openReminder && !confirmDelete && (
        <div style={{ marginBottom: 12 }}>
          <UndoBanner message={undoOffer.message} onUndo={() => void runUndo()} onDismiss={dismissUndo} />
        </div>
      )}


      {openNew && (
        <Modal title="New habit" onClose={() => setOpenNew(false)}>
          <div className="flex-col" style={{ gap: 16 }}>
            {error && <div className="form-error" role="alert"><span>{error}</span></div>}

            <div>
              <div className="stat-label" style={{ marginBottom: 8 }}>Quick presets</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {HABIT_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    className="chip"
                    onClick={() => setForm({ ...form, name: p.name, icon: p.icon, color: p.color })}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Habit name</label>
              <input className="form-input" placeholder="e.g. Walk after dinner" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Target days per week</label>
                <input className="form-input" type="number" min={1} max={7} value={form.target_per_week} onChange={(e) => setForm({ ...form, target_per_week: Number(e.target.value) })} />
              </div>
              <div className="form-group">
                <label className="form-label">Colour</label>
                <input className="form-input" type="color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} style={{ height: 42, padding: 4 }} />
              </div>
            </div>

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn btn-secondary" onClick={() => setOpenNew(false)}>Cancel</button>
              <button className="btn" onClick={createHabit} disabled={saving}>{saving ? "Saving…" : "Save habit"}</button>
            </div>
          </div>
        </Modal>
      )}

      {openReminder && (
        <Modal title="New reminder" onClose={() => setOpenReminder(false)}>
          <div className="flex-col" style={{ gap: 16 }}>
            {error && <div className="form-error" role="alert"><span>{error}</span></div>}

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Type</label>
                <select className="form-select" value={reminderForm.type} onChange={(e) => setReminderForm({ ...reminderForm, type: e.target.value })}>
                  {REMINDER_TYPES.map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Time</label>
                <input className="form-input" type="time" value={reminderForm.scheduled_time} onChange={(e) => setReminderForm({ ...reminderForm, scheduled_time: e.target.value })} />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Title</label>
              <input className="form-input" placeholder="e.g. Time to train" value={reminderForm.title} onChange={(e) => setReminderForm({ ...reminderForm, title: e.target.value })} />
            </div>

            <div>
              <div className="stat-label" style={{ marginBottom: 8 }}>Days</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {DAY_LABELS_MON.map((d, i) => {
                  const on = reminderForm.days.includes(i);
                  return (
                    <button
                      key={d}
                      className={`chip ${on ? "chip-on" : ""}`}
                      onClick={() =>
                        setReminderForm({
                          ...reminderForm,
                          days: on ? reminderForm.days.filter((x) => x !== i) : [...reminderForm.days, i].sort(),
                        })
                      }
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Quiet hours start</label>
                <input className="form-input" type="time" value={reminderForm.quiet_hours_start} onChange={(e) => setReminderForm({ ...reminderForm, quiet_hours_start: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Quiet hours end</label>
                <input className="form-input" type="time" value={reminderForm.quiet_hours_end} onChange={(e) => setReminderForm({ ...reminderForm, quiet_hours_end: e.target.value })} />
              </div>
            </div>

            <p className="estimate-note">
              Reminders are stored with your preferences now. Browser and push notifications can be layered on top later.
            </p>

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn btn-secondary" onClick={() => setOpenReminder(false)}>Cancel</button>
              <button className="btn" onClick={createReminder} disabled={saving}>{saving ? "Saving…" : "Save reminder"}</button>
            </div>
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <Modal title="Delete habit?" onClose={() => setConfirmDelete(null)}>
          <p style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6, marginTop: 0 }}>
            &ldquo;{confirmDelete.name}&rdquo; and its check-in history will be removed.
          </p>
          {error && <div className="form-error" style={{ marginBottom: 12 }}>{error}</div>}
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 20 }}>
            <button className="btn btn-secondary" onClick={() => setConfirmDelete(null)}>Keep it</button>
            <button className="btn btn-danger" onClick={() => deleteHabit(confirmDelete)} disabled={busyId === confirmDelete.id}>
              {busyId === confirmDelete.id ? "Deleting..." : "Delete habit"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}



