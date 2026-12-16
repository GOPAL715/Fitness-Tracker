// @vitest-environment jsdom
/**
 * In-shell Health Connect sync (web side): plugin absence/availability short-circuits,
 * permission flow, device registration + chunked ingest posts, token confirmation.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { syncHealthConnect } from "../src/lib/healthConnect";
import { setAuthTokens } from "../src/lib/api/apiClient";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  setAuthTokens(null, null);
});

function stubFetchOk() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/health/devices")) {
      return { ok: true, status: 200, json: async () => ({ id: "dev-1" }) } as Response;
    }
    return { ok: true, status: 200, json: async () => ({ status: "accepted", records_accepted: 2 }) } as Response;
  });
}

describe("syncHealthConnect", () => {
  it("is a no-op on the web (no Capacitor bridge)", async () => {
    const fetchMock = stubFetchOk();
    await expect(syncHealthConnect()).resolves.toMatchObject({ sent: 0, unavailable: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("syncs records through device registration + ingest and confirms the token", async () => {
    setAuthTokens("token-1");
    const confirmSynced = vi.fn(async () => ({}));
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "android",
      Plugins: {
        FitTrackHealth: {
          available: vi.fn(async () => ({ available: true, granted: true })),
          requestHealthPermissions: vi.fn(async () => ({ granted: true })),
          readLast30Days: vi.fn(async () => ({
            records: [
              { record_id: "r1", record_type: "steps", start_time: "2026-12-14T00:00:00Z", end_time: "2026-12-14T01:00:00Z", value: 100, unit: "count" },
              { record_id: "r2", record_type: "weight", start_time: "2026-12-14T07:00:00Z", end_time: "2026-12-14T07:00:00Z", value: 80, unit: "kg" },
            ],
            deletedIds: ["old-1"],
            timezone: "Asia/Kolkata",
            nextToken: "tok-next",
          })),
          confirmSynced,
        },
      },
    });
    const fetchMock = stubFetchOk();

    const result = await syncHealthConnect();
    expect(result).toMatchObject({ sent: 2, deleted: 1 });
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.endsWith("/health/devices"))).toBe(true);
    expect(urls.some((u) => u.includes("/health/devices/dev-1/records"))).toBe(true);
    expect(confirmSynced).toHaveBeenCalledWith({ token: "tok-next" });
    expect(window.localStorage.getItem("fittrack_health_device_id")).toBe("dev-1");
  });

  it("requests permission when not yet granted and stops when denied", async () => {
    setAuthTokens("token-1");
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "ios",
      Plugins: {
        FitTrackHealth: {
          available: vi.fn(async () => ({ available: true, granted: false })),
          requestHealthPermissions: vi.fn(async () => ({ granted: false })),
          readLast30Days: vi.fn(async () => ({ records: [], deletedIds: [], timezone: "UTC", nextToken: "" })),
          confirmSynced: vi.fn(async () => ({})),
        },
      },
    });
    const fetchMock = stubFetchOk();
    await expect(syncHealthConnect()).resolves.toMatchObject({ sent: 0, denied: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports an empty sync without registering a device, but still persists the changes token", async () => {
    setAuthTokens("token-1");
    const confirmSynced = vi.fn(async () => ({}));
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "android",
      Plugins: {
        FitTrackHealth: {
          available: vi.fn(async () => ({ available: true, granted: true })),
          requestHealthPermissions: vi.fn(async () => ({ granted: true })),
          readLast30Days: vi.fn(async () => ({ records: [], deletedIds: [], timezone: "UTC", nextToken: "tok" })),
          confirmSynced,
        },
      },
    });
    const fetchMock = stubFetchOk();
    await expect(syncHealthConnect()).resolves.toEqual({ sent: 0, deleted: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    // Regression pin (physical-smoke step-sync bug): an empty read must still
    // persist the token, or every later sync re-mints and misses new records.
    expect(confirmSynced).toHaveBeenCalledWith({ token: "tok" });
  });
});
