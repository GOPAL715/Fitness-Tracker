// @vitest-environment jsdom
/**
 * The startup loading screen's cold-start hint.
 *
 * On the free hosting tier the backend sleeps when idle, so first load after a pause can
 * take up to a minute. The hint appears only after a few seconds (a fast load never shows
 * an alarming message about a wake-up that did not happen) and says so in plain terms.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { LoadingScreen } from "../src/components/AppShell";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("LoadingScreen cold-start hint", () => {
  it("shows the message immediately and no hint yet", () => {
    render(<LoadingScreen message="Loading your fitness data…" />);
    expect(screen.getByText("Loading your fitness data…")).toBeTruthy();
    expect(screen.queryByText(/server sleeps when idle/i)).toBeNull();
  });

  it("adds the wake-up hint after a few seconds", () => {
    render(<LoadingScreen message="Loading your fitness data…" />);
    act(() => { vi.advanceTimersByTime(3500); });
    expect(screen.getByText(/server sleeps when idle/i)).toBeTruthy();
    expect(screen.getByText(/up to a minute/i)).toBeTruthy();
  });

  it("does not set state after unmount", () => {
    const { unmount } = render(<LoadingScreen message="Loading…" />);
    unmount();
    // Advancing past the timer after unmount must be a no-op (cleanup clears it).
    act(() => { vi.advanceTimersByTime(10000); });
    expect(screen.queryByText(/server sleeps/i)).toBeNull();
  });
});
