/**
 * Display-unit preferences. Storage stays imperial everywhere (lb / inches / miles — the
 * catalog and every existing row already use them); conversion happens only at the surface,
 * so toggling units never rewrites data.
 */
export type Units = "imperial" | "metric";

export function normalizeUnits(value: string | null | undefined): Units {
  return value === "metric" ? "metric" : "imperial";
}

const LB_TO_KG = 0.45359237;
const IN_TO_CM = 2.54;
const MI_TO_KM = 1.609344;

const round1 = (n: number) => Math.round(n * 10) / 10;

export function weightUnit(units: Units): "lb" | "kg" {
  return units === "metric" ? "kg" : "lb";
}

export function toDisplayWeight(lb: number, units: Units): number {
  return units === "metric" ? round1(lb * LB_TO_KG) : lb;
}

export function fromDisplayWeight(value: number, units: Units): number {
  return units === "metric" ? value / LB_TO_KG : value;
}

export function formatWeight(lb: number | null | undefined, units: Units): string {
  if (lb == null || !Number.isFinite(lb)) return "—";
  return String(toDisplayWeight(lb, units));
}

export function lengthUnit(units: Units): "in" | "cm" {
  return units === "metric" ? "cm" : "in";
}

export function toDisplayLength(inches: number, units: Units): number {
  return units === "metric" ? round1(inches * IN_TO_CM) : inches;
}

export function fromDisplayLength(value: number, units: Units): number {
  return units === "metric" ? value / IN_TO_CM : value;
}

export function formatLength(inches: number | null | undefined, units: Units): string {
  if (inches == null || !Number.isFinite(inches)) return "—";
  return String(toDisplayLength(inches, units));
}

export function distanceUnit(units: Units): "miles" | "km" {
  return units === "metric" ? "km" : "miles";
}

export function toDisplayDistance(miles: number, units: Units): number {
  return units === "metric" ? round1(miles * MI_TO_KM) : round1(miles);
}
