import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarRange, Check, ChevronDown, ChevronUp, Play, X } from "lucide-react";
import {
  completeProgram, dropProgram, enrollInProgram, getMyEnrollments, getPrograms,
  type GuidedProgram, type ProgramEnrollment,
} from "../lib/api/programApi";
import { ApiError } from "../lib/api/apiClient";
import { useLocale } from "../lib/i18n";

/**
 * Guided programs (V37): the authored catalog plus the caller's enrollments.
 *
 * Enrolling copies each program day into the user's own workout templates server-side; this
 * panel only mirrors the result and asks the parent to refresh so the new templates appear in
 * the Templates tab. Completing or dropping never deletes those copies.
 */
export default function GuidedPrograms({ onEnrolled }: { onEnrolled?: () => void }) {
  const { t } = useLocale();
  const [programs, setPrograms] = useState<GuidedProgram[]>([]);
  const [enrollments, setEnrollments] = useState<ProgramEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [catalog, mine] = await Promise.all([
        getPrograms(),
        getMyEnrollments().catch(() => [] as ProgramEnrollment[]),
      ]);
      setPrograms(catalog);
      setEnrollments(mine);
      setError(null);
    } catch {
      setError(t("programs.loadError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const latestByProgram = useMemo(() => {
    const map = new Map<string, ProgramEnrollment>();
    for (const e of enrollments) {
      if (!map.has(e.program_id)) map.set(e.program_id, e);
    }
    return map;
  }, [enrollments]);

  async function act(programId: string, action: () => Promise<ProgramEnrollment>, fallback: string) {
    setBusyId(programId);
    setError(null);
    setNotice(null);
    try {
      const result = await action();
      if (result.status === "active") {
        setNotice(t("programs.enrolledTemplates", { count: result.template_ids?.length ?? 0 }));
        onEnrolled?.();
      } else if (result.status === "completed") {
        setNotice(t("programs.completed"));
      } else {
        setNotice(t("programs.dropped"));
      }
      await load();
    } catch (e) {
      setError(e instanceof ApiError && e.message ? e.message : fallback);
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <div className="loading-wrap" style={{ minHeight: 160 }} role="status" aria-live="polite">
        <div className="spinner" />
        <p className="loading-text">{t("programs.loading")}</p>
      </div>
    );
  }

  return (
    <div className="card">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <CalendarRange size={18} color="var(--accent)" />
        <h3 style={{ fontSize: 16, fontWeight: 800, color: "var(--text-primary)", margin: 0 }}>{t("programs.title")}</h3>
      </div>
      <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "0 0 4px", lineHeight: 1.5 }}>{t("programs.intro")}</p>
      <p className="stat-meta" style={{ margin: "0 0 12px" }}>{t("programs.note")}</p>

      {error && <div className="form-error" role="alert" style={{ marginBottom: 12 }}><span>{error}</span></div>}
      {notice && <p className="stat-meta" role="status" style={{ margin: "0 0 12px", color: "var(--success)" }}>{notice}</p>}

      {programs.length === 0 ? (
        <p className="stat-meta" style={{ margin: 0 }}>{t("programs.empty")}</p>
      ) : (
        <div className="flex-col" style={{ gap: 12 }}>
          {programs.map((p) => {
            const enrollment = latestByProgram.get(p.id) ?? null;
            const status = enrollment?.status ?? p.enrollment_status ?? null;
            const weeks = [...new Set(p.days.map((d) => d.week_number))].sort((a, b) => a - b);
            const open = openId === p.id;
            return (
              <div key={p.id} className="workout-item" style={{ padding: "12px 14px", alignItems: "flex-start" }}>
                <div className="workout-info">
                  <div className="workout-title" style={{ fontSize: 15 }}>
                    {p.title}
                    {status === "active" && <span className="badge badge-done" style={{ marginLeft: 8 }}>{t("programs.enrolled")}</span>}
                    {status === "completed" && <span className="badge" style={{ marginLeft: 8 }}>{t("programs.completed")}</span>}
                  </div>
                  <div className="workout-meta">
                    <span>{p.level}</span>
                    <span>{t("programs.weeks", { count: p.weeks })}</span>
                    <span>{t("programs.sessionsPerWeek", { count: p.sessions_per_week })}</span>
                    {p.equipment && <span>{p.equipment}</span>}
                  </div>
                  {p.description && (
                    <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: "6px 0 0", lineHeight: 1.5 }}>{p.description}</p>
                  )}
                  {status === "active" && enrollment?.template_ids && (
                    <p className="stat-meta" style={{ margin: "6px 0 0" }}>
                      {t("programs.enrolledTemplates", { count: enrollment.template_ids.length })}
                    </p>
                  )}
                  {open && (
                    <div className="flex-col" style={{ gap: 10, marginTop: 10 }}>
                      {weeks.map((week) => (
                        <div key={week}>
                          <div className="stat-label" style={{ marginBottom: 6 }}>{t("programs.week", { week })}</div>
                          <div className="flex-col" style={{ gap: 6 }}>
                            {p.days.filter((d) => d.week_number === week).map((d) => (
                              <div key={d.id} style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.6 }}>
                                <strong style={{ color: "var(--text-primary)" }}>{d.title}</strong>
                                {" · "}{d.workout_type} · {t("programs.minutes", { count: d.duration_minutes })}
                                <div className="stat-meta">
                                  {d.exercises.map((ex) =>
                                    `${ex.name} ${ex.target_sets}×${ex.target_reps ?? ""}`).join(" · ")}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button" className="btn btn-secondary btn-sm"
                    disabled={busyId === p.id}
                    onClick={() => setOpenId(open ? null : p.id)}
                  >
                    {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    {open ? t("programs.hideDays") : t("programs.viewDays")}
                  </button>
                  {status !== "active" && (
                    <button
                      type="button" className="btn btn-sm"
                      disabled={busyId === p.id}
                      onClick={() => void act(p.id, () => enrollInProgram(p.id), t("programs.enrollError"))}
                    >
                      <Play size={14} /> {busyId === p.id ? t("programs.enrolling") : t("programs.enroll")}
                    </button>
                  )}
                  {status === "active" && (
                    <>
                      <button
                        type="button" className="btn btn-secondary btn-sm"
                        disabled={busyId === p.id}
                        onClick={() => void act(p.id, () => completeProgram(p.id), t("programs.completeError"))}
                      >
                        <Check size={14} /> {t("programs.markComplete")}
                      </button>
                      <button
                        type="button" className="btn btn-secondary btn-sm"
                        disabled={busyId === p.id}
                        onClick={() => void act(p.id, () => dropProgram(p.id), t("programs.dropError"))}
                      >
                        <X size={14} /> {t("programs.drop")}
                      </button>
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
