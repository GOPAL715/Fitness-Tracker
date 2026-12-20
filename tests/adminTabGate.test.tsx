// @vitest-environment jsdom
/**
 * Regression: the Admin tab must follow the `/admin/access` answer, not merely a successful call.
 *
 * The endpoint deliberately answers 200 with `{admin:false}` for ordinary signed-in users (so a
 * normal page load is not a console 403). App previously treated any success as admin, which showed
 * the Admin tab to everyone; the data endpoints still refused them, but the entry point was wrong.
 * These tests pin the composition-level wiring, where the bug lived.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const adminState = vi.hoisted(() => ({ admin: false }));

vi.mock("../src/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "11111111-1111-1111-1111-111111111111", email: "sam@example.test" },
    loading: false,
    signOut: vi.fn(),
  }),
}));

vi.mock("../src/features/appData/useAppData", () => ({
  useAppData: () => ({
    loading: false,
    error: null,
    needsOnboarding: false,
    completeOnboarding: vi.fn(),
    todayMetric: null,
    recent: [],
    reload: vi.fn(async () => {}),
    logWater: vi.fn(async () => {}),
    profile: {
      id: "11111111-1111-1111-1111-111111111111",
      display_name: "Sam Rivera",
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
    },
    metrics: [], workouts: [], plan: [], sessions: [], templates: [], exercises: [], sets: [],
    meals: [], mealItems: [], foods: [], habits: [], habitLogs: [], reminders: [], goals: [],
    records: [], body: [], devices: [], notifications: [],
  }),
}));

vi.mock("../src/lib/offline/useSyncStatus", () => ({
  useSyncStatus: () => ({
    status: { state: "online", pending: 0, failed: 0, conflicts: 0 },
    refresh: vi.fn(async () => {}),
  }),
}));

vi.mock("../src/lib/api/analyticsApi", () => ({
  getDashboardAnalytics: vi.fn(async () => { throw new Error("not under test"); }),
}));

vi.mock("../src/lib/api/billingApi", () => ({
  getBillingConfig: vi.fn(async () => ({ enabled: false })),
  getMyPlan: vi.fn(async () => ({ plan: "free", status: "active" })),
}));

vi.mock("../src/lib/api/adminApi", () => ({
  getAdminAccess: vi.fn(async () => ({ admin: adminState.admin })),
  getAdminOverview: vi.fn(),
  listAdminUsers: vi.fn(),
  updateAdminUser: vi.fn(),
  deleteAdminUser: vi.fn(),
  downloadAdminBackup: vi.fn(),
}));

import App from "../src/App";

afterEach(cleanup);

describe("Admin tab visibility follows the access probe", () => {
  it("stays hidden for an ordinary user (200 with admin:false)", async () => {
    adminState.admin = false;
    render(<App />);

    await waitFor(() => expect(screen.getByRole("button", { name: /log today's session/i })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Admin" })).toBeNull();
  });

  it("appears only when the probe reports admin:true", async () => {
    adminState.admin = true;
    render(<App />);

    await waitFor(() => expect(screen.getByRole("button", { name: "Admin" })).toBeTruthy());
  });
});
