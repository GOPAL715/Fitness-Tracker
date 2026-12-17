import { useEffect, useState } from "react";
import { getNativeTodayTotals, type TodayTotals } from "./healthConnect";
import { isRunningInNativeShell } from "./nativeShell";

/**
 * Live "walking" totals for the Today screen (Android shell only).
 *
 * While the Today tab is open and visible, poll Health Connect's own today aggregate every few
 * seconds so the step count climbs as the user walks — no upload, no waiting for the 5-minute
 * foreground sync (which still pushes the same totals to the account). Paused while the app is
 * hidden; a pub/sub-free no-op on the web, on iOS, and in older shells without `readTodayTotals`.
 */
export const LIVE_TODAY_POLL_MS = 5_000;

export function subscribeLiveTodayTotals(
  onTotals: (totals: TodayTotals | null) => void,
  options: { intervalMs?: number } = {}
): () => void {
  if (!isRunningInNativeShell() || typeof document === "undefined") return () => {};
  const intervalMs = options.intervalMs ?? LIVE_TODAY_POLL_MS;
  let disposed = false;
  let inFlight = false;

  async function poll(): Promise<void> {
    if (disposed || inFlight || document.visibilityState === "hidden") return;
    inFlight = true;
    try {
      const totals = await getNativeTodayTotals();
      if (!disposed) onTotals(totals);
    } catch {
      // Silent: live totals are an enhancement; the last known value stays on screen.
    } finally {
      inFlight = false;
    }
  }

  const onVisibility = () => {
    if (document.visibilityState === "visible") void poll();
  };
  document.addEventListener("visibilitychange", onVisibility);
  const timer = setInterval(() => void poll(), intervalMs);
  void poll();

  return () => {
    disposed = true;
    document.removeEventListener("visibilitychange", onVisibility);
    clearInterval(timer);
  };
}

/** Latest live Health Connect today totals, or null when unavailable. */
export function useLiveTodayTotals(): TodayTotals | null {
  const [totals, setTotals] = useState<TodayTotals | null>(null);
  useEffect(() => subscribeLiveTodayTotals(setTotals), []);
  return totals;
}
