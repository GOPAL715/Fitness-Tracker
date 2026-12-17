// @vitest-environment jsdom
/**
 * Native session broker + automatic foreground Health Connect sync (Android shell).
 *
 * The backend rotates refresh tokens and revokes the whole family on reuse, so inside the shell
 * the native store shared with the background worker is the single owner of rotation. These tests
 * pin: tokens are mirrored to the bridge on sign-in/sign-out, a 401 refreshes through the bridge
 * (not a second fetch refresh that would present a stale token), the web layer adopts pairs the
 * worker rotated, older shells without the broker still fall back to fetch, and the foreground
 * pass uploads and notifies when the app is open.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adoptNativeAuthState, apiClient, setAuthTokens } from "../src/lib/api/apiClient";
import { installForegroundHealthSync } from "../src/lib/backgroundHealthSync";
import { getNativeBackgroundSyncStatus, getNativeTodayTotals } from "../src/lib/healthConnect";
import { subscribeLiveTodayTotals } from "../src/lib/liveTodayTotals";

beforeEach(() => {
  window.localStorage.clear();
  setAuthTokens(null, null, { skipNative: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  setAuthTokens(null, null, { skipNative: true });
});

function stubShell(plugin: Record<string, unknown>) {
  vi.stubGlobal("Capacitor", {
    getPlatform: () => "android",
    Plugins: { FitTrackHealth: plugin },
  });
}

function response(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

describe("native auth broker", () => {
  it("mirrors sign-in and sign-out into the native store", async () => {
    const storeAuth = vi.fn(async () => ({ ok: true }));
    stubShell({ storeAuth });
    setAuthTokens("access-1", "refresh-1");
    await vi.waitFor(() => expect(storeAuth).toHaveBeenCalledTimes(1));
    expect(storeAuth).toHaveBeenLastCalledWith(expect.objectContaining({ accessToken: "access-1", refreshToken: "refresh-1" }));
    expect(typeof storeAuth.mock.calls[0][0].baseUrl).toBe("string");

    setAuthTokens(null, null);
    await vi.waitFor(() => expect(storeAuth).toHaveBeenCalledTimes(2));
    expect(storeAuth).toHaveBeenLastCalledWith(expect.objectContaining({ accessToken: null, refreshToken: null }));

    // A web-only page never talks to the bridge, even if some other global defines Capacitor.
    vi.unstubAllGlobals();
    vi.stubGlobal("Capacitor", { getPlatform: () => "web", Plugins: { FitTrackHealth: { storeAuth } } });
    setAuthTokens("access-2", "refresh-2");
    await Promise.resolve();
    expect(storeAuth).toHaveBeenCalledTimes(2);
  });

  it("refreshes through the bridge on 401 and does not push the rotated pair back", async () => {
    const storeAuth = vi.fn(async () => ({ ok: true }));
    const refreshAuth = vi.fn(async () => ({ ok: true, accessToken: "access-new", refreshToken: "refresh-new" }));
    stubShell({ storeAuth, refreshAuth });
    setAuthTokens("access-old", "refresh-old");
    await vi.waitFor(() => expect(storeAuth).toHaveBeenCalledTimes(1));

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const auth = new Headers(init?.headers).get("Authorization");
      return auth === "Bearer access-new" ? response(200, { id: "u1" }) : response(401, { code: "invalid_token" });
    });

    await expect(apiClient<{ id: string }>("/auth/me")).resolves.toEqual({ id: "u1" });
    expect(refreshAuth).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/auth/refresh"))).toBe(false);
    expect(window.localStorage.getItem("fittrack_access_token")).toBe("access-new");
    expect(window.localStorage.getItem("fittrack_refresh_token")).toBe("refresh-new");
    // Only the original sign-in mirrored tokens; the broker already persisted the rotation.
    expect(storeAuth).toHaveBeenCalledTimes(1);
  });

  it("falls back to the fetch refresh when the shell lacks the broker (older builds / iOS)", async () => {
    stubShell({});
    setAuthTokens("access-old", "refresh-old");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/auth/refresh")) return response(200, { access_token: "access-fetch", refresh_token: "refresh-fetch" });
      const auth = new Headers(init?.headers).get("Authorization");
      return auth === "Bearer access-fetch" ? response(200, { id: "u1" }) : response(401, {});
    });
    await expect(apiClient<{ id: string }>("/auth/me")).resolves.toEqual({ id: "u1" });
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith("/auth/refresh"))).toBe(true);
    expect(window.localStorage.getItem("fittrack_access_token")).toBe("access-fetch");
  });

  it("adopts a pair the background worker rotated while the app was away", async () => {
    const storeAuth = vi.fn(async () => ({ ok: true }));
    const getAuthState = vi.fn(async () => ({ accessToken: "native-access", refreshToken: "native-refresh" }));
    stubShell({ storeAuth, getAuthState });
    setAuthTokens("web-access", "web-refresh");
    await vi.waitFor(() => expect(storeAuth).toHaveBeenCalledTimes(1));

    await expect(adoptNativeAuthState()).resolves.toBe(true);
    expect(window.localStorage.getItem("fittrack_access_token")).toBe("native-access");
    expect(window.localStorage.getItem("fittrack_refresh_token")).toBe("native-refresh");
    expect(storeAuth).toHaveBeenCalledTimes(1); // adoption never echoes back
    await expect(adoptNativeAuthState()).resolves.toBe(false); // already in sync
  });

  it("reports background sync status from the bridge and null when unsupported", async () => {
    stubShell({ backgroundSyncStatus: async () => ({ enabled: true, lastSyncAt: 1700000000000, lastSyncSent: 62, lastSyncStatus: "ok" }) });
    await expect(getNativeBackgroundSyncStatus()).resolves.toEqual({
      enabled: true, lastSyncAt: 1700000000000, lastSyncSent: 62, lastSyncStatus: "ok",
    });
    vi.unstubAllGlobals();
    stubShell({});
    await expect(getNativeBackgroundSyncStatus()).resolves.toBeNull();
  });
});

describe("installForegroundHealthSync", () => {
  it("syncs once on start, uploads records, arms the native worker, and notifies the app", async () => {
    const storeAuth = vi.fn(async () => ({ ok: true }));
    const enableBackgroundSync = vi.fn(async () => ({ enabled: true, lastSyncAt: 0 }));
    stubShell({
      storeAuth,
      getAuthState: async () => ({ accessToken: "tok", refreshToken: "ref" }),
      available: async () => ({ available: true, granted: true }),
      requestHealthPermissions: async () => ({ granted: true }),
      readLast30Days: async () => ({
        records: [{ record_id: "fittrack-hc-steps-2026-12-17", record_type: "steps", start_time: "2026-12-17T00:00:00Z", end_time: "2026-12-17T10:00:00Z", value: 5123, unit: "count" }],
        deletedIds: [], timezone: "Asia/Kolkata", nextToken: "",
      }),
      confirmSynced: async () => ({}),
      enableBackgroundSync,
    });
    setAuthTokens("tok", "ref");
    await vi.waitFor(() => expect(storeAuth).toHaveBeenCalledTimes(1));
    window.localStorage.setItem("fittrack_health_device_id", "dev-1");

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => response(200, { accepted: 1 }));
    const onSynced = vi.fn();
    const stop = installForegroundHealthSync(onSynced);

    await vi.waitFor(() => expect(onSynced).toHaveBeenCalledTimes(1));
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.endsWith("/health/devices/dev-1/records"))).toBe(true);
    expect(enableBackgroundSync).toHaveBeenCalledWith(expect.objectContaining({ deviceId: "dev-1" }));
    stop();
  });

  it("is a no-op outside the native shell", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => response(200, {}));
    const onSynced = vi.fn();
    const stop = installForegroundHealthSync(onSynced);
    await Promise.resolve();
    stop();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onSynced).not.toHaveBeenCalled();
  });
});

describe("live today totals (Today tab while walking)", () => {
  it("returns Health Connect's today totals and keeps absent metrics null, never zero", async () => {
    stubShell({ readTodayTotals: async () => ({ available: true, granted: true, date: "2026-12-17", steps: 4470, activeCalories: 263.4 }) });
    await expect(getNativeTodayTotals()).resolves.toEqual({ steps: 4470, activeCalories: 263.4, date: "2026-12-17" });

    // A metric Health Connect has no total for stays null so Today falls back to the stored metric.
    vi.unstubAllGlobals();
    stubShell({ readTodayTotals: async () => ({ available: true, granted: true, date: "2026-12-17" }) });
    await expect(getNativeTodayTotals()).resolves.toEqual({ steps: null, activeCalories: null, date: "2026-12-17" });

    vi.unstubAllGlobals();
    stubShell({ readTodayTotals: async () => ({ available: true, granted: false }) });
    await expect(getNativeTodayTotals()).resolves.toBeNull();

    vi.unstubAllGlobals();
    stubShell({});
    await expect(getNativeTodayTotals()).resolves.toBeNull();
  });

  it("polls while the Today tab is visible and reports the climbing step count", async () => {
    vi.useFakeTimers();
    try {
      let steps = 4400;
      stubShell({ readTodayTotals: async () => ({ granted: true, date: "2026-12-17", steps }) });
      const seen: (number | null)[] = [];
      const stop = subscribeLiveTodayTotals((totals) => seen.push(totals?.steps ?? null), { intervalMs: 5000 });
      await vi.advanceTimersByTimeAsync(0);
      expect(seen).toEqual([4400]);
      steps = 4462;
      await vi.advanceTimersByTimeAsync(5000);
      expect(seen).toEqual([4400, 4462]);
      stop();
      steps = 9999;
      await vi.advanceTimersByTimeAsync(20000);
      expect(seen).toEqual([4400, 4462]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is a no-op outside the native shell", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => response(200, {}));
    const onTotals = vi.fn();
    const stop = subscribeLiveTodayTotals(onTotals, { intervalMs: 1000 });
    await Promise.resolve();
    stop();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onTotals).not.toHaveBeenCalled();
  });
});
