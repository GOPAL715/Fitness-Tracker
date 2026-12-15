import { apiClient, json } from "./api/apiClient";
import { detectNativePlatform, isRunningInNativeShell } from "./nativeShell";

/**
 * Native push registration for the store shells (Capacitor). The plugin is imported
 * dynamically so the web build never bundles it and the browser build is unaffected;
 * on the web `registerNativePush` is a no-op. Registration is additionally gated on
 * native Firebase availability (`FitTrackHealth.isPushAvailable`): without
 * google-services.json / GoogleService-Info.plist the Capacitor push plugin crashes
 * the PROCESS inside FirebaseMessaging.getInstance() — no JS try/catch can recover
 * from that (found by the first physical-device smoke test). When Firebase is absent
 * the app must behave exactly as it does today. The server is env-gated the same
 * way (FCM_*), so a missing server configuration also makes delivery a no-op.
 */
let started = false;

type PushAvailabilityBridge = {
  isPushAvailable?: () => Promise<{ available: boolean }>;
};

/**
 * True only when the native shell reports an initialized Firebase app. Defaults to
 * false when the bridge/method is missing (older shells): never touch the push
 * plugin without this — its register path crashes the process when Firebase was
 * not configured at build time.
 */
async function nativePushConfigured(): Promise<boolean> {
  const capacitor = (globalThis as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
  const bridge = capacitor?.Plugins?.FitTrackHealth as PushAvailabilityBridge | undefined;
  if (!bridge?.isPushAvailable) return false;
  try {
    return (await bridge.isPushAvailable()).available === true;
  } catch {
    return false;
  }
}

export async function registerNativePush(): Promise<boolean> {
  if (started || !isRunningInNativeShell()) return false;
  started = true;
  if (!(await nativePushConfigured())) return false;
  try {
    const { PushNotifications } = await import("@capacitor/push-notifications");
    const permission = await PushNotifications.requestPermissions();
    if (permission.receive !== "granted") return false;
    await PushNotifications.addListener("registration", (token) => {
      void apiClient("/push/devices", {
        method: "POST",
        ...json({ token: token.value, platform: detectNativePlatform() }),
      }).catch(() => {});
    });
    await PushNotifications.addListener("registrationError", () => {});
    await PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
      const reminderId = (action.notification.data as { reminder_id?: string } | undefined)?.reminder_id;
      if (reminderId && /^[0-9a-f-]{36}$/i.test(reminderId)) {
        window.location.assign(`/reminders/${reminderId}`);
      }
    });
    await PushNotifications.register();
    return true;
  } catch {
    return false;
  }
}

/**
 * App-link / custom-scheme deep links (`fittrack://workouts`, verified https links):
 * routes recognised links into the SPA. Reminder links keep the strict UUID shape
 * the service worker constructs; tab links use the existing `?tab=` launch param.
 */
let deepLinksStarted = false;

export async function registerDeepLinks(): Promise<void> {
  if (deepLinksStarted || !isRunningInNativeShell()) return;
  deepLinksStarted = true;
  try {
    const { App } = await import("@capacitor/app");
    await App.addListener("appUrlOpen", ({ url }) => {
      try {
        const parsed = new URL(url);
        const reminder = parsed.pathname.match(/^\/reminders\/([0-9a-f-]{36})$/i);
        if (reminder) {
          window.location.assign(`/reminders/${reminder[1]}`);
          return;
        }
        const host = parsed.host || parsed.pathname.replace(/\//g, "");
        const tab = parsed.searchParams.get("tab") ?? (host === "workouts" || host === "nutrition" || host === "coach" || host === "today" ? host : null);
        if (tab) window.location.assign(`/?tab=${tab}`);
      } catch {
        // Unparseable URL: ignore (never navigate to a payload-supplied origin).
      }
    });
  } catch {
    // Plugin unavailable (web): deep links simply do not apply.
  }
}
