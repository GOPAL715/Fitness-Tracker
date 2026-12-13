/**
 * Apple Health `export.xml` -> daily-metrics CSV conversion.
 *
 * <p>iPhone users can export their whole history (Health app → profile →
 * Export Health Data → unzip `export.xml`). This parses that file in the
 * browser and aggregates the records AI FitTrack's CSV import already accepts:
 * steps (sum), sleep (asleep hours by start day), resting heart rate and HRV
 * (daily averages), active energy (kcal sum) and workout minutes (sum).
 * Parsing happens locally; only the aggregated daily CSV is uploaded.
 *
 * <p>Very large exports (years of data) can take a while to parse — the caller
 * surfaces that honestly instead of pretending otherwise.
 */

type DayAgg = {
  steps: number;
  sleepSeconds: number;
  rhrSum: number;
  rhrCount: number;
  hrvSum: number;
  hrvCount: number;
  caloriesBurned: number;
  activeMinutes: number;
};

/** Parses Apple's "2026-01-01 08:00:00 +0530" timestamps into a Date. */
export function parseAppleDate(raw: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ ](\d{2}:\d{2}:\d{2})\s*([+-])(\d{2})(\d{2})$/.exec(raw.trim());
  if (!m) {
    const fallback = Date.parse(raw);
    return Number.isNaN(fallback) ? null : new Date(fallback);
  }
  const ms = Date.parse(`${m[1]}T${m[2]}${m[3]}${m[4]}:${m[5]}`);
  return Number.isNaN(ms) ? null : new Date(ms);
}

function dayKey(startDate: string): string | null {
  const day = startDate.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function appleHealthToCsv(xmlText: string): { csv: string; days: number } {
  const doc = new DOMParser().parseFromString(xmlText, "text/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    throw new Error("That file is not a readable Apple Health export.xml.");
  }
  const days = new Map<string, DayAgg>();
  const agg = (day: string): DayAgg => {
    let a = days.get(day);
    if (!a) {
      a = { steps: 0, sleepSeconds: 0, rhrSum: 0, rhrCount: 0, hrvSum: 0, hrvCount: 0, caloriesBurned: 0, activeMinutes: 0 };
      days.set(day, a);
    }
    return a;
  };

  const records = doc.getElementsByTagName("Record");
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const type = rec.getAttribute("type") ?? "";
    const start = rec.getAttribute("startDate") ?? "";
    const day = dayKey(start);
    if (!day) continue;
    const value = Number(rec.getAttribute("value"));
    switch (type) {
      case "HKQuantityTypeIdentifierStepCount":
        if (Number.isFinite(value) && value > 0) agg(day).steps += value;
        break;
      case "HKQuantityTypeIdentifierRestingHeartRate":
        if (Number.isFinite(value) && value > 0) { const a = agg(day); a.rhrSum += value; a.rhrCount++; }
        break;
      case "HKQuantityTypeIdentifierHeartRateVariabilitySDNN":
        if (Number.isFinite(value) && value > 0) { const a = agg(day); a.hrvSum += value; a.hrvCount++; }
        break;
      case "HKQuantityTypeIdentifierActiveEnergyBurned":
        if (Number.isFinite(value) && value > 0) agg(day).caloriesBurned += value;
        break;
      case "HKCategoryTypeIdentifierSleepAnalysis": {
        const v = (rec.getAttribute("value") ?? "").toUpperCase();
        if (!v.includes("ASLEEP")) break;
        const from = parseAppleDate(start);
        const to = parseAppleDate(rec.getAttribute("endDate") ?? "");
        if (from && to && to > from) agg(day).sleepSeconds += (to.getTime() - from.getTime()) / 1000;
        break;
      }
      default:
        break;
    }
  }

  const workouts = doc.getElementsByTagName("Workout");
  for (let i = 0; i < workouts.length; i++) {
    const w = workouts[i];
    const day = dayKey(w.getAttribute("startDate") ?? "");
    const duration = Number(w.getAttribute("duration"));
    if (day && Number.isFinite(duration) && duration > 0) agg(day).activeMinutes += duration;
  }

  const header = "metric_date,steps,sleep_hours,water_oz,calories_burned,resting_heart_rate,hrv,active_minutes";
  const rows = [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, a]) => [
      day,
      a.steps > 0 ? String(Math.round(a.steps)) : "",
      a.sleepSeconds > 0 ? String(round1(a.sleepSeconds / 3600)) : "",
      "",
      a.caloriesBurned > 0 ? String(Math.round(a.caloriesBurned)) : "",
      a.rhrCount > 0 ? String(Math.round(a.rhrSum / a.rhrCount)) : "",
      a.hrvCount > 0 ? String(round1(a.hrvSum / a.hrvCount)) : "",
      a.activeMinutes > 0 ? String(Math.round(a.activeMinutes)) : "",
    ].join(","));
  return { csv: [header, ...rows].join("\n") + "\n", days: rows.length };
}
