import { isRunningInNativeShell } from "./nativeShell";

/**
 * Publishes a tiny summary (today's steps, active days this week, whether a
 * workout was logged today) to the Android home-screen widget, when running in
 * the native shell. The bridge is a small local Capacitor plugin
 * (`FitTrackWidget`, Android only today); on iOS/the web the call is a no-op.
 * Only aggregate numbers cross the bridge — no health records, no tokens.
 */
export type WidgetData = {
  stepsToday: number;
  activeDaysThisWeek: number;
  workoutToday: boolean;
};

type WidgetPlugin = {
  setData?: (data: WidgetData) => Promise<unknown>;
};

export async function publishWidgetData(data: WidgetData): Promise<boolean> {
  if (!isRunningInNativeShell()) return false;
  try {
    const capacitor = (globalThis as { Capacitor?: { Plugins?: Record<string, WidgetPlugin> } }).Capacitor;
    const plugin = capacitor?.Plugins?.FitTrackWidget;
    if (!plugin?.setData) return false;
    await plugin.setData(data);
    return true;
  } catch {
    return false;
  }
}
