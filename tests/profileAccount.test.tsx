// @vitest-environment jsdom
/**
 * Profile account actions: unverified-email banner + resend, data export download, and the
 * guarded account deletion flow.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Profile } from "../src/lib/domain";

const authMocks = vi.hoisted(() => ({ signOut: vi.fn(), signOutEverywhere: vi.fn() }));
vi.mock("../src/lib/auth", () => ({
  useAuth: () => ({
    session: { user: { id: "u1", email: "sam@example.test", emailVerified: false } },
    user: { id: "u1", email: "sam@example.test", emailVerified: false },
    signOut: authMocks.signOut,
    signOutEverywhere: authMocks.signOutEverywhere,
  }),
}));
vi.mock("../src/components/HealthIntegrationsPanel", () => ({
  HealthIntegrationsPanel: () => <div data-testid="health-integrations-stub" />,
}));

import ProfileView from "../src/views/ProfileView";
import { setAuthTokens } from "../src/lib/api/apiClient";

const profile: Profile = {
  id: "11111111-1111-1111-1111-111111111111",
  display_name: "Alex Morgan",
  goal: "Build strength",
  activity_target: 4,
  weekly_minutes: 180,
  fitness_level: "Intermediate",
  equipment: "Full gym",
  limitations: "None",
  sleep_target_hours: 8,
  step_target: 10000,
  calorie_target: 2400,
  protein_target_g: 150,
  water_target_oz: 100,
  target_weight_lb: 175,
};

type Call = { url: string; method: string };
let calls: Call[] = [];

type RecordedCall = { url: string; method: string; body?: any };
let richCalls: RecordedCall[] = [];

function stubFetch() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    let body: unknown;
    try { body = init?.body ? JSON.parse(String(init.body)) : undefined; } catch { body = undefined; }
    calls.push({ url, method });
    richCalls.push({ url, method, body });
    let payload: unknown = {};
    if (url.includes("/billing/checkout")) payload = { url: "https://checkout.stripe.test/x" };
    else if (url.includes("/auth/sessions") && method === "GET") {
      payload = [
        { familyId: "f1", userAgent: "ThisBrowser", current: true, lastUsedAt: "2026-12-06T10:00:00Z" },
        { familyId: "f2", userAgent: "PhoneAgent", current: false, lastUsedAt: "2026-12-05T10:00:00Z" },
      ];
    } else if (url.includes("/me/import/metrics")) {
      payload = { imported: 2, skipped: 1, errors: [{ row: 3, message: "metric_date is not a date" }] };
    } else if (url.includes("/auth/2fa/setup")) {
      payload = { secret: "JBSWY3DPEHPK3PXP", otpauthUrl: "otpauth://totp/AI%20FitTrack:sam%40example.test?secret=JBSWY3DPEHPK3PXP" };
    }
    return {
      ok: true, status: 200, json: async () => payload,
      blob: async () => new Blob(["metric_date,steps\n2026-12-09,7777"], { type: "text/csv" }),
    } as Response;
  });
}

function renderProfile(
  onAccountDeleted = vi.fn(),
  billing?: { enabled: boolean; plan: string; status: string },
) {
  return render(
    <ProfileView
      profile={profile}
      devices={[]}
      notifications={[]}
      onRefresh={vi.fn()}
      onAccountDeleted={onAccountDeleted}
      billing={billing ?? null}
    />,
  );
}

beforeEach(() => {
  calls = [];
  richCalls = [];
  authMocks.signOut.mockReset();
  authMocks.signOutEverywhere.mockReset();
  setAuthTokens("test-access-token");
  (globalThis as any).URL.createObjectURL = vi.fn(() => "blob:export");
  (globalThis as any).URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); setAuthTokens(null, null); });

describe("ProfileView account", () => {
  it("offers resending the verification email when unverified", async () => {
    stubFetch();
    renderProfile();

    expect(screen.getByText(/not verified yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /resend verification email/i }));

    await screen.findByText(/verification link is on its way/i);
    expect(calls.some((c) => c.method === "POST" && c.url.includes("/auth/resend-verification"))).toBe(true);
  });

  it("exports the account data as a downloaded JSON file", async () => {
    stubFetch();
    renderProfile();

    fireEvent.click(screen.getByRole("button", { name: /export my data/i }));

    await screen.findByText(/export has downloaded/i);
    expect(calls.some((c) => c.method === "GET" && c.url.includes("/me/export"))).toBe(true);
  });

  it("deletes the account only from the confirm step, then notifies the app", async () => {
    stubFetch();
    const onAccountDeleted = vi.fn();
    renderProfile(onAccountDeleted);

    fireEvent.click(screen.getByRole("button", { name: /^delete account$/i }));
    expect(screen.getByText(/permanently deletes your account/i)).toBeTruthy();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /delete my account/i }));
    await waitFor(() => expect(onAccountDeleted).toHaveBeenCalled());
    expect(calls.some((c) => c.method === "DELETE" && c.url.includes("/me"))).toBe(true);
  });

  it("upgrades to Pro through the hosted checkout when billing is enabled", async () => {
    stubFetch();
    const originalLocation = window.location;
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      writable: true,
      value: { assign, origin: originalLocation.origin, pathname: "/", search: "", href: originalLocation.href },
    });
    try {
      renderProfile(vi.fn(), { enabled: true, plan: "free", status: "none" });
      fireEvent.click(screen.getByRole("button", { name: /upgrade to pro/i }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/x"));
      expect(calls.some((c) => c.method === "POST" && c.url.includes("/billing/checkout"))).toBe(true);
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        writable: true,
        value: originalLocation,
      });
    }
  });
});

describe("ProfileView avatar and CSV import", () => {
  it("uploads an avatar image", async () => {
    stubFetch();
    renderProfile();

    const input = screen.getByLabelText(/upload avatar/i);
    fireEvent.change(input, { target: { files: [new File(["x"], "a.png", { type: "image/png" })] } });

    await screen.findByText(/avatar has been updated/i);
    expect(richCalls.some((c) => c.method === "PUT" && c.url.includes("/me/avatar"))).toBe(true);
  });

  it("downloads the metrics CSV export", async () => {
    stubFetch();
    renderProfile();

    fireEvent.click(screen.getByRole("button", { name: /export metrics \(csv\)/i }));

    await screen.findByText(/metrics CSV has downloaded/i);
    expect(richCalls.some((c) => c.method === "GET" && c.url.includes("/me/export/metrics.csv"))).toBe(true);
  });

  it("imports daily metrics CSV and reports counts and the first row problem", async () => {
    stubFetch();
    renderProfile();

    const input = screen.getByLabelText(/import daily metrics \(csv\)/i);
    fireEvent.change(input, { target: { files: [new File(["metric_date,steps\n2026-12-01,9000"], "m.csv", { type: "text/csv" })] } });

    await screen.findByText(/Imported 2 day\(s\), skipped 1/);
    expect(richCalls.some((c) => c.method === "POST" && c.url.includes("/me/import/metrics"))).toBe(true);
  });
});

describe("ProfileView security", () => {
  it("changes the password through the authenticated endpoint", async () => {
    stubFetch();
    renderProfile();

    fireEvent.change(screen.getByLabelText(/^current password$/i), { target: { value: "OldStrong123!" } });
    fireEvent.change(screen.getByLabelText(/^new password$/i), { target: { value: "NewStrong123!" } });
    fireEvent.change(screen.getByLabelText(/confirm new password/i), { target: { value: "NewStrong123!" } });
    fireEvent.click(screen.getByRole("button", { name: /^change password$/i }));

    await screen.findByText(/Password changed\. Other sessions were signed out\./);
    const call = richCalls.find((c) => c.url.includes("/auth/change-password"));
    expect(call?.body).toEqual({ currentPassword: "OldStrong123!", newPassword: "NewStrong123!" });
  });

  it("lists sessions and revokes another device's session", async () => {
    stubFetch();
    renderProfile();

    fireEvent.click(screen.getByRole("button", { name: /show active sessions/i }));
    expect(await screen.findByText(/PhoneAgent/)).toBeTruthy();
    expect(screen.getByText(/\(this device\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^revoke$/i }));

    await waitFor(() => expect(screen.queryByText(/PhoneAgent/)).toBeNull());
    expect(richCalls.some((c) => c.method === "DELETE" && c.url.includes("/auth/sessions/f2"))).toBe(true);
  });

  it("signs out everywhere only after confirmation", async () => {
    stubFetch();
    renderProfile();
    fireEvent.click(screen.getByRole("button", { name: /sign out everywhere/i }));
    expect(authMocks.signOutEverywhere).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /sign out everywhere/i }));
    await vi.waitFor(() => expect(authMocks.signOutEverywhere).toHaveBeenCalledTimes(1));
  });

  it("enrols in two-factor authentication through setup and confirm", async () => {
    stubFetch();
    renderProfile();

    fireEvent.click(screen.getByRole("button", { name: /set up two-factor/i }));
    expect(await screen.findByText("JBSWY3DPEHPK3PXP")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/authentication code/i), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /confirm and turn on/i }));

    await screen.findByText(/You will be asked for a code at sign-in/);
    const call = richCalls.find((c) => c.url.includes("/auth/2fa/confirm"));
    expect(call?.body).toEqual({ code: "123456" });
  });
});
