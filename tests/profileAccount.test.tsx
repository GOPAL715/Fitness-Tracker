// @vitest-environment jsdom
/**
 * Profile account actions: unverified-email banner + resend, data export download, and the
 * guarded account deletion flow.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Profile } from "../src/lib/domain";

vi.mock("../src/lib/auth", () => ({
  useAuth: () => ({
    session: { user: { id: "u1", email: "sam@example.test", emailVerified: false } },
    user: { id: "u1", email: "sam@example.test", emailVerified: false },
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

function stubFetch() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET" });
    const body = url.includes("/billing/checkout")
      ? { url: "https://checkout.stripe.test/x" }
      : {};
    return { ok: true, status: 200, json: async () => body } as Response;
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
