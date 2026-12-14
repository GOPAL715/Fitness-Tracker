import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../lib/auth";
import { todayISO } from "../../lib/utils";
import type { DailyMetric } from "../../lib/domain";
import { addWater, fetchAppData, needsOnboarding, EMPTY_APP_DATA, type AppData } from "./appData";
import { publishWidgetData } from "../../lib/widgetBridge";

export type UseAppData = AppData & {
  loading: boolean;
  /** True while a background refresh is in flight; the existing UI stays mounted. */
  refreshing: boolean;
  error: string | null;
  needsOnboarding: boolean;
  completeOnboarding: () => void;
  todayMetric: DailyMetric | null;
  /** The most recent 28 days, used by the readiness and insight calculations. */
  recent: DailyMetric[];
  /** Re-reads everything for the signed-in user. */
  reload: () => Promise<void>;
  logWater: (oz: number) => Promise<void>;
};

/**
 * Owns the application's loading lifecycle and the data every view renders.
 *
 * Loading, error and onboarding state all live together here because they are
 * driven by the same fetch, and separating them would spread one concern across
 * several files.
 */
export function useAppData(): UseAppData {
  const { user } = useAuth();

  const [data, setData] = useState<AppData>(EMPTY_APP_DATA);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasOnboarded, setHasOnboarded] = useState(true);
  const hasLoaded = useRef(false);

  const reload = useCallback(async () => {
    if (!user) return;
    // Only the first fetch owns the full-screen loading state. Every later save used to flip
    // loading back on, unmounting the active view (and any open modal) on every successful save.
    if (hasLoaded.current) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const next = await fetchAppData(user.id);
      setData(next);
      setHasOnboarded(!needsOnboarding(next.profile));
      // Refresh the Android home-screen widget (no-op outside the native shell).
      const today = todayISO();
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      void publishWidgetData({
        stepsToday: next.metrics.find((m) => m.metric_date === today)?.steps ?? 0,
        activeDaysThisWeek: next.metrics.filter((m) => m.metric_date >= weekAgo && (m.steps ?? 0) > 0).length,
        workoutToday: next.sessions.some((s) => s.completed && ((s as { session_date?: string }).session_date?.slice(0, 10) === today)),
      }).catch(() => {});
    } catch {
      setError("AI FitTrack could not load your data. Check your connection and try again.");
    } finally {
      setLoading(false);
      setRefreshing(false);
      hasLoaded.current = true;
    }
  }, [user]);

  useEffect(() => {
    reload();
  }, [reload]);

  const todayMetric = useMemo(
    () => data.metrics.find((m) => m.metric_date === todayISO()) ?? null,
    [data.metrics]
  );
  const recent = useMemo(() => data.metrics.slice(0, 28), [data.metrics]);

  const logWater = useCallback(
    async (oz: number) => {
      if (!user) return;
      await addWater(user.id, todayMetric, oz);
      await reload();
    },
    [user, todayMetric, reload]
  );

  return {
    ...data,
    loading,
    refreshing,
    error,
    needsOnboarding: !hasOnboarded,
    completeOnboarding: () => setHasOnboarded(true),
    todayMetric,
    recent,
    reload,
    logWater,
  };
}


