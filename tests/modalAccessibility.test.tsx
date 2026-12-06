// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Modal } from "../src/components/ui";

describe("Modal accessibility", () => {
  it("is a labelled dialog that focuses its close control and closes on Escape", () => {
    const onClose = vi.fn();
    render(<Modal title="AI food scanner" onClose={onClose}><p>body</p></Modal>);
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const labelledBy = dialog.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)?.textContent).toBe("AI food scanner");

    const close = screen.getByRole("button", { name: "Close AI food scanner" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    cleanup();
  });
});
