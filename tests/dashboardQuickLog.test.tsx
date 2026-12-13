// @vitest-environment jsdom
/**
 * Regression: the dashboard's "Log today's session" / "Log a workout" buttons must open the
 * structured session logger.
 *
 * These actions are wired to TodayView's optional `onQuickLog` prop. The composition root (App)
 * previously never passed it, so `onClick` was `undefined` and the buttons were visibly rendered but
 * inert - a user tapping "Log today's session" got no logger, no navigation and no error. This test
 * pins the wiring at the composition level, which is exactly where the regression occurred; the
 * view-level tests cannot catch it because TodayView renders the button correctly when the prop is
 * supplied.
 *
 * Only the composition root's collaborators are stubbed. TodayView and SessionLogger are real, so a
 * change to either one's markup cannot leave this passing against a stale copy of the UI.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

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

// The dashboard's analytics request is not under test; keep it offline and empty.
vi.mock("../src/lib/api/analyticsApi", () => ({
  getDashboardAnalytics: vi.fn(async () => { throw new Error("not under test"); }),
}));

import App from "../src/App";

// The logger is a React.lazy chunk in App: warm its module transform once here so the
// lazy import resolves immediately instead of racing the waitFor timeout under load.
beforeAll(async () => {
  await import("../src/views/SessionLogger");
});

afterEach(cleanup);

describe("dashboard quick-log buttons open the session logger", () => {
  // Generous per-test budget: the logger is a lazy chunk whose first transform under
  // full-suite worker contention can take seconds (see vitest.config.ts for the suite-wide
  // timeouts this complements rather than replaces).
  it("opens the structured logger from \"Log today's session\"", { timeout: 30_000 }, async () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: /log today's session/i }));

    // The SessionLogger modal is open, not merely the button clicked. The logger is a lazy
    // chunk: its first transform under test can take seconds, so wait generously for it.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Log a workout" })).toBeTruthy(), { timeout: 15000 });
    expect(screen.getByText("Session name")).toBeTruthy();
    expect(screen.getByRole("button", { name: /add exercise/i })).toBeTruthy();
  });

  it("closes the logger from its Cancel control", { timeout: 30_000 }, async () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: /log today's session/i }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Log a workout" })).toBeTruthy(), { timeout: 15000 });

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    // The modal is dismissed, returning the user to the dashboard.
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Log a workout" })).toBeNull());
    expect(screen.getByRole("button", { name: /log today's session/i })).toBeTruthy();
  });
});
