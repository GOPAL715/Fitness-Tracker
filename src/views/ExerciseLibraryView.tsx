import { useEffect, useMemo, useRef, useState } from "react";
import { Search, Dumbbell, Info, Play, Plus } from "lucide-react";
import { MUSCLE_GROUPS, type Exercise } from "../lib/types";
import { EmptyState, Modal, SectionHeader } from "../components/ui";
import { MuscleMap } from "../components/MuscleMap";
import { bestOneRepMax, type SessionWithDetail } from "../lib/workoutMetrics";
import { formatDate } from "../lib/utils";
import type { PersonalRecord } from "../lib/domain";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

type Props = {
  exercises: Exercise[];
  /** Logged sessions, used for the per-exercise history in the detail view when wired. */
  sessions?: SessionWithDetail[];
  /** Derived personal records (by exercise name), shown in the detail view when wired. */
  records?: PersonalRecord[];
  /** Opens the session logger pre-filled with this exercise, when the host wires it. */
  onLogExercise?: (exercise: Exercise) => void;
  /** Templates the exercise can be added to, when the host wires the action. */
  templates?: ReadonlyArray<{ id: string; name: string }>;
  /** Appends the exercise to a template; throw/reject to surface an inline error. */
  onAddToTemplate?: (templateId: string, exercise: Exercise) => Promise<void> | void;
  /** Opens the weekly-plan form pre-filled from this exercise, when the host wires it. */
  onAddToPlan?: (exercise: Exercise) => void;
};

/**
 * Poster/still URLs for a vendored animation, by the naming convention the assets ship under
 * (public/exercises/<slug>.webm with <slug>.jpg = start frame, <slug>-end.jpg = end frame).
 * Non-vendored media URLs get no derived stills.
 */
function localAnimationStills(videoUrl: string | null | undefined): { poster: string; end: string } | null {
  if (!videoUrl || !videoUrl.startsWith("/exercises/") || !videoUrl.endsWith(".webm")) return null;
  const base = videoUrl.slice(0, -".webm".length);
  return { poster: `${base}.jpg`, end: `${base}-end.jpg` };
}

/** Respect the OS motion preference: catalogued loops must not autoplay for these users. */
function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const difficultyTone: Record<string, string> = {
  Beginner: "var(--success)",
  Intermediate: "var(--warning)",
  Advanced: "var(--danger)",
};

export function ExerciseLibraryView({ exercises, sessions, records, onLogExercise, templates, onAddToTemplate, onAddToPlan }: Props) {
  const { t } = useLocale();
  const difficultyLabel = (d: string) =>
    t(({ Beginner: "library.diffBeginner", Intermediate: "library.diffIntermediate", Advanced: "library.diffAdvanced" })[d] as TranslationKey | undefined ?? (d as TranslationKey), {});
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("All");
  const [equipment, setEquipment] = useState("All");
  const [selected, setSelected] = useState<Exercise | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playRate, setPlayRate] = useState(1);

  const [addingToTemplate, setAddingToTemplate] = useState(false);
  const [addTemplateError, setAddTemplateError] = useState<string | null>(null);
  const [addedToTemplate, setAddedToTemplate] = useState<string | null>(null);

  // Slow-motion is a per-exercise viewing aid, not a preference to carry across selections.
  useEffect(() => {
    setPlayRate(1);
    setAddingToTemplate(false);
    setAddTemplateError(null);
    setAddedToTemplate(null);
  }, [selected?.id]);

  // Personal history for the selected exercise, derived from the hydrated sessions the
  // host already loaded: how often it was logged, when last, and the best estimated 1RM
  // across its completed sets (the same Epley figure the logger and PRs use).
  const history = useMemo(() => {
    if (!selected || !sessions) return null;
    const containing = sessions.filter((s) =>
      (s.exercises ?? []).some((e) => e.exercise_id === selected.id)
    );
    if (containing.length === 0) return { count: 0, lastDate: null as string | null, bestOrm: null as number | null };
    const sets = containing.flatMap((s) =>
      s.exercises.flatMap((e) => (e.exercise_id === selected.id ? e.sets : []))
    );
    const dates = containing
      .map((s) => (s.started_at ?? "").slice(0, 10))
      .filter((d) => d.length === 10)
      .sort();
    return {
      count: containing.length,
      lastDate: dates[dates.length - 1] ?? null,
      bestOrm: bestOneRepMax(sets),
    };
  }, [sessions, selected]);

  async function addToTemplate(templateId: string, templateName: string) {
    if (!selected || !onAddToTemplate) return;
    setAddTemplateError(null);
    try {
      await onAddToTemplate(templateId, selected);
      setAddedToTemplate(templateName);
    } catch {
      setAddTemplateError(t("library.addError"));
    }
  }
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playRate;
  }, [playRate, selected]);

  const equipmentOptions = useMemo(
    () => Array.from(new Set(exercises.map((e) => e.equipment))).sort(),
    [exercises]
  );

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return exercises.filter((e) => {
      if (group !== "All" && e.muscle_group !== group) return false;
      if (equipment !== "All" && e.equipment !== equipment) return false;
      if (!needle) return true;
      return (
        e.name.toLowerCase().includes(needle) ||
        e.muscle_group.toLowerCase().includes(needle) ||
        e.equipment.toLowerCase().includes(needle) ||
        e.secondary_muscles.some((m) => m.toLowerCase().includes(needle))
      );
    });
  }, [exercises, search, group, equipment]);

  const grouped = useMemo(() => {
    const map = new Map<string, Exercise[]>();
    for (const e of filtered) {
      const list = map.get(e.muscle_group) ?? [];
      list.push(e);
      map.set(e.muscle_group, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered]);

  return (
    <div className="flex-col">
      <SectionHeader headingLevel={2} title={t("library.title")} subtitle={t("library.subtitle", { count: exercises.length })} />

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <div style={{ position: "relative", flex: 1, minWidth: 220 }}>
          <Search size={16} color="var(--text-faint)" style={{ position: "absolute", left: 12, top: 12 }} />
          <input
            className="form-input"
            style={{ paddingLeft: 36 }}
            placeholder={t("library.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={t("library.searchAria")}
          />
        </div>
        <select className="form-select" style={{ width: "auto" }} value={group} onChange={(e) => setGroup(e.target.value)} aria-label={t("library.filterMuscle")}>
          <option value="All">{t("library.allMuscles")}</option>
          {MUSCLE_GROUPS.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <select className="form-select" style={{ width: "auto" }} value={equipment} onChange={(e) => setEquipment(e.target.value)} aria-label={t("library.filterEquipment")}>
          <option value="All">{t("library.allEquipment")}</option>
          {equipmentOptions.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Search size={28} color="var(--text-faint)" />}
            title={t("library.noMatchTitle")}
            message={t("library.noMatchMsg")}
          />
        </div>
      ) : (
        grouped.map(([muscle, list]) => (
          <div key={muscle}>
            <h3 style={{ fontSize: 15, fontWeight: 700, color: "var(--text-secondary)", margin: "0 0 12px" }}>
              {muscle} <span style={{ color: "var(--text-faintest)", fontWeight: 600 }}>· {list.length}</span>
            </h3>
            <div className="grid-3">
              {list.map((e) => (
                <button
                  key={e.id}
                  className="card exercise-card"
                  onClick={() => setSelected(e)}
                  style={{ textAlign: "left", cursor: "pointer" }}
                >
                  {localAnimationStills(e.video_url) && (
                    <img
                      loading="lazy"
                      src={localAnimationStills(e.video_url)!.poster}
                      alt=""
                      style={{ width: "100%", height: 92, objectFit: "cover", borderRadius: 8, marginBottom: 10, display: "block" }}
                    />
                  )}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                    <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{e.name}</span>
                    <div className="stat-icon" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent)", width: 30, height: 30 }}>
                      <Dumbbell size={15} />
                    </div>
                  </div>
                  <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "8px 0 10px", lineHeight: 1.5 }}>{e.description}</p>
                  <div className="workout-meta">
                    <span>{e.equipment}</span>
                    <span style={{ color: difficultyTone[e.difficulty] ?? "var(--text-muted)", fontWeight: 600 }}>{difficultyLabel(e.difficulty)}</span>
                    {e.is_compound && <span>{t("library.compound")}</span>}
                  </div>
                </button>
              ))}
            </div>
          </div>
        ))
      )}

      {selected && (
        <Modal title={selected.name} onClose={() => setSelected(null)}>
          <div className="flex-col" style={{ gap: 16 }}>
            <div className="workout-meta">
              <span className="badge badge-moderate">{selected.muscle_group}</span>
              <span>{selected.equipment}</span>
              <span style={{ color: difficultyTone[selected.difficulty] ?? "var(--text-muted)", fontWeight: 600 }}>{difficultyLabel(selected.difficulty)}</span>
              {selected.is_compound && <span className="badge badge-done">{t("library.compound")}</span>}
            </div>

            {selected.video_url && (
              <div>
                <div className="stat-label" style={{ marginBottom: 6 }}>{t("library.demo")}</div>
                {/.(mp4|webm|mov)(\?|$)/i.test(selected.video_url) ? (
                  <>
                    {/* Catalogued demos are looping animations: autoplay muted (the standard
                        recipe browsers allow) unless the user prefers reduced motion, with
                        native controls left available to pause/inspect either way. */}
                    <video
                      ref={videoRef}
                      autoPlay={!prefersReducedMotion()}
                      muted
                      loop
                      playsInline
                      controls
                      preload="metadata"
                      poster={localAnimationStills(selected.video_url)?.poster}
                      src={selected.video_url}
                      style={{ width: "100%", maxHeight: 420, objectFit: "contain", background: "#000", borderRadius: 10, display: "block", margin: "0 auto" }}
                    />
                    <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                      <button
                        type="button"
                        className={playRate === 0.5 ? "btn btn-sm" : "btn btn-secondary btn-sm"}
                        aria-pressed={playRate === 0.5}
                        onClick={() => setPlayRate(0.5)}
                      >
                        {t("library.slowMotion")}
                      </button>
                      <button
                        type="button"
                        className={playRate === 1 ? "btn btn-sm" : "btn btn-secondary btn-sm"}
                        aria-pressed={playRate === 1}
                        onClick={() => setPlayRate(1)}
                      >
                        {t("library.normalSpeed")}
                      </button>
                    </div>
                  </>
                ) : (
                  <img loading="lazy" src={selected.video_url} alt={t("library.demoAlt", { name: selected.name })} style={{ width: "100%", borderRadius: 10 }} />
                )}
                {localAnimationStills(selected.video_url) && (
                  <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    <figure style={{ flex: 1, margin: 0 }}>
                      <img loading="lazy" src={localAnimationStills(selected.video_url)!.poster} alt={t("library.startPositionAlt", { name: selected.name })} style={{ width: "100%", borderRadius: 8, display: "block" }} />
                      <figcaption style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 4 }}>{t("library.startPosition")}</figcaption>
                    </figure>
                    <figure style={{ flex: 1, margin: 0 }}>
                      <img loading="lazy" src={localAnimationStills(selected.video_url)!.end} alt={t("library.endPositionAlt", { name: selected.name })} style={{ width: "100%", borderRadius: 8, display: "block" }} />
                      <figcaption style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 4 }}>{t("library.endPosition")}</figcaption>
                    </figure>
                  </div>
                )}
                <p style={{ fontSize: 11, color: "var(--text-faint)", margin: "6px 0 0", lineHeight: 1.5 }}>
                  {t("library.mediaCredit")}
                </p>
              </div>
            )}

            <div>
              <div className="stat-label" style={{ marginBottom: 6 }}>{t("library.muscleMap")}</div>
              <MuscleMap exercise={selected} />
            </div>

            {(history || records?.some((r) => r.exercise === selected.name)) && (
              <div>
                <div className="stat-label" style={{ marginBottom: 6 }}>{t("library.yourHistory")}</div>
                {history && history.count === 0 && !records?.some((r) => r.exercise === selected.name) ? (
                  <p style={{ fontSize: 13, color: "var(--text-muted)", margin: 0, lineHeight: 1.6 }}>
                    {t("library.notLoggedYet")}
                  </p>
                ) : history && history.count > 0 ? (
                  <div className="workout-meta">
                    <span>{t(history.count === 1 ? "library.sessionsLoggedOne" : "library.sessionsLogged", { count: history.count })}</span>
                    {history.lastDate && <span>{t("library.lastPerformed", { date: formatDate(history.lastDate) })}</span>}
                    {history.bestOrm !== null && <span>{t("library.bestEst1rm", { value: history.bestOrm })}</span>}
                  </div>
                ) : null}
                {records?.filter((r) => r.exercise === selected.name).map((pr) => (
                  <p key={pr.id} style={{ fontSize: 13, color: "var(--text-secondary)", margin: "8px 0 0", lineHeight: 1.6 }}>
                    {t("library.personalRecord")} <strong style={{ color: "var(--text-primary)" }}>{pr.record_value} {pr.unit}</strong>
                    {pr.achieved_date ? ` · ${formatDate(pr.achieved_date)}` : ""}
                  </p>
                ))}
              </div>
            )}

            <div>
              <div className="stat-label" style={{ marginBottom: 6 }}>{t("library.howTo")}</div>
              <p style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6, margin: 0 }}>
                {selected.instructions || t("library.noInstructions")}
              </p>
            </div>

            {selected.secondary_muscles.length > 0 && (
              <div>
                <div className="stat-label" style={{ marginBottom: 6 }}>{t("library.alsoWorks")}</div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {selected.secondary_muscles.map((m) => <span key={m} className="badge badge-pending">{m}</span>)}
                </div>
              </div>
            )}

            {selected.description && (
              <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                <Info size={15} color="var(--text-faint)" style={{ marginTop: 2, flexShrink: 0 }} />
                <p style={{ fontSize: 13, color: "var(--text-muted)", margin: 0, lineHeight: 1.55 }}>{selected.description}</p>
              </div>
            )}

            {onAddToTemplate && templates && templates.length > 0 && (
              <div>
                <div className="stat-label" style={{ marginBottom: 6 }}>{t("library.addToTemplate")}</div>
                {addTemplateError && <div className="form-error" role="alert"><span>{addTemplateError}</span></div>}
                {addedToTemplate ? (
                  <p style={{ fontSize: 13, color: "var(--success)", margin: 0 }}>{t("library.addedTo", { name: addedToTemplate })}</p>
                ) : addingToTemplate ? (
                  <div className="flex-col" style={{ gap: 8 }}>
                    {templates.map((t) => (
                      <button key={t.id} type="button" className="btn btn-secondary btn-sm" style={{ justifyContent: "flex-start" }} onClick={() => void addToTemplate(t.id, t.name)}>
                        {t.name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAddingToTemplate(true)}>
                    {t("library.chooseTemplate")}
                  </button>
                )}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button className="btn btn-secondary" onClick={() => setSelected(null)}>{t("library.close")}</button>
              {onAddToPlan && (
                <button
                  className="btn btn-secondary"
                  onClick={() => { onAddToPlan(selected); setSelected(null); }}
                >
                  <Plus size={14} /> {t("library.addToPlan")}
                </button>
              )}
              {onLogExercise && (
                <button
                  className="btn"
                  onClick={() => { onLogExercise(selected); setSelected(null); }}
                >
                  <Play size={14} /> {t("library.logExercise")}
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default ExerciseLibraryView;


