// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import ProgressView from "../src/views/ProgressView";

describe("null-safe views", () => {
  it("shows a zero readiness baseline instead of 'Started at null'", () => {
    const metric = { id: "m", metric_date: "2026-12-01", readiness: null };
    render(<ProgressView metrics={[metric] as any} workouts={[]} records={[]} body={[]}
                         sessions={[]} goals={[]} onRefresh={vi.fn()} />);
    expect(document.body.textContent).toContain("Started at 0");
    expect(document.body.textContent).not.toContain("null");
    expect(document.body.textContent).not.toContain("NaN");
    cleanup();
  });
});
