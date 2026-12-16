import { apiClient, json } from "./api/apiClient";
import { detectNativePlatform, isRunningInNativeShell } from "./nativeShell";

/**
 * In-shell Health Connect / HealthKit sync: asks the native bridge
 * (`FitTrackHealth`, Android Kotlin plugin / iOS HealthKit plugin) for the last
 * 30 days of the four ingest record types and uploads them through the existing
 * server ingest contract (`POST /health/devices/{id}/records`), reusing the
 * changes-token delta flow. On the web, or when the plugin is absent, this is a
 * no-op result so callers can offer the button unconditionally in native shells.
 */
type FitTrackHealthPlugin = {
  available: () => Promise<{ available: boolean; granted: boolean }>;
  requestHealthPermissions: () => Promise<{ granted: boolean }>;
  readLast30Days: () => Promise<{ records: unknown[]; deletedIds: string[]; timezone: string; nextToken: string }>;
  confirmSynced: (args: { token: string }) => Promise<unknown>;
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
  return { sent, deleted: deletedIds.length };
}
