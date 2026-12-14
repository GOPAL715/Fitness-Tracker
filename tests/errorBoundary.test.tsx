// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ErrorBoundary } from "../src/components/ErrorBoundary";

afterEach(() => cleanup());

function Thrower(): never {
  throw new Error("kaboom");
}

describe("ErrorBoundary", () => {
  it("renders children when nothing throws", () => {
    render(<ErrorBoundary><div>fine</div></ErrorBoundary>);
    expect(screen.getByText("fine")).toBeTruthy();
  });

  it("shows a recoverable fallback instead of a white screen when a child throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<ErrorBoundary><Thrower /></ErrorBoundary>);
    expect(screen.getByText(/hit a snag/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /reload app/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /reload app/i }));
  });
});
