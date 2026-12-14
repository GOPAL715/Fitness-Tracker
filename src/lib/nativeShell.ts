/**
 * Native-shell detection, deliberately tiny and dependency-free.
 *
 * <p>The web app is the product; the Capacitor shell only bundles it. The one thing the web layer
 * needs to know is whether it is running inside that shell, so it can mark the document for
 * safe-area styling without importing a Capacitor package into the web bundle. Detection reads the
 * injected `window.Capacitor` bridge and falls back to `"web"` for every non-shell environment,
 * including tests and server-side rendering.
 */
export type NativePlatform = "ios" | "android" | "web";

type CapacitorLike = {
  getPlatform?: () => string;
};

/** Pure platform mapping, so it can be tested without a browser or a native bridge. */
export function detectNativePlatform(capacitor?: CapacitorLike | null): NativePlatform {
  if (!capacitor || typeof capacitor.getPlatform !== "function") return "web";
  const platform = capacitor.getPlatform();
  return platform === "ios" || platform === "android" ? platform : "web";
}

export function isNativeShell(capacitor?: CapacitorLike | null): boolean {
  return detectNativePlatform(capacitor) !== "web";
}

/**
 * Marks `<html data-shell="...">` for CSS. Safe to call on the web: it writes `"web"`, which no
 * shell-specific selector matches. Returns the platform so callers can branch if they ever need to.
 */
export function installNativeShell(): NativePlatform {
  const capacitor = (globalThis as { Capacitor?: CapacitorLike }).Capacitor;
  const platform = detectNativePlatform(capacitor);
  document.documentElement.dataset.shell = platform;
  return platform;
}

/**
 * True inside the store-distributed shells (Play/App Store builds). Store rules require
 * digital purchases to go through Google Play Billing / Apple IAP, so purchase entry
 * points are hidden in native shells and Pro is managed from the web account instead
 * (the server-side plan applies identically once signed in). See docs/store-release.md.
 */
export function isRunningInNativeShell(): boolean {
  return isNativeShell((globalThis as { Capacitor?: CapacitorLike }).Capacitor);
}
