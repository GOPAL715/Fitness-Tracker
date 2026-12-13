import { describe, expect, it } from "vitest";
import {
  filterAccuratePoints, haversineMeters, paceMinPerKm, routePolyline, trackDistanceMeters,
} from "../src/lib/geo";

describe("haversineMeters", () => {
  it("matches known short segments", () => {
    expect(haversineMeters({ lat: 0, lng: 0 }, { lat: 0.001, lng: 0 })).toBeCloseTo(111.19, 0);
    expect(haversineMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 0.001 })).toBeCloseTo(111.32, 0);
  });

  it("is zero for identical points", () => {
    expect(haversineMeters({ lat: 12.3, lng: 45.6 }, { lat: 12.3, lng: 45.6 })).toBe(0);
  });
});

describe("trackDistanceMeters + paceMinPerKm", () => {
  it("sums consecutive segments and derives pace", () => {
    const distance = trackDistanceMeters([
      { lat: 0, lng: 0, t: 0 },
      { lat: 0.001, lng: 0, t: 30 },
      { lat: 0.002, lng: 0, t: 60 },
    ]);
    expect(distance).toBeCloseTo(222.4, 0);
    // 222.4 m in 60 s ≈ 4.5 min/km
    expect(paceMinPerKm(distance, 60)).toBeCloseTo(4.5, 0);
    expect(paceMinPerKm(0, 60)).toBeNull();
    expect(paceMinPerKm(1000, 0)).toBeNull();
  });
});

describe("routePolyline", () => {
  it("projects a diagonal track into the box with latitude inverted", () => {
    const line = routePolyline([
      { lat: 0, lng: 0, t: 0 },
      { lat: 1, lng: 1, t: 1 },
    ], 100, 100, 0);
    // Start (south-west) bottom-left, end (north-east) top-right.
    expect(line).toBe("0,100 100,0");
  });

  it("returns empty for fewer than two points", () => {
    expect(routePolyline([{ lat: 0, lng: 0, t: 0 }], 100, 100)).toBe("");
    expect(routePolyline([], 100, 100)).toBe("");
  });
});

describe("filterAccuratePoints", () => {
  it("drops fixes worse than the accuracy threshold", () => {
    const kept = filterAccuratePoints([
      { lat: 1, lng: 1, t: 1, accuracy: 10 },
      { lat: 2, lng: 2, t: 2, accuracy: 500 },
      { lat: 3, lng: 3, t: 3 },
    ]);
    expect(kept).toEqual([
      { lat: 1, lng: 1, t: 1 },
      { lat: 3, lng: 3, t: 3 },
    ]);
  });
});
