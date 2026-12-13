import { describe, expect, it } from "vitest";
import {
  formatSetsSummary, plateLoad, suggestProgression, PLATES_KG, PLATES_LB,
} from "../src/lib/trainingTools";

describe("plateLoad", () => {
  it("loads a 225 lb bench on a 45 lb bar per side", () => {
    const load = plateLoad(225, 45, PLATES_LB);
    // (225-45)/2 = 90 per side = 45+45
    expect(load.perSide).toEqual([{ weight: 45, count: 2 }]);
    expect(load.remainderPerSide).toBe(0);
    expect(load.barOnly).toBe(false);
  });

  it("loads 100 kg on a 20 kg bar per side", () => {
    const load = plateLoad(100, 20, PLATES_KG);
    // 40 per side = 25+15
    expect(load.perSide).toEqual([
      { weight: 25, count: 1 },
      { weight: 15, count: 1 },
    ]);
    expect(load.remainderPerSide).toBe(0);
  });

  it("reports a remainder when the target is not loadable exactly", () => {
    const load = plateLoad(103, 20, PLATES_KG);
    // 41.5 per side = 25+15+1.25 = 41.25 loadable; 0.25 per side cannot be plated
    expect(load.remainderPerSide).toBeCloseTo(0.25);
  });

  it("treats at-or-below-bar targets as bar only", () => {
    expect(plateLoad(45, 45, PLATES_LB).barOnly).toBe(true);
    expect(plateLoad(40, 45, PLATES_LB).perSide).toEqual([]);
  });
});

describe("suggestProgression", () => {
  it("increases weight when every set hits the top of the range", () => {
    const s = suggestProgression([
      { reps: 12, weight: 60 },
      { reps: 12, weight: 60 },
      { reps: 13, weight: 60 },
    ]);
    expect(s?.reason).toBe("increase-weight");
    expect(s?.sets).toEqual([
      { reps: 8, weight: 62.5 },
      { reps: 8, weight: 62.5 },
      { reps: 8, weight: 62.5 },
    ]);
  });

  it("adds a rep when every set is at or above the bottom of the range", () => {
    const s = suggestProgression([
      { reps: 8, weight: 60 },
      { reps: 9, weight: 60 },
    ]);
    expect(s?.reason).toBe("increase-reps");
    expect(s?.sets).toEqual([
      { reps: 9, weight: 60 },
      { reps: 10, weight: 60 },
    ]);
  });

  it("repeats the performance when sets fall below the range", () => {
    const s = suggestProgression([{ reps: 5, weight: 60 }]);
    expect(s?.reason).toBe("repeat");
    expect(s?.sets).toEqual([{ reps: 5, weight: 60 }]);
  });

  it("bodyweight sets progress by reps only, never weight", () => {
    const s = suggestProgression([
      { reps: 12, weight: 0 },
      { reps: 12, weight: null },
    ]);
    expect(s?.reason).toBe("increase-reps");
    expect(s?.sets.every((x) => x.weight === 0)).toBe(true);
  });

  it("returns null with no usable sets", () => {
    expect(suggestProgression([])).toBeNull();
    expect(suggestProgression([{ reps: null, weight: 60 }, { reps: 0, weight: 60 }])).toBeNull();
  });
});

describe("formatSetsSummary", () => {
  it("groups identical sets", () => {
    expect(formatSetsSummary([
      { reps: 8, weight: 135 }, { reps: 8, weight: 135 }, { reps: 6, weight: 135 },
    ])).toBe("2×8 @135 · 1×6 @135");
  });

  it("omits the weight for bodyweight sets", () => {
    expect(formatSetsSummary([{ reps: 10, weight: 0 }])).toBe("1×10");
  });

  it("shows an em dash for no sets", () => {
    expect(formatSetsSummary([])).toBe("—");
  });
});
