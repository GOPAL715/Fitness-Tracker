import { apiClient, API_BASE_URL, json } from "./apiClient";

/**
 * Calendar subscription feed (ICS): minting a token replaces any previous one
 * (the old URL stops working), revoking kills the feed immediately. The token is
 * returned only by the create response — the server stores just its hash.
 * (Named calendarFeedApi to avoid colliding with the calendar summary API.)
 */
export type CalendarTokenResult = { token: string; feedPath: string; feedUrl: string };

export async function createCalendarToken(): Promise<CalendarTokenResult> {
  const raw = await apiClient<{ token: string; feed_path: string }>("/calendar/token", {
    method: "POST",
    ...json({}),
  });
  return {
    token: raw.token,
    feedPath: raw.feed_path,
    feedUrl: `${API_BASE_URL}/calendar/feed/${raw.token}.ics`,
  };
}

export async function revokeCalendarToken(): Promise<void> {
  await apiClient("/calendar/token", { method: "DELETE" });
}
