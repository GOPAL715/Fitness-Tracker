// @vitest-environment jsdom
/** Privacy Policy and Terms pages render their full text outside the auth gate. */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LegalView } from "../src/views/LegalView";

afterEach(() => cleanup());

describe("legal pages", () => {
  it("renders the privacy policy with export/deletion and AI-processing disclosure", () => {
    render(<LegalView page="privacy" />);
    expect(screen.getByRole("heading", { name: "Privacy Policy" })).toBeTruthy();
    expect(screen.getByText(/Export my data|export everything we hold/i)).toBeTruthy();
    expect(screen.getByText(/sent to the AI provider/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /terms of service/i })).toBeTruthy();
  });

  it("renders the terms with the health disclaimer and billing terms", () => {
    render(<LegalView page="terms" />);
    expect(screen.getByRole("heading", { name: "Terms of Service" })).toBeTruthy();
    expect(screen.getByText(/not a medical device/i)).toBeTruthy();
    expect(screen.getByText(/processed by Stripe/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /privacy policy/i })).toBeTruthy();
  });
});
