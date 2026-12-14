// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { detectNativePlatform, installNativeShell, isNativeShell, isRunningInNativeShell } from "../src/lib/nativeShell";

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-shell");
});

describe("native shell detection", () => {
  it("treats a missing bridge as the web build", () => {
    expect(detectNativePlatform(undefined)).toBe("web");
    expect(detectNativePlatform(null)).toBe("web");
    expect(isNativeShell(undefined)).toBe(false);
  });

  it("recognises the two supported native platforms", () => {
    expect(detectNativePlatform({ getPlatform: () => "android" })).toBe("android");
    expect(detectNativePlatform({ getPlatform: () => "ios" })).toBe("ios");
    expect(isNativeShell({ getPlatform: () => "ios" })).toBe(true);
  });

  it("does not mistake an unknown platform for a shell", () => {
    expect(detectNativePlatform({ getPlatform: () => "web" })).toBe("web");
    expect(detectNativePlatform({ getPlatform: () => "electron" })).toBe("web");
    expect(detectNativePlatform({})).toBe("web");
  });

  it("reports store-shell state from the injected bridge (purchase CTAs hide there)", () => {
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios" });
    expect(isRunningInNativeShell()).toBe(true);
    vi.stubGlobal("Capacitor", { getPlatform: () => "android" });
    expect(isRunningInNativeShell()).toBe(true);
    vi.stubGlobal("Capacitor", undefined);
    expect(isRunningInNativeShell()).toBe(false);
  });

  it("marks the document for safe-area CSS and never crashes on the web", () => {
    vi.stubGlobal("Capacitor", { getPlatform: () => "android" });
    expect(installNativeShell()).toBe("android");
    expect(document.documentElement.dataset.shell).toBe("android");

    vi.stubGlobal("Capacitor", undefined);
    expect(installNativeShell()).toBe("web");
    expect(document.documentElement.dataset.shell).toBe("web");
  });
});
