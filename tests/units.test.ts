import { describe, expect, it } from "vitest";
import {
  formatLength, formatWeight, fromDisplayLength, fromDisplayWeight, normalizeUnits,
  toDisplayDistance, toDisplayWeight,
} from "../src/lib/units";

describe("units", () => {
  it("defaults anything unknown to imperial", () => {
    expect(normalizeUnits(undefined)).toBe("imperial");
    expect(normalizeUnits("metric")).toBe("metric");
    expect(normalizeUnits("stones")).toBe("imperial");
  });

  it("converts weight both ways without drift beyond rounding", () => {
    expect(toDisplayWeight(180, "imperial")).toBe(180);
    expect(toDisplayWeight(180, "metric")).toBe(81.6);
    expect(Math.abs(fromDisplayWeight(81.6, "metric") - 180)).toBeLessThan(0.3);
    expect(formatWeight(180, "metric")).toBe("81.6");
    expect(formatWeight(null, "metric")).toBe("—");
  });

  it("converts lengths and distances", () => {
    expect(toDisplayDistance(10, "metric")).toBe(16.1);
    expect(formatLength(32, "metric")).toBe("81.3");
    expect(Math.abs(fromDisplayLength(81.3, "metric") - 32)).toBeLessThan(0.05);
  });
});
