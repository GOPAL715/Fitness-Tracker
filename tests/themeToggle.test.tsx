// @vitest-environment jsdom
/**
 * Theme toggle in the shell header: flips data-theme on <html> (which the CSS variable
 * blocks key off), persists the choice for the pre-paint script in index.html, and
 * updates the browser chrome color meta.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AppShell } from "../src/components/AppShell";

function renderShell() {
  return render(
    <AppShell
      activeTab="today"
      onSelectTab={vi.fn()}
      menuOpen={false}
      onToggleMenu={vi.fn()}
      email="sam@example.test"
      onSignOut={vi.fn()}
    >
      <div>content</div>
    </AppShell>
  );
}

beforeEach(() => {
  delete document.documentElement.dataset.theme;
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe("theme toggle", () => {
  it("starts dark by default and switches to light on click, persisting the choice", () => {
    renderShell();

    const toggle = screen.getByRole("button", { name: /switch to light theme/i });
    fireEvent.click(toggle);

    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem("fittrack-theme")).toBe("light");
    expect(screen.getByRole("button", { name: /switch to dark theme/i })).toBeTruthy();
  });

  it("switches back to dark on a second click", () => {
    document.documentElement.dataset.theme = "light";
    renderShell();

    fireEvent.click(screen.getByRole("button", { name: /switch to dark theme/i }));

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("fittrack-theme")).toBe("dark");
    expect(screen.getByRole("button", { name: /switch to light theme/i })).toBeTruthy();
  });
});
