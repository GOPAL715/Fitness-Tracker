// @vitest-environment jsdom
/**
 * Session restore must not fire a request it cannot possibly satisfy.
 *
 * AuthProvider used to call `/auth/me` unconditionally on mount. With no stored access token that
 * request is guaranteed to fail, so every cold load by a signed-out visitor produced a failing
 * network call and two browser-console errors (React StrictMode runs the effect twice). The fix is
 * to settle straight to signed-out when no token is present, and only probe `/auth/me` when there
 * is one to validate.
 *
 * These cases drive the real provider and intercept fetch, so they pin the actual request the
 * browser would put on the wire rather than a mocked `me()` spy.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { setAuthTokens } from "../src/lib/api/apiClient";
import { AuthProvider, useAuth } from "../src/lib/auth";

/** Renders a probe child that surfaces the provider's loading state. */
function Probe() {
  const { loading, user } = useAuth();
  return <div data-testid="probe">{loading ? "loading" : user ? "signed-in" : "signed-out"}</div>;
}

let calls: string[] = [];

function stubFetch(status: number, body: unknown) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
  });
}

beforeEach(() => {
  calls = [];
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  // The client caches tokens in module state, so teardown clears them there too.
  setAuthTokens(null, null);
  vi.restoreAllMocks();
});

describe("AuthProvider session restore", () => {
  it("does not call /auth/me when no access token is stored", async () => {
    stubFetch(200, {});
    render(<AuthProvider><Probe /></AuthProvider>);

    await waitFor(() => expect(screen.getByTestId("probe").textContent).toBe("signed-out"));

    // No request at all - a tokenless probe cannot authenticate, so it must not be made.
    expect(calls.filter((u) => u.includes("/auth/me"))).toHaveLength(0);
  });

  it("settles to signed-out without ever hanging when there is no token", async () => {
    stubFetch(200, {});
    render(<AuthProvider><Probe /></AuthProvider>);

    // loading must resolve even though nothing was fetched.
    await waitFor(() => expect(screen.getByTestId("probe").textContent).toBe("signed-out"));
  });

  it("still calls /auth/me when an access token is present", async () => {
    // Seed through the client's own setter, which is the module-level source of truth the
    // provider's getAccessToken() reads - not localStorage directly.
    setAuthTokens("stored-token", "refresh-token");
    stubFetch(200, { id: "11111111-1111-1111-1111-111111111111", email: "sam@example.test", enabled: true });
    render(<AuthProvider><Probe /></AuthProvider>);

    await waitFor(() => expect(calls.some((u) => u.includes("/auth/me"))).toBe(true));
    await waitFor(() => expect(screen.getByTestId("probe").textContent).toBe("signed-in"));
  });
});
