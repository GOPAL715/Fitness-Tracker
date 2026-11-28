import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api/apiClient";
import { mapScanError } from "../src/lib/foodScanErrors";

describe("food scan error mapping", () => {
  it("maps safe server codes to the four user-facing states", () => {
    expect(mapScanError(new Error("x"), { errorCode: "provider" }).kind)
      .toBe("temporary_provider_unavailable");
    expect(mapScanError(new Error("x"), { errorCode: "provider_rate_limited" }).kind)
      .toBe("temporary_provider_unavailable");
    expect(mapScanError(new Error("x"), { errorCode: "configuration" }).kind)
      .toBe("configuration");
    expect(mapScanError(new Error("x"), { errorCode: "not_configured" }).kind)
      .toBe("configuration");
    expect(mapScanError(new Error("x"), { errorCode: "provider_request" }).kind)
      .toBe("invalid_request");
    expect(mapScanError(new Error("x"), { errorCode: "no_food_detected" }).kind)
      .toBe("no_food_detected");
  });

  it("maps HTTP status from the API envelope", () => {
    expect(mapScanError(new ApiError(503, "raw upstream text")).kind)
      .toBe("temporary_provider_unavailable");
    expect(mapScanError(new ApiError(429, "raw upstream text")).kind)
      .toBe("temporary_provider_unavailable");
    expect(mapScanError(new ApiError(403, "raw upstream text")).kind).toBe("configuration");
    expect(mapScanError(new ApiError(400, "raw upstream text")).kind).toBe("invalid_request");
  });

  it("maps empty failed scans without a code", () => {
    expect(mapScanError(new Error("No food was detected"), { items: [], error: "No food was detected" }).kind)
      .toBe("no_food_detected");
  });

  it("returns fixed messages and never echoes provider text", () => {
    const view = mapScanError(new ApiError(502, "SENSITIVE upstream body AIzaFakeKey123"), {
      items: [], error: "SENSITIVE upstream body",
    });
    expect(view.kind).toBe("temporary_provider_unavailable");
    expect(view.message).not.toContain("SENSITIVE");
    expect(view.message).not.toContain("AIzaFakeKey123");
    expect(view.message).toMatch(/try again/i);
  });
});
