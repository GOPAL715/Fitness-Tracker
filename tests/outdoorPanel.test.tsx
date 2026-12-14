// @vitest-environment jsdom
/**
 * OutdoorPanel recording flow (found by mobile testing, 2026-12-14): "Stop & save"
 * must be reachable WHILE recording — previously it only appeared after Pause, so
 * there was no visible way to finish a recording. Geolocation is stubbed; the
 * activity API is mocked at the module boundary.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { OutdoorPanel } from "../src/components/OutdoorPanel";
import { createActivity } from "../src/lib/api/activityApi";

vi.mock("../src/lib/api/activityApi", () => ({
  createActivity: vi.fn(async () => ({ id: "a1" })),
  listActivities: vi.fn(async () => []),
  getActivity: vi.fn(async () => null),
  deleteActivity: vi.fn(async () => undefined),
}));

const mockCreate = vi.mocked(createActivity);

type SuccessCb = (pos: { coords: { latitude: number; longitude: number; accuracy: number }; timestamp: number }) => void;
let successCb: SuccessCb | null = null;

function fix(latitude: number, longitude: number) {
  successCb?.({ coords: { latitude, longitude, accuracy: 5 }, timestamp: Date.now() });
}

beforeEach(() => {
  successCb = null;
  mockCreate.mockClear();
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      watchPosition: vi.fn((cb: SuccessCb) => { successCb = cb; return 42; }),
      clearWatch: vi.fn(),
      getCurrentPosition: vi.fn(),
    },
  });
});

afterEach(() => cleanup());

describe("OutdoorPanel", () => {
  it("offers Stop & save during recording and saves the tracked points", async () => {
    render(<OutdoorPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /start recording/i }));

    act(() => fix(17.385, 78.4867));
    act(() => fix(17.387, 78.4895));

    // Regression pin: finishing must not require discovering Pause first.
    const stopSave = await screen.findByRole("button", { name: /stop & save/i });
    expect(screen.getByRole("button", { name: /pause/i })).toBeTruthy();
    expect((stopSave as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(stopSave);
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    const arg = mockCreate.mock.calls[0][0] as { points: unknown[]; activity_type: string };
    expect(arg.activity_type).toBe("run");
    expect(arg.points).toHaveLength(2);
  });
});
