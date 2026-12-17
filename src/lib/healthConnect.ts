import { API_BASE_URL, apiClient, getAccessToken, json } from "./api/apiClient";
import { detectNativePlatform, isRunningInNativeShell } from "./nativeShell";

/**
 * In-shell Health Connect / HealthKit sync: asks the native bridge
 * (`FitTrackHealth`, Android Kotlin plugin / iOS HealthKit plugin) for the last
 * 30 days of the four ingest record types and uploads them through the existing
 * server ingest contract (`POST /health/devices/{id}/records`), reusing the
 * changes-token delta flow. On the web, or when the plugin is absent, this is a
 * no-op result so callers can offer the button unconditionally in native shells.
 *
 * The Android bridge also exposes the automatic background sync hooks
 * (`enableBackgroundSync` / `backgroundSyncStatus`): the native WorkManager worker
 * uploads the same idempotent per-day records about once an hour without the app
 * being open. Those methods are optional so iOS / older shells keep working.
 */
type FitTrackHealthPlugin = {
  available: () => Promise<{ available: boolean; granted: boolean }>;
  requestHealthPermissions: () => Promise<{ granted: boolean }>;
  readLast30Days: () => Promise<{ records: unknown[]; deletedIds: string[]; timezone: string; nextToken: string }>;
  confirmSynced: (args: { token: string }) => Promise<unknown>;
  enableBackgroundSync?: (args: { baseUrl: string; deviceId: string }) => Promise<{ enabled?: boolean; lastSyncAt?: number }>;
  disableBackgroundSync?: () => Promise<unknown>;
  backgroundSyncStatus?: () => Promise<{ enabled?: boolean; lastSyncAt?: number; lastSyncSent?: number; lastSyncStatus?: string }>;
  readTodayTotals?: () => Promise<{
    available?: boolean;
    granted?: boolean;
    date?: string;
    timezone?: string;
    steps?: number;
    activeCalories?: number;
  }>;
};

function plugin(): FitTrackHealthPlugin | null {
  if (!isRunningInNativeShell()) return null;
  const capacitor = (globalThis as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
  return (capacitor?.Plugins?.FitTrackHealth as FitTrackHealthPlugin | undefined) ?? null;
}

const DEVICE_ID_KEY = "fittrack_health_device_id";
const BATCH_SIZE = 450;

async function ensureDeviceId(platform: string): Promise<string> {
  const stored = window.localStorage.getItem(DEVICE_ID_KEY);
  if (stored) return stored;
  const device = await apiClient<{ id: string }>("/health/devices", {
    method: "POST",
    ...json({
      device_name: platform === "ios" ? "iPhone HealthKit (in-app)" : "Android Health Connect (in-app)",
      provider: "health-connect",
      device_type: "phone",
      external_device_id: `${platform}-shell`,
    }),
  });
  window.localStorage.setItem(DEVICE_ID_KEY, device.id);
  return device.id;
}

export type HealthSyncResult = { sent: number; deleted: number; unavailable?: boolean; denied?: boolean };

/**
 * Arms the native background worker (Android only): it reuses the registered device and the
 * session mirrored into the native token broker. Returns false on the web, on iOS, or before a
 * device registration + sign-in exist.
 */
export async function enableNativeBackgroundSync(): Promise<boolean> {
  const bridge = plugin();
  if (!bridge?.enableBackgroundSync) return false;
  const deviceId = window.localStorage.getItem(DEVICE_ID_KEY);
  if (!deviceId || !getAccessToken()) return false;
  try {
    const result = await bridge.enableBackgroundSync({ baseUrl: API_BASE_URL, deviceId });
    return result?.enabled === true;
  } catch {
    return false;
  }
}

export type BackgroundSyncStatus = { enabled: boolean; lastSyncAt: number; lastSyncSent: number; lastSyncStatus: string | null };

/** Last automatic background pass reported by the native worker, or null when unsupported. */
export async function getNativeBackgroundSyncStatus(): Promise<BackgroundSyncStatus | null> {
  const bridge = plugin();
  if (!bridge?.backgroundSyncStatus) return null;
  try {
    const status = await bridge.backgroundSyncStatus();
    return {
      enabled: status?.enabled === true,
      lastSyncAt: Number(status?.lastSyncAt) || 0,
      lastSyncSent: Number(status?.lastSyncSent) || 0,
      lastSyncStatus: typeof status?.lastSyncStatus === "string" ? status.lastSyncStatus : null,
    };
  } catch {
    return null;
  }
}

/**
 * Today's running totals read straight from Health Connect (native bridge, Android only).
 * `null` means unsupported (web/iOS/older shell), permission not granted, or the read failed;
 * `steps` / `activeCalories` are `null` when Health Connect returned no total for that metric
 * (never coerced to zero). No network call, no upload: the periodic sync handles the account.
 */
export type TodayTotals = { steps: number | null; activeCalories: number | null; date: string };

export async function getNativeTodayTotals(): Promise<TodayTotals | null> {
  const bridge = plugin();
  if (!bridge?.readTodayTotals) return null;
  try {
    const result = await bridge.readTodayTotals();
    if (!result?.granted || !result.date) return null;
    const finite = (value: unknown): number | null =>
      typeof value === "number" && Number.isFinite(value) ? value : null;
    return {
      steps: finite(result.steps),
      activeCalories: finite(result.activeCalories),
      date: result.date,
    };
  } catch {
    return null;
  }
}

export async function syncHealthConnect(): Promise<HealthSyncResult> {
  const bridge = plugin();
  if (!bridge) return { sent: 0, deleted: 0, unavailable: true };
  const availability = await bridge.available();
  if (!availability.available) return { sent: 0, deleted: 0, unavailable: true };
  if (!availability.granted) {
    const permission = await bridge.requestHealthPermissions();
    if (!permission.granted) return { sent: 0, deleted: 0, denied: true };
  // (empty-result token confirmation happens below, after the read)
  }
  const data = await bridge.readLast30Days();
  const records = data.records ?? [];
  const deletedIds = data.deletedIds ?? [];
  if (records.length === 0 && deletedIds.length === 0) {
    // Persist the changes token even on an empty read: otherwise the next sync
    // mints a brand-new token and misses everything written in between (the
    // physical-smoke step-sync bug). The read succeeded, so consuming is safe.
    if (data.nextToken) {
      await bridge.confirmSynced({ token: data.nextToken }).catch(() => {});
    }
    void enableNativeBackgroundSync();
    return { sent: 0, deleted: 0 };
  }

  const deviceId = await ensureDeviceId(detectNativePlatform());
  let sent = 0;
  for (let i = 0; i < records.length || i === 0; i += BATCH_SIZE) {
    const chunk = records.slice(i, i + BATCH_SIZE);
    await apiClient(`/health/devices/${deviceId}/records`, {
      method: "POST",
      ...json({
        records: chunk,
        deleted_record_ids: sent === 0 ? deletedIds : [],
        permission_status: "granted",
        timezone: data.timezone,
      }),
    });
    sent += chunk.length;
    if (i + BATCH_SIZE >= records.length) break;
  }
  if (data.nextToken) {
    await bridge.confirmSynced({ token: data.nextToken }).catch(() => {});
  }
  // Keep the native periodic worker armed (and its device id in sync) after every good upload.
  void enableNativeBackgroundSync();
  return { sent, deleted: deletedIds.length };
}
