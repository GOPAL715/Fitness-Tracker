// @vitest-environment jsdom
/** Admin view: deployment totals and the account list, straight from the admin API. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import AdminView from "../src/views/AdminView";
import { setAuthTokens } from "../src/lib/api/apiClient";

beforeEach(() => {
  setAuthTokens("test-access-token");
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.includes("/admin/overview")
      ? { users: 3, verifiedUsers: 1, workoutSessions: 5, meals: 2, foodScans: 1, reminders: 4, aiRequests: 9, aiCostUsd: 0.5 }
      : [{ id: "1", email: "boss@example.test", emailVerified: true, enabled: true, workoutSessions: 3, meals: 1 }];
    return { ok: true, status: 200, json: async () => body } as Response;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); setAuthTokens(null, null); });

describe("AdminView", () => {
  it("renders overview totals and account rows", async () => {
    render(<AdminView />);

    expect(await screen.findByText("boss@example.test")).toBeTruthy();
    expect(screen.getByText("AI cost (USD)")).toBeTruthy();
    expect(screen.getByText("$0.50")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/Loading accounts/)).toBeNull());
  });
});
