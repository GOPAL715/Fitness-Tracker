import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Capacitor shell for the existing web app.
 *
 * <p>The web build is bundled, not loaded from a remote URL: `webDir` points at the same `dist/`
 * Vite produces. That keeps the shell working offline and guarantees the signed app runs the code
 * that was reviewed here. The API origin is configured at build time by the web app itself
 * (`VITE_API_BASE_URL`), not injected by the shell, so no environment secret can end up in the
 * native bundle.
 *
 * <p>See `native/README.md` for prerequisites, the exact commands, signing, and what is deliberately
 * not shipped (the watch app and continuous background sync).
 */
const config: CapacitorConfig = {
  appId: "app.fittrack.mobile",
  appName: "AI FitTrack",
  webDir: "../dist",
  android: {
    allowMixedContent: false,
  },
  server: {
    androidScheme: "https",
  },
};

export default config;
