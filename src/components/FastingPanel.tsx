import { useEffect, useState } from "react";
import { Clock, Play, Square, Trash2 } from "lucide-react";
import { deleteFasting, endFasting, listFasting, startFasting, type FastingPeriod } from "../lib/api/fastingApi";
import { useLocale } from "../lib/i18n";

/** "12h 05m" style duration from a minute count (locale-neutral numbers). */
function durationText(totalMinutes: number): string {
  const mins = Math.max(0, Math.floor(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

const TARGET_PRESETS = [12, 14, 16, 18, 20, 24];

/**
 * Intermittent-fasting timer and history (V30). One running fast at a time;
 * elapsed time is derived from the server record so it survives reloads/devices.
 */
export function FastingPanel() {
  const { t } = useLocale();
  const [periods, setPeriods] = useState<FastingPeriod[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState(16);
  const [now, setNow] = useState(() => Date.now());

  async function load() {
    try {
      const data = await listFasting();
      setPeriods(Array.isArray(data) ? data : []);
      setError(null);
    } catch {
      setError(t("fasting.loadError"));
    }
  }

  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const active = periods?.find((p) => p.running) ?? null;
  const history = (periods ?? []).filter((p) => !p.running).slice(0, 5);

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      await load();
    } catch {
      setError(t("fasting.actionError"));
    } finally {
      setBusy(false);
    }
  }

  const elapsedMinutes = active
    ? Math.floor((now - new Date(active.started_at).getTime()) / 60000)
    : 0;
  const targetMinutes = active ? active.target_hours * 60 : 0;
  const pct = active && targetMinutes > 0 ? Math.min(100, Math.round((elapsedMinutes / targetMinutes) * 100)) : 0;

  return (
    <div className="card">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>
          <Clock size={17} color="var(--accent)" /> {t("fasting.title")}
        </span>
        {active && <span className="badge badge-done">{t("fasting.running")}</span>}
      </div>
      <p className="stat-meta" style={{ margin: "6px 0 12px", lineHeight: 1.55 }}>{t("fasting.intro")}</p>

      {error && <div className="form-error" role="alert" style={{ marginBottom: 12 }}><span>{error}</span></div>}

      {periods === null ? (
        <p className="stat-meta">{t("fasting.loading")}</p>
      ) : active ? (
        <div>
          <p style={{ margin: 0, fontSize: 14, color: "var(--text-body)" }}>
            {t("fasting.elapsed", { elapsed: durationText(elapsedMinutes), target: active.target_hours })}
            {elapsedMinutes < targetMinutes
              ? ` · ${t("fasting.remaining", { remaining: durationText(targetMinutes - elapsedMinutes) })}`
              : ` · ${t("fasting.targetMet")}`}
          </p>
          <div style={{ height: 8, borderRadius: 4, background: "color-mix(in srgb, var(--text-muted) 18%, transparent)", marginTop: 10, overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${pct}%`, background: "var(--accent)", transition: "width 0.4s ease" }} />
          </div>
          <button className="btn btn-secondary btn-sm" style={{ marginTop: 12 }} disabled={busy}
            onClick={() => void act(() => endFasting(active.id))}>
            <Square size={14} /> {t("fasting.end")}
          </button>
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className="stat-meta">{t("fasting.target")}</span>
          {TARGET_PRESETS.map((h) => (
            <button key={h} type="button" className={`chip ${target === h ? "chip-on" : ""}`} onClick={() => setTarget(h)}>
              {t("fasting.targetHours", { hours: h })}
            </button>
          ))}
          <button className="btn btn-sm" disabled={busy} onClick={() => void act(() => startFasting(target))}>
            <Play size={14} /> {t("fasting.start")}
          </button>
        </div>
      )}

      {history.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <h4 style={{ margin: "0 0 8px", fontSize: 13, color: "var(--text-secondary)" }}>{t("fasting.history")}</h4>
          {history.map((p) => (
            <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", borderTop: "1px solid color-mix(in srgb, var(--text-muted) 14%, transparent)" }}>
              <span style={{ flex: 1, fontSize: 13, color: "var(--text-body)" }}>
                {new Date(p.started_at).toLocaleDateString()} · {durationText(p.duration_minutes)} / {p.target_hours}h
                {p.duration_minutes >= p.target_hours * 60 ? ` · ${t("fasting.targetMet")}` : ""}
              </span>
              <button type="button" className="icon-btn" aria-label={t("fasting.deleteAria")} disabled={busy}
                onClick={() => void act(() => deleteFasting(p.id))}>
                <Trash2 size={14} color="var(--danger)" />
              </button>
            </div>
          ))}
        </div>
      )}
      {periods !== null && !active && history.length === 0 && (
        <p className="stat-meta" style={{ margin: "12px 0 0" }}>{t("fasting.empty")}</p>
      )}
    </div>
  );
}
