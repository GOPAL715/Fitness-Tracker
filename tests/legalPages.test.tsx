// @vitest-environment jsdom
/** Privacy Policy and Terms pages render their full text outside the auth gate. */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LegalView } from "../src/views/LegalView";
import { SectionHeader } from "../src/components/ui";

afterEach(() => cleanup());

describe("legal pages", () => {
  it("renders the privacy policy with export/deletion and AI-processing disclosure", () => {
    render(<LegalView page="privacy" />);
    expect(screen.getByRole("heading", { name: "Privacy Policy" })).toBeTruthy();
    expect(screen.getByText(/Export my data|export everything we hold/i)).toBeTruthy();
    expect(screen.getByText(/sent to the AI provider/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /terms of service/i })).toBeTruthy();
    expect(screen.getByRole("link", { name: /delete your account/i })).toBeTruthy();
  });

  it("renders the terms with the health disclaimer and billing terms", () => {
    render(<LegalView page="terms" />);
    expect(screen.getByRole("heading", { name: "Terms of Service" })).toBeTruthy();
    expect(screen.getByText(/not a medical device/i)).toBeTruthy();
    expect(screen.getByText(/processed by Stripe/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /privacy policy/i })).toBeTruthy();
  });
});

/**
 * The public account-deletion page Play Console requires: reachable without sign-in,
 * states the in-app path (Profile → Account) and the email fallback, and what is deleted.
 */
describe("account deletion page (store requirement)", () => {
  it("renders the deletion instructions without any auth", () => {
    render(<LegalView page="deleteAccount" />);
    expect(screen.getAllByText("Delete your account").length).toBeGreaterThan(0);
    expect(screen.getByText(/Delete your account in the app/)).toBeTruthy();
    expect(screen.getAllByText(/Profile → Account/).length).toBeGreaterThan(0);
    expect(screen.getByText(/What is deleted/)).toBeTruthy();
    expect(screen.getByText(/permanently removed/)).toBeTruthy();
  });

  it("keeps privacy/terms links cross-linked", () => {
    render(<LegalView page="privacy" />);
    expect(screen.getByRole("link", { name: "Delete your account" }).getAttribute("href")).toBe("/delete-account");
  });

  it("exposes a main landmark for assistive tech (axe landmark/region)", () => {
    const { container } = render(<LegalView page="privacy" />);
    expect(container.querySelector('[role="main"]')).toBeTruthy();
  });
});

describe("SectionHeader headings", () => {
  it("renders an h1 by default and h2 when nested under a page", () => {
    const { unmount, container } = render(<SectionHeader title="Page title" />);
    expect(container.querySelector("h1")?.textContent).toBe("Page title");
    unmount();
    const second = render(<SectionHeader headingLevel={2} title="Sub section" />);
    expect(second.container.querySelector("h2")?.textContent).toBe("Sub section");
    expect(second.container.querySelector("h1")).toBeNull();
  });
});
