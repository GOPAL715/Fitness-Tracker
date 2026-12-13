/**
 * Deterministic gym-floor tools: plate loading and double-progression suggestions.
 *
 * <p>Both are pure functions of numbers the user already logged — no model involved — so the
 * same history always produces the same suggestion, and the reasoning ("all sets hit the top
 * reps") can be shown next to it. This mirrors what lifters' apps (Hevy/Strong/Fitbod-style
 * progression) do, without pretending to be a coach.
 */

export type PlateDenomination = { weight: number; count: number };

export const PLATES_KG: number[] = [25, 20, 15, 10, 5, 2.5, 1.25, 0.5];
export const PLATES_LB: number[] = [45, 35, 25, 10, 5, 2.5];

/** Bar weights offered by the calculator, per unit (heaviest first). */
export const BAR_WEIGHTS: Record<"kg" | "lb", number[]> = {
  kg: [20, 15, 10],
  lb: [45, 35, 25],
};

export type PlateLoad = {
  /** Plates to load on ONE side, heaviest first. */
  perSide: PlateDenomination[];
  /** Weight that cannot be loaded exactly with the available denominations (per side). */
  remainderPerSide: number;
  /** True when the target is at or below the bare bar (nothing to load). */
  barOnly: boolean;
};

const EPS = 1e-9;

/**
 * Greedy plate loading for one side of the bar. Greedy is optimal for the standard
 * canonical plate sets, and deterministic — the same target always loads the same way.
 */
export function plateLoad(targetWeight: number, barWeight: number, denominations: number[]): PlateLoad {
  const perSideTotal = (targetWeight - barWeight) / 2;
  if (!Number.isFinite(perSideTotal) || perSideTotal <= 0) {
    return { perSide: [], remainderPerSide: 0, barOnly: true };
  }
  let remaining = perSideTotal;
  const perSide: PlateDenomination[] = [];
  const sorted = [...denominations].sort((a, b) => b - a);
  for (const plate of sorted) {
    if (plate <= 0) continue;
    const count = Math.floor(remaining / plate + EPS);
    if (count > 0) {
      perSide.push({ weight: plate, count });
      remaining -= count * plate;
    }
  }
  return { perSide, remainderPerSide: Math.max(0, Math.round(remaining * 1000) / 1000), barOnly: false };
}

export type LoggedSet = { reps: number | null; weight: number | null };

export type ProgressionReason = "increase-weight" | "increase-reps" | "repeat";

export type ProgressionSuggestion = {
  sets: { reps: number; weight: number }[];
  reason: ProgressionReason;
};

export type ProgressionOptions = {
  /** Top of the rep range: hitting it on every set earns a weight increase. */
  repHigh?: number;
  /** Smallest loadable jump for the exercise's unit. */
  increment?: number;
};

/**
 * Double progression over the last completed performance of one exercise:
 *
 * <ul>
 *   <li>every working set (weight > 0, reps recorded) at or above the top of the range
 *       → same set count at weight + increment, mid-range reps;</li>
 *   <li>otherwise, if every set is at or above the bottom of the range → add a rep;</li>
 *   <li>otherwise → repeat the performance (consolidate before progressing).</li>
 * </ul>
 *
 * Bodyweight sets (weight 0/null) can only progress by reps, which the middle rule covers.
 * Returns null when there is no usable working set to progress from.
 */
export function suggestProgression(lastSets: LoggedSet[], options: ProgressionOptions = {}): ProgressionSuggestion | null {
  const repHigh = options.repHigh ?? 12;
  const increment = options.increment ?? 2.5;
  const working = lastSets.filter(
    (s) => s.reps !== null && s.reps > 0,
  );
  if (working.length === 0) return null;

  const allTop = working.every((s) => (s.reps as number) >= repHigh);
  const weighted = working.filter((s) => (s.weight ?? 0) > 0);
  if (allTop && weighted.length === working.length) {
    const midReps = Math.max(1, Math.round(repHigh * 0.66));
    return {
      sets: working.map((s) => ({ reps: midReps, weight: Math.round(((s.weight as number) + increment) * 10) / 10 })),
      reason: "increase-weight",
    };
  }
  const repLow = Math.max(1, Math.floor(repHigh * 0.66));
  const allAtLow = working.every((s) => (s.reps as number) >= repLow);
  if (allAtLow) {
    return {
      sets: working.map((s) => ({ reps: (s.reps as number) + 1, weight: s.weight ?? 0 })),
      reason: "increase-reps",
    };
  }
  return {
    sets: working.map((s) => ({ reps: s.reps as number, weight: s.weight ?? 0 })),
    reason: "repeat",
  };
}

/** Compact, locale-neutral set summary, e.g. "3×8 @135" (sets grouped by identical reps/weight). */
export function formatSetsSummary(sets: LoggedSet[]): string {
  const usable = sets.filter((s) => (s.reps ?? 0) > 0);
  if (usable.length === 0) return "—";
  const groups = new Map<string, number>();
  for (const s of usable) {
    const key = `${s.reps}×${s.weight ?? 0}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return [...groups.entries()]
    .map(([key, count]) => {
      const [reps, weight] = key.split("×");
      const w = Number(weight);
      return `${count}×${reps}${w > 0 ? ` @${weight}` : ""}`;
    })
    .join(" · ");
}
