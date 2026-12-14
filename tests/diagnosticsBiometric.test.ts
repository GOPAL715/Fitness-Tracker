// @vitest-environment jsdom
/**
 * Diagnostics ring buffer + biometric-flag helpers (device-local, privacy-first):
 * entries are capped, token-shaped text is redacted, and the biometric flag is
 * inert on the web.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDiagnostics, diagnosticsExport, readDiagnostics, recordDiagnostic,
} from "../src/lib/diagnostics";
import {
  isBiometricLockEnabled, setBiometricLockEnabled, biometricAvailable, unlockWithBiometric,
} from "../src/lib/biometricLock";

beforeEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});
afterEach(() => window.localStorage.clear());

describe("diagnostics", () => {
  it("records, caps and exports entries without leaking bearer tokens", () => {
    recordDiagnostic("error", "boom Bearer abc123secret");
    for (let i = 0; i < 30; i++) recordDiagnostic("test", `entry ${i}`);
    const entries = readDiagnostics();
    expect(entries.length).toBeLessThanOrEqual(25);
    expect(JSON.stringify(entries)).not.toContain("abc123secret");
    const parsed = JSON.parse(diagnosticsExport());
    expect(parsed.app).toBe("AI FitTrack");
    expect(parsed.entries.length).toBe(entries.length);
    clearDiagnostics();
    expect(readDiagnostics()).toEqual([]);
  });
});

describe("biometric lock flag", () => {
  it("is inert on the web (no Capacitor bridge)", async () => {
    setBiometricLockEnabled(true);
    expect(isBiometricLockEnabled()).toBe(false); // web: never locks
    expect(await biometricAvailable()).toBe(false);
    expect(await unlockWithBiometric("reason")).toBe(true); // web: pass-through
  });

  it("unlocks via the plugin when the native bridge reports availability", async () => {
    const verifyIdentity = vi.fn(async () => undefined);
    vi.stubGlobal("Capacitor", { getPlatform: () => "android" });
    vi.doMock("capacitor-native-biometric", () => ({
      NativeBiometric: {
        isAvailable: vi.fn(async () => ({ isAvailable: true, biometryType: 3 })),
        verifyIdentity,
      },
    }));
    try {
      expect(await biometricAvailable()).toBe(true);
      expect(await unlockWithBiometric("Open AI FitTrack")).toBe(true);
      expect(verifyIdentity).toHaveBeenCalled();
      setBiometricLockEnabled(true);
      expect(isBiometricLockEnabled()).toBe(true);
    } finally {
      vi.doUnmock("capacitor-native-biometric");
      vi.resetModules();
    }
  });
});
