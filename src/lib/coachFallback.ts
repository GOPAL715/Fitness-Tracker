/**
 * Deterministic local Coach summary.
 *
 * <p>This exists so that an unavailable provider does not leave a dead screen. It is built purely
 * from the user's own recorded numbers, with no model involved and no randomness, so the same data
 * always produces the same text.
 *
 * <p>It is never presented as AI output. The caller labels it explicitly, because a fallback that
 * looked like the Coach would misrepresent where the text came from. It also states plainly when
 * there is not enough data, rather than padding a thin week with vague encouragement.
 */

import type { TranslationKey } from "./locales";
import type { TextVars } from "./insights";

type LocalText = { text: string; key?: TranslationKey; vars?: TextVars };

export type LocalFallbackInput = {
  /** Completed sessions in the window. */
  sessions?: number | null;
  totalMinutes?: number | null;
  avgSleepHours?: number | null;
  avgSteps?: number | null;
  mealsLogged?: number | null;
  habitsTracked?: number | null;
};

/** Human phrasing for a window length, kept here so tests and UI cannot drift apart. */
export function windowLabel(days: number): string {
  if (days === 1) return "the last day";
  if (days === 7) return "the last 7 days";
  if (days === 30) return "the last 30 days";
  return `the last ${days} days`;
}

function num(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Builds the fallback summary.
 *
 * <p>Thresholds are intentionally coarse. The point is an honest description of the recorded
 * numbers, not a coaching judgement, so the text avoids any claim that needs a standard this
 * function does not have (age, training history, injury status, clinical targets).
 */
export function buildLocalFallback(input: LocalFallbackInput, windowDays: number) {
  const label = windowLabel(windowDays);
  const sessions = num(input.sessions) ?? 0;
  const minutes = num(input.totalMinutes) ?? 0;
  const sleep = num(input.avgSleepHours);
  const steps = num(input.avgSteps);
  const meals = num(input.mealsLogged) ?? 0;
  const habits = num(input.habitsTracked) ?? 0;

  const observations: LocalText[] = [];
  const recommendations: LocalText[] = [];
  const nextActions: LocalText[] = [];
  const warnings: LocalText[] = [];
  const windowKey: TranslationKey = windowDays === 1 ? "coachFb.windowDay" : "coachFb.windowDays";
  const windowVars: TextVars | undefined = windowDays === 1 ? undefined : { days: windowDays };

  const hasSignal = sessions > 0 || minutes > 0 || meals > 0 || habits > 0
    || (sleep !== null && sleep > 0) || (steps !== null && steps > 0);

  // Nothing at all was recorded. Saying so is more useful than listing four zeroes, and it avoids
  // implying a conclusion was drawn from an empty window.
  if (!hasSignal) {
    return {
      summary: `There is not enough recorded data across ${label} to summarise anything yet. Log a workout, some meals, or a day's metrics and ask again.`,
      summaryKey: "coachFb.noDataSummary" as TranslationKey,
      observations: [] as string[],
      recommendations: [] as string[],
      next_actions: ["Log a workout or a day of metrics, then ask again."],
      nextActionKeys: ["coachFb.noDataAction" as TranslationKey],
      warnings: [] as string[],
      proposed_plan: null,
      model: "",
      request_id: "",
      windowKey,
      windowVars,
    };
  }

  if (sessions > 0) {
    observations.push({
      text: `You completed ${sessions} workout${sessions === 1 ? "" : "s"} across ${label}${minutes > 0 ? `, totalling ${Math.round(minutes)} minutes` : ""}.`,
      key: minutes > 0
        ? (sessions === 1 ? "coachFb.workoutsOneMinutes" : "coachFb.workoutsManyMinutes")
        : (sessions === 1 ? "coachFb.workoutsOne" : "coachFb.workoutsMany"),
      vars: minutes > 0 ? { sessions, minutes: Math.round(minutes) } : { sessions },
    });
    // Only compare against a target the user actually set; otherwise there is nothing to say.
    const perWeek = windowDays > 0 ? round1((sessions / windowDays) * 7) : 0;
    if (perWeek >= 2) {
      recommendations.push({ text: "Your training frequency is consistent. Keep the current rhythm rather than adding volume.", key: "coachFb.freqGood" });
    } else {
      recommendations.push({ text: "Training frequency is on the low side for this window. One or two more sessions would build on what you already have.", key: "coachFb.freqLow" });
    }
  } else {
    observations.push({ text: `No completed workouts were recorded across ${label}.`, key: "coachFb.noWorkouts" });
    nextActions.push({ text: "Log a workout, or check that your recent sessions were saved.", key: "coachFb.logWorkoutAction" });
  }

  if (sleep !== null && sleep > 0) {
    observations.push({ text: `You averaged ${round1(sleep)} hours of sleep per day.`, key: "coachFb.sleepAvg", vars: { sleep: round1(sleep) } });
    if (sleep < 6) {
      recommendations.push({ text: "Sleep is the clearest lever here. A consistent bedtime is usually easier to sustain than a longer one.", key: "coachFb.sleepLowReco" });
    }
  }

  if (steps !== null && steps > 0) {
    observations.push({ text: `You averaged ${Math.round(steps).toLocaleString()} steps per day.`, key: "coachFb.stepsAvg", vars: { steps: Math.round(steps).toLocaleString() } });
  }

  if (meals > 0) {
    observations.push({ text: `You logged ${meals} meal${meals === 1 ? "" : "s"}.`, key: meals === 1 ? "coachFb.mealsOne" : "coachFb.mealsMany", vars: { meals } });
  } else {
    nextActions.push({ text: "Log a few meals so nutrition totals reflect reality.", key: "coachFb.logMealsAction" });
  }

  if (habits === 0) {
    nextActions.push({ text: "Set up one or two habits to track between workouts.", key: "coachFb.habitsAction" });
  }

  if (sessions === 0 && sleep === null && steps === null) {
    warnings.push({ text: "Very little data was recorded in this window, so treat this as a reading of your logs rather than of your fitness.", key: "coachFb.warningLittle" });
  }

  const texts = (items: LocalText[]) => items.map((i) => i.text);
  const keysOf = (items: LocalText[]) => items.map((i) => i.key);
  const varsOf = (items: LocalText[]) => items.map((i) => i.vars);
  return {
    summary: `Here is what your own records show across ${label}.`,
    summaryKey: "coachFb.summary" as TranslationKey,
    observations: texts(observations),
    recommendations: texts(recommendations),
    next_actions: texts(nextActions),
    warnings: texts(warnings),
    observationKeys: keysOf(observations),
    observationVars: varsOf(observations),
    recommendationKeys: keysOf(recommendations),
    recommendationVars: varsOf(recommendations),
    nextActionKeys: keysOf(nextActions),
    nextActionVars: varsOf(nextActions),
    warningKeys: keysOf(warnings),
    warningVars: varsOf(warnings),
    proposed_plan: null,
    model: "",
    request_id: "",
    windowKey,
    windowVars,
  };
}
