import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api/apiClient";
import { authError } from "../src/lib/api/auth";

const err = (message: string) => new ApiError(400, message);

describe("authError mapping", () => {
  it("reports a wrong current password as such, not as a length problem (live regression)", () => {
    expect(authError(err("Current password is incorrect"))).toBe("Your current password is not correct.");
  });

  it("still maps a short-password rejection to the length guidance", () => {
    expect(authError(err("Password must be at least 8 characters"))).toBe("Your password must be at least 8 characters.");
  });

  it("maps bad credentials and the verified-email gate distinctly", () => {
    expect(authError(err("Invalid credentials"))).toBe("That email or password is not correct.");
    expect(authError(err("Email not verified"))).toMatch(/verify your email/i);
  });
});
