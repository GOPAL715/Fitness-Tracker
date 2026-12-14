import { useEffect, useRef, useState } from "react";
import { MapPin, Pause, Play, Save, Trash2, X } from "lucide-react";
import { createActivity, deleteActivity, getActivity, listActivities, type ActivitySummary, type ActivityTrack } from "../lib/api/activityApi";
import { filterAccuratePoints, paceMinPerKm, routePolyline, trackDistanceMeters, type TrackPoint } from "../lib/geo";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

const TYPES = ["run", "walk", "cycle", "hike", "other"] as const;
type ActivityType = (typeof TYPES)[number];

const TYPE_KEYS: Record<ActivityType, TranslationKey> = {
  run: "workouts.typeRunning",
  walk: "workouts.typeWalking",
  cycle: "workouts.typeCycling",
  hike: "outdoor.typeHike",
  other: "outdoor.typeOther",
};

function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Browser-GPS outdoor recorder (run/walk/cycle/hike) with server-stored tracks.
 * Distance is recomputed server-side from the raw points; this panel only shows
 * the same haversine maths live. Accuracy >65 m fixes are dropped so jitter at
 * the start line does not fabricate distance.
 */
export function OutdoorPanel() {
  const { t } = useLocale();
  const [activities, setActivities] = useState<ActivitySummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activityType, setActivityType] = useState<ActivityType>("run");
  const [recording, setRecording] = useState(false);
  const [points, setPoints] = useState<TrackPoint[]>([]);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [route, setRoute] = useState<ActivityTrack | null>(null);
  const watchId = useRef<number | null>(null);
  const supported = typeof navigator !== "undefined" && "geolocation" in navigator;

  async function load() {
    try {
      const data = await listActivities();
      setActivities(Array.isArray(data) ? data : []);
    } catch {
      setError(t("outdoor.loadError"));
    }
  }

  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      if (startedAt !== null) setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => clearInterval(timer);
  }, [recording, startedAt]);

  useEffect(() => () => {
    if (watchId.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId.current);
    }
  }, []);

  function stopWatch() {
    if (watchId.current !== null) {
      navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
    }
  }

  function startRecording() {
    if (!supported) {
      setError(t("outdoor.unsupported"));
      return;
    }
    setError(null);
    setPoints([]);
    setElapsed(0);
    const start = Date.now();
    setStartedAt(start);
    setRecording(true);
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        const fix = { lat: pos.coords.latitude, lng: pos.coords.longitude, t: Math.floor(pos.timestamp / 1000), accuracy: pos.coords.accuracy };
        setPoints((prev) => {
          const next = filterAccuratePoints([...prev, fix]);
          return next.length > 5000 ? next.slice(next.length - 5000) : next;
        });
      },
      (err) => {
        setError(err.code === err.PERMISSION_DENIED ? t("outdoor.errorDenied")
          : err.code === err.TIMEOUT ? t("outdoor.errorTimeout") : t("outdoor.errorUnavailable"));
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
  }

  function pauseRecording() {
    stopWatch();
    setRecording(false);
  }

  function discard() {
    stopWatch();
    setRecording(false);
    setPoints([]);
    setStartedAt(null);
    setElapsed(0);
    setError(null);
  }

  async function save() {
    if (startedAt === null) return;
    if (points.length < 2) {
      setError(t("outdoor.needPoints"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createActivity({
        activity_type: activityType,
        started_at: new Date(startedAt).toISOString(),
        ended_at: new Date().toISOString(),
        points,
      });
      discard();
      await load();
    } catch {
      setError(t("outdoor.saveError"));
    } finally {
      setSaving(false);
    }
  }

  async function toggleRoute(summary: ActivitySummary) {
    if (expanded === summary.id) {
      setExpanded(null);
      setRoute(null);
      return;
    }
    try {
      setRoute(await getActivity(summary.id));
      setExpanded(summary.id);
    } catch {
      setError(t("outdoor.loadError"));
    }
  }

  async function remove(id: string) {
    try {
      await deleteActivity(id);
      if (expanded === id) { setExpanded(null); setRoute(null); }
      await load();
    } catch {
      setError(t("outdoor.saveError"));
    }
  }

  const liveDistance = trackDistanceMeters(points);
  const pace = paceMinPerKm(liveDistance, elapsed);

  return (
    <div className="card">
      <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>
        <MapPin size={17} color="var(--accent)" /> {t("outdoor.title")}
      </span>
      <p className="stat-meta" style={{ margin: "6px 0 12px", lineHeight: 1.55 }}>{t("outdoor.intro")}</p>

      {error && <div className="form-error" role="alert" style={{ marginBottom: 12 }}><span>{error}</span></div>}
      {!supported && <p className="stat-meta" role="status">{t("outdoor.unsupported")}</p>}

      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <select className="form-select" style={{ width: "auto" }} value={activityType}
          onChange={(e) => setActivityType(e.target.value as ActivityType)} disabled={recording || points.length > 0}
          aria-label={t("outdoor.typeLabel")}>
          {TYPES.map((value) => <option key={value} value={value}>{t(TYPE_KEYS[value])}</option>)}
        </select>
        {!recording && points.length === 0 && (
          <button className="btn btn-sm" onClick={startRecording} disabled={!supported}>
            <Play size={14} /> {t("outdoor.start")}
          </button>
        )}
        {recording && (
          <>
            <button className="btn btn-secondary btn-sm" onClick={pauseRecording}>
              <Pause size={14} /> {t("outdoor.pause")}
            </button>
            <button className="btn btn-sm" onClick={() => { pauseRecording(); void save(); }} disabled={saving || points.length < 2}>
              <Save size={14} /> {saving ? t("common.saving") : t("outdoor.stopSave")}
            </button>
          </>
        )}
        {!recording && points.length > 0 && (
          <>
            <button className="btn btn-secondary btn-sm" onClick={startRecording}>
              <Play size={14} /> {t("outdoor.resume")}
            </button>
            <button className="btn btn-sm" onClick={() => void save()} disabled={saving}>
              <Save size={14} /> {saving ? t("common.saving") : t("outdoor.stopSave")}
            </button>
            <button className="btn btn-secondary btn-sm" onClick={discard}>
              <X size={14} /> {t("outdoor.discard")}
            </button>
          </>
        )}
      </div>

      {(recording || points.length > 0) && (
        <p style={{ margin: "12px 0 0", fontSize: 14, color: "var(--text-body)" }}>
          {t("outdoor.distanceKm", { km: (liveDistance / 1000).toFixed(2) })}
          {" · "}{t("outdoor.elapsed", { time: mmss(elapsed) })}
          {pace !== null && <> · {t("outdoor.pace", { pace: `${Math.floor(pace)}:${String(Math.round((pace - Math.floor(pace)) * 60)).padStart(2, "0")}` })}</>}
          {" · "}{t("outdoor.points", { count: points.length })}
        </p>
      )}

      {activities !== null && activities.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <h4 style={{ margin: "0 0 8px", fontSize: 13, color: "var(--text-secondary)" }}>{t("outdoor.recent")}</h4>
          {activities.slice(0, 5).map((a) => {
            const aPace = paceMinPerKm(a.distance_m, a.duration_seconds);
            const aTypeKey = TYPE_KEYS[a.activity_type as ActivityType];
            return (
              <div key={a.id} style={{ padding: "8px 0", borderTop: "1px solid color-mix(in srgb, var(--text-muted) 14%, transparent)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ flex: 1, fontSize: 13, color: "var(--text-body)" }}>
                    {aTypeKey ? t(aTypeKey) : a.activity_type} · {new Date(a.started_at).toLocaleDateString()} ·{" "}
                    {(a.distance_m / 1000).toFixed(2)} km · {mmss(a.duration_seconds)}
                    {aPace !== null && ` · ${Math.floor(aPace)}:${String(Math.round((aPace - Math.floor(aPace)) * 60)).padStart(2, "0")} /km`}
                  </span>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void toggleRoute(a)}>
                    {expanded === a.id ? t("outdoor.hideRoute") : t("outdoor.showRoute")}
                  </button>
                  <button type="button" className="icon-btn" aria-label={t("outdoor.deleteAria")} onClick={() => void remove(a.id)}>
                    <Trash2 size={14} color="var(--danger)" />
                  </button>
                </div>
                {expanded === a.id && route && route.points.length >= 2 && (
                  <svg viewBox="0 0 560 180" style={{ width: "100%", marginTop: 8, background: "color-mix(in srgb, var(--text-muted) 8%, transparent)", borderRadius: 8 }} role="img" aria-label={t("outdoor.routeAria")}>
                    <polyline points={routePolyline(route.points, 560, 180)} fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
                  </svg>
                )}
              </div>
            );
          })}
        </div>
      )}
      {activities !== null && activities.length === 0 && points.length === 0 && (
        <p className="stat-meta" style={{ margin: "12px 0 0" }}>{t("outdoor.empty")}</p>
      )}
    </div>
  );
}
