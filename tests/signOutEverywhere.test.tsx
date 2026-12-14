// @vitest-environment jsdom
/**
 * Global sign-out through the real AuthProvider: it must call
 * POST /auth/sessions/revoke-all with the current access token, then clear the local
 * session even though /auth/logout now fails (the server already killed this session).
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "../src/lib/auth";
import { setAuthTokens } from "../src/lib/api/apiClient";
import { getAccessToken } from "../src/lib/api/client";

type Call = { url: string; method: string; auth?: string | null };
let calls: Call[] = [];

function Probe() {
  const { user, signOutEverywhere } = useAuth();
  return (
    <div>
      <span>{user ? user.email : "signed-out"}</span>
      <button onClick={() => void signOutEverywhere()}>sign-out-everywhere</button>
    </div>
  );
}

const ok = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;

function stubFetch() {
  vi.spyOn(globalThis, "fetch").mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const headers = init?.headers as
        | (Record<string, string> & { get?: (name: string) => string | null })
        | undefined;
      const auth = headers?.get
        ? headers.get("Authorization")
        : (headers?.Authorization ?? headers?.authorization ?? null);
      calls.push({ url, method, auth });
      if (url.includes("/auth/sessions/revoke-all")) {
        return ok({ revokedAll: true, refreshTokensRevoked: 2 });
      }
      if (url.includes("/auth/logout") || url.includes("/auth/refresh")) {
        return { ok: false, status: 401, json: async () => ({}) } as Response;
      }
      if (url.includes("/auth/me")) {
        return ok({ id: "u1", email: "sam@example.test" });
      }
      return ok({});
    },
  );
}

beforeEach(() => {
  calls = [];
  setAuthTokens("access-1", "refresh-1");
  stubFetch();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setAuthTokens(null, null);
});

describe("signOutEverywhere", () => {
  it("revokes all sessions server-side, then clears the local session", async () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    expect(await screen.findByText("sam@example.test")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "sign-out-everywhere" }));

    await waitFor(() => expect(screen.getByText("signed-out")).toBeTruthy());
    const revoke = calls.find((c) => c.url.includes("/auth/sessions/revoke-all"));
    expect(revoke?.method).toBe("POST");
    expect(revoke?.auth).toBe("Bearer access-1");
    expect(getAccessToken()).toBeFalsy();
  });
});
