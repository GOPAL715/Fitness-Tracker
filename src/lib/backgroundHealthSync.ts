import { adoptNativeAuthState, getAccessToken } from "./api/apiClient";
import { enableNativeBackgroundSync, syncHealthConnect } from "./healthConnect";
import { isRunningInNativeShell } from "./nativeShell";

/**
 * Automatic Health Connect sync for the open app (Android shell).
 *
 * The native WorkManager worker (BackgroundSyncWorker.kt) keeps the account fresh while the app
 * is closed. This foreground pass complements it: it runs once when the app has finished loading,
 * whenever the app returns to the foreground, and on a slow timer while it stays open, so steps
 * walked with the app on screen show up without anyone tapping the Sync button. Failures are
 * silent — the manual button in Profile still surfaces errors explicitly.
 */

/** While the app stays open and visible, re-check Health Connect this often. */
export const FOREGROUND_SYNC_INTERVAL_MS = 5 * 60_000;
/** Skip a resume-triggered pass when any pass ran this recently (e.g. app switch back and forth). */
const MIN_GAP_MS = 60_000;

export function installForegroundHealthSync(onSynced: () => void, options: { intervalMs?: number } = {}): () => void {
  if (!isRunningInNativeShell() || typeof document === "undefined") return () => {};
  const intervalMs = options.intervalMs ?? FOREGROUND_SYNC_INTERVAL_MS;
  let disposed = false;
  let running = false;
  let lastAttempt = 0;

  async function run(): Promise<void> {
    if (disposed || running || document.visibilityState === "hidden") return;
    const now = Date.now();
    if (now - lastAttempt < MIN_GAP_MS) return;
    lastAttempt = now;
    running = true;
    try {
      // Adopt anything the background worker rotated while the app was away before any fetch.
      await adoptNativeAuthState();
      if (!getAccessToken()) return;
      await enableNativeBackgroundSync();
      const result = await syncHealthConnect();
      if (!disposed && !result.unavailable && !result.denied) onSynced();
    } catch {
      // Silent by design: automatic sync must never interrupt the user with an error.
    } finally {
      running = false;
    }
  }

  const onVisibility = () => {
    if (document.visibilityState === "visible") void run();
  };
  document.addEventListener("visibilitychange", onVisibility);
  const timer = setInterval(() => void run(), intervalMs);
  void run();

  return () => {
    disposed = true;
    document.removeEventListener("visibilitychange", onVisibility);
    clearInterval(timer);
  };
}
