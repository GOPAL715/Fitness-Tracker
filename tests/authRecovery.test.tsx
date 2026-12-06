// @vitest-environment jsdom
/**
 * Password reset, email verification and Google callback screens, driven through the real
 * components with fetch intercepted so the actual wire calls are asserted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AuthProvider } from "../src/lib/auth";
import { setAuthTokens } from "../src/lib/api/apiClient";
import AuthScreen from "../src/views/AuthScreen";
import { GoogleCallbackScreen, PasswordResetScreen, VerifyEmailScreen } from "../src/views/AuthTokenScreens";

type Call = { url: string; method: string; body: any };
let calls: Call[] = [];

function stubFetch(handler: (url: string, method: string) => { status: number; body: unknown }) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const { status, body } = handler(url, method);
    return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
  });
}

function stubAuthApi() {
  stubFetch((url, method) => {
    if (url.includes("/oauth/google/config")) return { status: 200, body: { enabled: false, clientId: "" } };
    if (url.includes("/auth/refresh")) return { status: 401, body: {} };
    if (url.includes("/auth/forgot-password")) return { status: 200, body: { accepted: true } };
    if (url.includes("/auth/reset-password")) return { status: 200, body: { reset: true } };
    if (url.includes("/auth/verify-email")) return { status: 200, body: { verified: true } };
    if (url.includes("/auth/login/totp")) {
      return { status: 200, body: { access_token: "at2", refresh_token: "rt2", user: { id: "u1", email: "sam@example.test" } } };
    }
    if (url.includes("/auth/login")) return { status: 200, body: { requiresTotp: true, tempToken: "tmp123" } };
    if (url.includes("/auth/oauth/google")) {
      return {
        status: 200,
        body: { access_token: "at", refresh_token: "rt", user: { id: "u1", email: "g@example.test" } },
      };
    }
    void method;
    return { status: 404, body: {} };
  });
}

beforeEach(() => {
  calls = [];
  setAuthTokens(null, null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setAuthTokens(null, null);
  window.history.replaceState({}, "", "/");
});

describe("forgot password", () => {
  it("sends the reset request and always shows the same acceptance notice", async () => {
    stubAuthApi();
    render(
      <AuthProvider>
        <AuthScreen />
      </AuthProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /forgot password/i }));
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: "sam@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: /send reset link/i }));

    await screen.findByText(/password reset link is on its way/i);
    const call = calls.find((c) => c.url.includes("/auth/forgot-password"));
    expect(call?.method).toBe("POST");
    expect(call?.body).toEqual({ email: "sam@example.test" });
  });
});

describe("two-factor login", () => {
  it("parks after the password and completes with the authenticator code", async () => {
    stubAuthApi();
    render(
      <AuthProvider>
        <AuthScreen />
      </AuthProvider>,
    );

    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: "sam@example.test" } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "StrongPass123!" } });
    fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));

    const codeInput = await screen.findByLabelText(/authentication code/i);
    fireEvent.change(codeInput, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /verify and sign in/i }));

    await waitFor(() => expect(screen.queryByLabelText(/authentication code/i)).toBeNull());
    const call = calls.find((c) => c.url.includes("/auth/login/totp"));
    expect(call?.body).toEqual({ tempToken: "tmp123", code: "123456" });
    expect(screen.getByLabelText(/email address/i)).toBeTruthy();
  });
});

describe("password reset screen", () => {
  it("submits the token from the URL with the new password", async () => {
    stubAuthApi();
    window.history.replaceState({}, "", "/reset-password?token=tok123");
    render(<PasswordResetScreen />);

    fireEvent.change(screen.getByLabelText(/^new password$/i), { target: { value: "NewStrong123!" } });
    fireEvent.change(screen.getByLabelText(/confirm new password/i), { target: { value: "NewStrong123!" } });
    fireEvent.click(screen.getByRole("button", { name: /set new password/i }));

    await screen.findByText(/Password updated/);
    const call = calls.find((c) => c.url.includes("/auth/reset-password"));
    expect(call?.body).toEqual({ token: "tok123", password: "NewStrong123!" });
  });
});

describe("verify email screen", () => {
  it("spends the token from the URL exactly once and confirms", async () => {
    stubAuthApi();
    window.history.replaceState({}, "", "/verify-email?token=verify123");
    render(<VerifyEmailScreen />);

    await screen.findByText(/Your email is verified/);
    expect(calls.filter((c) => c.url.includes("/auth/verify-email"))).toHaveLength(1);
    expect(calls.find((c) => c.url.includes("/auth/verify-email"))?.body).toEqual({ token: "verify123" });
  });
});

describe("google callback", () => {
  it("exchanges the code and calls onDone", async () => {
    stubAuthApi();
    window.history.replaceState({}, "", "/auth/callback?code=abc123");
    const onDone = vi.fn();
    render(
      <AuthProvider>
        <GoogleCallbackScreen onDone={onDone} />
      </AuthProvider>,
    );

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const call = calls.find((c) => c.url.includes("/auth/oauth/google") && !c.url.includes("config"));
    expect(call?.method).toBe("POST");
    expect(call?.body.code).toBe("abc123");
    expect(call?.body.redirectUri).toContain("/auth/callback");
  });
});
