import { apiClient, json } from "./api/apiClient";
import { detectNativePlatform, isRunningInNativeShell } from "./nativeShell";

/**
 * Native push registration for the store shells (Capacitor). The plugin is imported
 * dynamically so the web build never bundles it and the browser build is unaffected;
 * on the web `registerNativePush` is a no-op. Registration failures are deliberately
 * silent: without Firebase/APNs configuration (google-services.json / push
 * capability) the OS-level registration cannot complete, and the app must behave
 * exactly as it does today. The server is env-gated the same way (FCM_*), so a
 * missing server configuration also makes delivery a no-op.
 */
let started = false;

export async function registerNativePush(): Promise<boolean> {
  if (started || !isRunningInNativeShell()) return false;
  started = true;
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
