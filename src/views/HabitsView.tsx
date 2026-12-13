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
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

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
  const { t } = useLocale();
  const dayMon = (indexMon0: number) => t(`habits.dayMon${indexMon0}` as TranslationKey);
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
      await runMutation(habit.id, t("habits.checkInRemoveError"), () =>
        apiData.from("habit_logs").delete().eq("id", existing.id),
      );
      return;
    }
    await runMutation(habit.id, t("habits.checkInSaveError"), () =>
      apiData.from("habit_logs").insert({ habit_id: habit.id, log_date: date, completed: true }),
    );
  }

  async function createHabit() {
    if (!form.name.trim()) {
      setError(t("habits.nameRequired"));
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
        setError(t("habits.saveError"));
        return;
      }
      setForm({ name: "", icon: "check", color: "#38bdf8", target_per_week: 7 });
      setOpenNew(false);
      onRefresh();
    } catch {
      setError(t("habits.saveError"));
    } finally {
      // finally, so a thrown request can never leave the button stuck on "Saving".
      setSaving(false);
    }
  }

  async function createReminder() {
    if (!reminderForm.title.trim()) {
      setError(t("habits.reminderTitleRequired"));
      return;
    }
    if (reminderForm.days.length === 0) {
      setError(t("habits.reminderDaysRequired"));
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
        setError(t("habits.reminderSaveError"));
        return;
      }
      setReminderForm({ ...reminderForm, title: "", message: "" });
      setOpenReminder(false);
      onRefresh();
    } catch {
      setError(t("habits.reminderSaveError"));
    } finally {
      // finally, so a thrown request can never leave the button stuck on "Saving".
      setSaving(false);
    }
  }

  async function toggleReminder(r: Reminder) {
    await runMutation(r.id, t("habits.reminderUpdateError"), () =>
      apiData.from("reminders").update({ enabled: !r.enabled }).eq("id", r.id),
    );
  }

  async function deleteReminder(id: string) {
    await runMutation(id, t("habits.reminderRemoveError"), () =>
      apiData.from("reminders").delete().eq("id", id),
    );
  }

  async function deleteHabit(h: Habit) {
    // The dialog is only closed once the delete is known to have succeeded, so a failure leaves
    // the confirmation on screen with the error beside it rather than quietly discarding it.
    const habitLogs = logs.filter((l) => l.habit_id === h.id);
    const removed = await runMutation(h.id, t("habits.removeError"), () =>
      apiData.from("habits").delete().eq("id", h.id),
    );
    if (removed) {
      setConfirmDelete(null);
      offerUndo(t("habits.deletedHabit", { name: h.name }), async () => {
        const { data, error: restoreError } = await apiData.from("habits").insert({
          name: h.name, icon: h.icon, color: h.color, target_per_week: h.target_per_week,
        }).select("id").maybeSingle();
        if (restoreError || !data?.id) {
          setError(t("habits.restoreError"));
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
        <SectionHeader title={t("habits.title")} subtitle={t("habits.subtitle")} />
        <button className="btn" onClick={() => { setError(null); setOpenNew(true); }}>
          <Plus size={16} /> {t("habits.newHabit")}
        </button>
      </div>

      {habits.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Repeat size={28} color="var(--text-faint)" />}
            title={t("habits.emptyTitle")}
            message={t("habits.emptyMsg")}
            action={
              <button className="btn btn-sm" onClick={() => setOpenNew(true)}>
                <Plus size={14} /> {t("habits.addFirst")}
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
                  sublabel={t("habits.today")}
                />
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>
                    {completedToday === habits.length
                      ? t("habits.allDoneToday")
                      : t(habits.length - completedToday === 1 ? "habits.leftTodayOne" : "habits.leftToday", { count: habits.length - completedToday })}
                  </div>
                  <span className="stat-meta">{t("habits.consistencyNote")}</span>
                </div>
              </div>
              <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: 26, fontWeight: 800, color: "var(--text-primary)" }}>
                    {Math.max(0, ...habits.map((h) => habitStreak(h.id, logs)))}
                  </div>
                  <span className="stat-meta">{t("habits.currentStreak")}</span>
                </div>
                <div>
                  <div style={{ fontSize: 26, fontWeight: 800, color: "var(--text-primary)" }}>{habits.length}</div>
                  <span className="stat-meta">{t("habits.habitsTracked")}</span>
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
                        <span>{t("habits.thisWeek", { done: doneCount, target: h.target_per_week })}</span>
                        {streak > 0 && (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--warning)", fontWeight: 600 }}>
                            <Flame size={13} /> {t("habits.dayStreak", { count: streak })}
                          </span>
                        )}
                        <span>{t("habits.percentOfTarget", { rate })}</span>
                      </div>
                    </div>
                    <button className="icon-btn" onClick={() => setConfirmDelete(h)} aria-label={t("habits.deleteHabitAria", { name: h.name })}>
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
                          aria-label={t("habits.habitOnDayAria", { name: h.name, date: d })}
                          aria-pressed={done}
                        >
                          <span>{dayMon((new Date(d + "T00:00:00").getDay() + 6) % 7).slice(0, 1)}</span>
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
            <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-secondary)", margin: 0 }}>{t("habits.remindersTitle")}</h3>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={() => { setError(null); setOpenReminder(true); }}>
            <Plus size={14} /> {t("habits.addReminder")}
          </button>
        </div>

        {reminders.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<Bell size={28} color="var(--text-faint)" />}
              title={t("habits.noRemindersTitle")}
              message={t("habits.noRemindersMsg")}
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
                    <span>{r.days_of_week.length === 7 ? t("habits.everyDay") : r.days_of_week.map((d) => dayMon(d)).join(", ")}</span>
                    {r.quiet_hours_start && <span>{t("habits.quietHours", { start: r.quiet_hours_start.slice(0, 5), end: r.quiet_hours_end?.slice(0, 5) ?? "" })}</span>}
                    <span className={`badge ${r.enabled ? "badge-done" : "badge-pending"}`}>{r.enabled ? t("habits.on") : t("habits.off")}</span>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn btn-secondary btn-sm" onClick={() => toggleReminder(r)} disabled={busyId === r.id}>
                    {r.enabled ? t("habits.disable") : t("habits.enable")}
                  </button>
                  <button className="btn btn-secondary btn-sm" onClick={() => deleteReminder(r.id)} disabled={busyId === r.id} aria-label={t("habits.deleteReminderAria")}>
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
        <Modal title={t("habits.newHabit")} onClose={() => setOpenNew(false)}>
          <div className="flex-col" style={{ gap: 16 }}>
            {error && <div className="form-error" role="alert"><span>{error}</span></div>}

            <div>
              <div className="stat-label" style={{ marginBottom: 8 }}>{t("habits.quickPresets")}</div>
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
              <label className="form-label">{t("habits.habitNameLabel")}</label>
              <input className="form-input" placeholder={t("habits.habitNamePlaceholder")} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("habits.targetDaysLabel")}</label>
                <input className="form-input" type="number" min={1} max={7} value={form.target_per_week} onChange={(e) => setForm({ ...form, target_per_week: Number(e.target.value) })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t("habits.colourLabel")}</label>
                <input className="form-input" type="color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} style={{ height: 42, padding: 4 }} />
              </div>
            </div>

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn btn-secondary" onClick={() => setOpenNew(false)}>{t("common.cancel")}</button>
              <button className="btn" onClick={createHabit} disabled={saving}>{saving ? t("common.saving") : t("habits.saveHabit")}</button>
            </div>
          </div>
        </Modal>
      )}

      {openReminder && (
        <Modal title={t("habits.newReminder")} onClose={() => setOpenReminder(false)}>
          <div className="flex-col" style={{ gap: 16 }}>
            {error && <div className="form-error" role="alert"><span>{error}</span></div>}

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("habits.typeLabel")}</label>
                <select className="form-select" value={reminderForm.type} onChange={(e) => setReminderForm({ ...reminderForm, type: e.target.value })}>
                  {REMINDER_TYPES.map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{t("common.time")}</label>
                <input className="form-input" type="time" value={reminderForm.scheduled_time} onChange={(e) => setReminderForm({ ...reminderForm, scheduled_time: e.target.value })} />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">{t("common.title")}</label>
              <input className="form-input" placeholder={t("habits.titlePlaceholder")} value={reminderForm.title} onChange={(e) => setReminderForm({ ...reminderForm, title: e.target.value })} />
            </div>

            <div>
              <div className="stat-label" style={{ marginBottom: 8 }}>{t("habits.daysLabel")}</div>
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
                      {dayMon(i)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("habits.quietStart")}</label>
                <input className="form-input" type="time" value={reminderForm.quiet_hours_start} onChange={(e) => setReminderForm({ ...reminderForm, quiet_hours_start: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t("habits.quietEnd")}</label>
                <input className="form-input" type="time" value={reminderForm.quiet_hours_end} onChange={(e) => setReminderForm({ ...reminderForm, quiet_hours_end: e.target.value })} />
              </div>
            </div>

            <p className="estimate-note">
              {t("habits.reminderNote")}
            </p>

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn btn-secondary" onClick={() => setOpenReminder(false)}>{t("common.cancel")}</button>
              <button className="btn" onClick={createReminder} disabled={saving}>{saving ? t("common.saving") : t("habits.saveReminder")}</button>
            </div>
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <Modal title={t("habits.deleteTitle")} onClose={() => setConfirmDelete(null)}>
          <p style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6, marginTop: 0 }}>
            {t("habits.deleteMsg", { name: confirmDelete.name })}
          </p>
          {error && <div className="form-error" style={{ marginBottom: 12 }}>{error}</div>}
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 20 }}>
            <button className="btn btn-secondary" onClick={() => setConfirmDelete(null)}>{t("common.keepIt")}</button>
            <button className="btn btn-danger" onClick={() => deleteHabit(confirmDelete)} disabled={busyId === confirmDelete.id}>
              {busyId === confirmDelete.id ? t("habits.deleting") : t("habits.deleteHabitBtn")}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}



