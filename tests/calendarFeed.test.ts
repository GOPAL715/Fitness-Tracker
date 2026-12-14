// @vitest-environment jsdom
/**
 * Calendar feed API wrapper: token creation builds the public feed URL from the
 * API base; revocation hits DELETE. Fetch is stubbed at the global boundary.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCalendarToken, revokeCalendarToken } from "../src/lib/api/calendarFeedApi";
import { setAuthTokens } from "../src/lib/api/apiClient";

afterEach(() => {
  vi.restoreAllMocks();
  setAuthTokens(null, null);
});

describe("calendarApi", () => {
  it("creates a token and builds the .ics feed URL", async () => {
    setAuthTokens("token-1");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ token: "abc123", feed_path: "/api/v1/calendar/feed/abc123.ics" }),
    } as Response);

    const result = await createCalendarToken();
    expect(result.token).toBe("abc123");
    expect(result.feedUrl).toMatch(/\/api\/v1\/calendar\/feed\/abc123\.ics$/);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/calendar/token"), expect.objectContaining({ method: "POST" }));
  });

  it("revokes via DELETE", async () => {
    setAuthTokens("token-1");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, status: 200, json: async () => ({ revoked: true }),
    } as Response);
    await expect(revokeCalendarToken()).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/calendar/token"), expect.objectContaining({ method: "DELETE" }));
  });
});
