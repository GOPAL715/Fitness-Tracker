// @vitest-environment jsdom
/**
 * Calories leaderboard card: renders server-ranked rows with the caller's own row
 * marked, refetches live when range/scope change, and shows an honest empty state.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CaloriesLeaderboard from "../src/components/CaloriesLeaderboard";
import { getCaloriesLeaderboard } from "../src/lib/api/socialApi";
import { formatLongDate } from "../src/lib/utils";

vi.mock("../src/lib/api/socialApi", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/api/socialApi")>("../src/lib/api/socialApi");
  return { ...actual, getCaloriesLeaderboard: vi.fn() };
});

const mockGet = vi.mocked(getCaloriesLeaderboard);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CaloriesLeaderboard", () => {
  it("renders ranked rows and marks the caller's own row", async () => {
    mockGet.mockResolvedValue([
      { name: "Alice", calories: 1500, days: 5, you: false },
      { name: "Me Myself", calories: 1000, days: 2, you: true },
    ]);
    render(<CaloriesLeaderboard />);

    expect(await screen.findByText(/Alice/)).toBeTruthy();
    expect(screen.getByText(/Me Myself \(You\)/)).toBeTruthy();
    expect(screen.getByText(/1,500 kcal/)).toBeTruthy();
    expect(screen.getByText(/1,000 kcal/)).toBeTruthy();
    expect(mockGet).toHaveBeenCalledWith("today", "friends");
    // Daily view is dated and is the default landing range.
    expect(screen.getByText(formatLongDate(new Date().toISOString().slice(0, 10)))).toBeTruthy();
    expect(screen.getByRole("button", { name: "Today" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("refetches with new range and scope when toggles change", async () => {
    mockGet.mockResolvedValue([{ name: "Sam Stranger", calories: 2000, days: 7, you: false }]);
    render(<CaloriesLeaderboard />);
    await screen.findByText(/Sam Stranger/);

    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith("month", "friends"));

    fireEvent.click(screen.getByRole("button", { name: "Everyone" }));
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith("month", "global"));
  });

  it("shows the empty state when nobody has logged calories", async () => {
    mockGet.mockResolvedValue([]);
    render(<CaloriesLeaderboard />);
    expect(await screen.findByText(/No calories logged yet/)).toBeTruthy();
  });
});
