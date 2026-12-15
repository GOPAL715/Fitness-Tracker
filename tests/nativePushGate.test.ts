// @vitest-environment jsdom
/**
 * Native push gating (physical-smoke regression): when Firebase is not configured
 * (no google-services.json at build time), the Capacitor push plugin CRASHES the
 * process in FirebaseMessaging.getInstance(). registerNativePush must therefore
 * consult FitTrackHealth.isPushAvailable first and never touch the plugin when
 * Firebase is absent — and must fail closed when the bridge is unavailable.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pushMock = vi.hoisted(() => ({
  requestPermissions: vi.fn(async () => ({ receive: "granted" })),
  addListener: vi.fn(async () => ({})),
  register: vi.fn(async () => {}),
}));
vi.mock("@capacitor/push-notifications", () => ({ PushNotifications: pushMock }));

async function loadModule() {
  vi.resetModules();
  return import("../src/lib/nativePush");
}

function stubCapacitor(available: boolean) {
  vi.stubGlobal("Capacitor", {
    getPlatform: () => "android",
    Plugins: {
      FitTrackHealth: {
        isPushAvailable: vi.fn(async () => ({ available })),
      },
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  pushMock.requestPermissions.mockResolvedValue({ receive: "granted" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("registerNativePush gating", () => {
  it("never touches the push plugin when Firebase is not configured", async () => {
    stubCapacitor(false);
    const { registerNativePush } = await loadModule();
    await expect(registerNativePush()).resolves.toBe(false);
    expect(pushMock.requestPermissions).not.toHaveBeenCalled();
    expect(pushMock.register).not.toHaveBeenCalled();
  });

  it("registers when Firebase is available", async () => {
    stubCapacitor(true);
    const { registerNativePush } = await loadModule();
    await expect(registerNativePush()).resolves.toBe(true);
    expect(pushMock.requestPermissions).toHaveBeenCalledTimes(1);
    expect(pushMock.register).toHaveBeenCalledTimes(1);
  });

  it("fails closed without the availability bridge", async () => {
    vi.stubGlobal("Capacitor", { getPlatform: () => "android", Plugins: {} });
    const { registerNativePush } = await loadModule();
    await expect(registerNativePush()).resolves.toBe(false);
    expect(pushMock.register).not.toHaveBeenCalled();
  });
});
