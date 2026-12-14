// @vitest-environment jsdom
/**
 * V36 adaptive targets, through the real CoachView and the real API client.
 *
 * <p>The panel exists to make a closed loop honest: every change is explained by a stable rule code,
 * missing data is listed as a gap instead of guessed around, and applying is the only thing that
 * writes targets. These tests pin those user-visible properties, including the stale-proposal path.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CoachView from "../src/views/CoachView";
import { setAuthTokens } from "../src/lib/api/apiClient";

type Call = { url: string; method: string };

let calls: Call[] = [];

type Change = { target: string; from: number; to: number; rule: string; vars: Record<string, unknown>; reason: string };

const TARGETS = {
  goal: "Lose fat",
  calorie_target: 2400,
  protein_target_g: 120,
  activity_target: 4,
  weekly_minutes: 180,
  step_target: 8000,
};

const CHANGES: Change[] = [
  { target: "calorie_target", from: 2400, to: 2250, rule: "calorie_reduce", vars: { rate: -0.03, delta: 150 }, reason: "flat trend" },
  { target: "step_target", from: 8000, to: 12000, rule: "steps_increase", vars: { steps: 12000, target: 12000 }, reason: "steps above target" },
];

const BASIS = {
  window_days: 28,
  weight: { readings: 4, span_days: 21, latest_lb: 200.1, weekly_rate_lb: -0.03 },
  training: { sessions: 4, weekly_sessions: 1, minutes: 240 },
  nutrition: { meal_days: 18, avg_calories: 2300, protein_days: 18, avg_protein_g: 130 },
  steps: { days: 12, avg_steps: 12000 },
};

function proposal(overrides: Record<string, unknown> = {}) {
  return {
    id: "prop-1",
    status: "pending",
    window_days: 28,
    changes: CHANGES,
    basis: BASIS,
    gaps: [],
    applied_values: null,
    created_at: "2026-12-10T00:00:00Z",
    decided_at: null,
    ...overrides,
  };
}

let overview: Record<string, unknown>;
let evaluateStatus: number;
let evaluateBody: Record<string, unknown>;
let applyStatus: number;

function stubFetch() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method });
    const reply = (s: number, b: unknown) =>
      ({ ok: s >= 200 && s < 300, status: s, json: async () => b }) as Response;

    if (method === "GET" && url.includes("/coach/conversations")) return reply(200, []);
    if (method === "GET" && url.includes("/coach/memories")) return reply(200, []);
    if (method === "GET" && url.endsWith("/coach/adaptations")) return reply(200, overview);
    if (method === "POST" && url.endsWith("/coach/adaptations/evaluate")) {
      return reply(evaluateStatus, evaluateBody);
    }
    if (method === "POST" && url.includes("/coach/adaptations/") && url.endsWith("/apply")) {
      if (applyStatus >= 300) return reply(applyStatus, { code: "conflict", error: "Conflict" });
      overview = { ...overview, targets: { ...TARGETS, calorie_target: 2250, step_target: 12000 }, pending: null, recent: [proposal({ status: "applied", decided_at: "2026-12-14T00:00:00Z" })] };
      return reply(200, {
        proposal: proposal({ status: "applied", decided_at: "2026-12-14T00:00:00Z" }),
        targets: overview.targets,
      });
    }
    if (method === "POST" && url.includes("/coach/adaptations/") && url.endsWith("/dismiss")) {
      overview = { ...overview, pending: null, recent: [proposal({ status: "dismissed", decided_at: "2026-12-14T00:00:00Z" })] };
      return reply(200, proposal({ status: "dismissed", decided_at: "2026-12-14T00:00:00Z" }));
    }
    return reply(500, {});
  });
}

const fallbackInput = { sessions: 3, totalMinutes: 180, avgSleepHours: 7.1, mealsLogged: 14, habitsTracked: 4 };

beforeEach(() => {
  calls = [];
  setAuthTokens("test-access-token");
  overview = { window_days: 28, targets: TARGETS, pending: null, recent: [] };
  evaluateStatus = 200;
  evaluateBody = { status: "pending", window_days: 28, targets: TARGETS, pending: proposal(), basis: BASIS, gaps: [] };
  applyStatus = 200;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CoachView adaptive targets", () => {
  it("shows the current targets and proposes only after review", async () => {
    stubFetch();
    render(<CoachView fallbackInput={fallbackInput} />);

    expect(await screen.findByText("Adaptive targets")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("2,400")).toBeTruthy());
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/evaluate"))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /review my targets/i }));

    expect(await screen.findByText(/Weight trend -0.03 lb\/week/)).toBeTruthy();
    expect(screen.getByText(/raise the target to 12000/)).toBeTruthy();
    // Applying is still an explicit second action.
    expect(calls.some((c) => c.url.endsWith("/apply"))).toBe(false);
  });

  it("applies the proposal and reports the updated targets", async () => {
    stubFetch();
    render(<CoachView fallbackInput={fallbackInput} />);
    await screen.findByText("Adaptive targets");

    fireEvent.click(screen.getByRole("button", { name: /review my targets/i }));
    await screen.findByText(/Weight trend -0.03 lb\/week/);
    fireEvent.click(screen.getByRole("button", { name: /^apply changes$/i }));

    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/apply"))).toBe(true));
    expect(await screen.findByText("Targets updated.")).toBeTruthy();
    expect(await screen.findByText(/Applied ·/)).toBeTruthy();
    // The reloaded overview carries the new calorie target.
    await waitFor(() => expect(screen.getByText("2,250")).toBeTruthy());
  });

  it("dismisses without applying", async () => {
    overview = { ...overview, pending: proposal() };
    stubFetch();
    render(<CoachView fallbackInput={fallbackInput} />);

    expect(await screen.findByText("Proposed changes")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^dismiss$/i }));

    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/dismiss"))).toBe(true));
    expect(await screen.findByText("Proposal dismissed.")).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith("/apply"))).toBe(false);
    expect(await screen.findByText(/Dismissed ·/)).toBeTruthy();
  });

  it("lists missing data instead of inventing an adjustment", async () => {
    evaluateBody = {
      status: "none",
      window_days: 28,
      targets: TARGETS,
      pending: null,
      basis: { ...BASIS, weight: { readings: 0 }, training: { sessions: 0, weekly_sessions: 0, minutes: 0 }, steps: { days: 0, avg_steps: 0 } },
      gaps: ["weight_needs_three_readings", "steps_need_ten_days"],
    };
    stubFetch();
    render(<CoachView fallbackInput={fallbackInput} />);
    await screen.findByText("Adaptive targets");

    fireEvent.click(screen.getByRole("button", { name: /review my targets/i }));

    expect(await screen.findByText("Your targets already match your recent data, so nothing was changed.")).toBeTruthy();
    expect(screen.getByText("Log at least three weigh-ins to review calories.")).toBeTruthy();
    expect(screen.getByText("Record steps on at least ten days to review your step target.")).toBeTruthy();
  });

  it("explains a stale proposal rather than overwriting a manual edit", async () => {
    applyStatus = 409;
    overview = { ...overview, pending: proposal() };
    stubFetch();
    render(<CoachView fallbackInput={fallbackInput} />);

    expect(await screen.findByText("Proposed changes")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^apply changes$/i }));

    expect(await screen.findByText(/Your targets changed since this review/)).toBeTruthy();
  });
});

