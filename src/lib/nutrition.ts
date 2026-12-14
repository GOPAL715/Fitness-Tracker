import type { Food } from "./types";
import { round } from "./utils";

export type NutritionValues = {
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  sugar_g: number;
  sodium_mg: number;
  // Null (or absent) means "not recorded" for this food, which is never the same as zero.
  vitamin_c_mg?: number | null;
  calcium_mg?: number | null;
  iron_mg?: number | null;
  potassium_mg?: number | null;
  vitamin_a_ug?: number | null;
};

const EMPTY: NutritionValues = {
  calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 0,
  vitamin_c_mg: null, calcium_mg: null, iron_mg: null, potassium_mg: null, vitamin_a_ug: null,
};

/**
 * Nutrition for a portion of a food, derived from its per-100g values.
 *
 * <p>The catalog holds calories and every macro per 100 g, so a portion is
 * per100g * grams / 100. This is the same formula the server applies in
 * NutritionCalculator and the same one the composite meal endpoint uses, so a draft preview here
 * and the meal the server stores cannot disagree.
 *
 * <p>The food's serving_size is display metadata and is deliberately not consulted. It used to act as a
 * divisor on the server while the browser divided by 100, so any food catalogued at other than
 * exactly 100 g produced a stored total that did not match the one shown.
 *
 * <p>A non-positive or non-finite portion weight yields zeros rather than negative nutrition, and a
 * missing macro reads as zero, so no input can poison a daily total with NaN or a negative.
 */
export function calculateNutrition(food: Food, grams: number): NutritionValues {
  if (!Number.isFinite(grams) || grams <= 0) return { ...EMPTY };
  const f = grams / 100;
  const per = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  // Micronutrients preserve "not recorded": a missing value stays null through the portion
  // maths instead of turning into a confident zero in the UI.
  const micro = (v: number | null | undefined) =>
    typeof v === "number" && Number.isFinite(v) ? round(v * f, 2) : null;
  return {
    calories: round(per(food.calories) * f, 2),
    protein_g: round(per(food.protein_g) * f, 2),
    carbs_g: round(per(food.carbs_g) * f, 2),
    fat_g: round(per(food.fat_g) * f, 2),
    fiber_g: round(per(food.fiber_g) * f, 2),
    sugar_g: round(per(food.sugar_g) * f, 2),
    sodium_mg: round(per(food.sodium_mg) * f, 2),
    vitamin_c_mg: micro(food.vitamin_c_mg),
    calcium_mg: micro(food.calcium_mg),
    iron_mg: micro(food.iron_mg),
    potassium_mg: micro(food.potassium_mg),
    vitamin_a_ug: micro(food.vitamin_a_ug),
  };
}
/** Sums portions at the same two-decimal scale the server persists, so the two agree exactly. */

export function sumNutrition(items: NutritionValues[]): NutritionValues {
  const addNullable = (a: number | null | undefined, b: number | null | undefined) => {
    const left = typeof a === "number" && Number.isFinite(a) ? a : null;
    const right = typeof b === "number" && Number.isFinite(b) ? b : null;
    if (left === null) return right;
    if (right === null) return left;
    return round(left + right, 2);
  };
  return items.reduce(
    (acc, n) => ({
      calories: round(acc.calories + n.calories, 2),
      protein_g: round(acc.protein_g + n.protein_g, 2),
      carbs_g: round(acc.carbs_g + n.carbs_g, 2),
      fat_g: round(acc.fat_g + n.fat_g, 2),
      fiber_g: round(acc.fiber_g + n.fiber_g, 2),
      sugar_g: round(acc.sugar_g + n.sugar_g, 2),
      sodium_mg: round(acc.sodium_mg + n.sodium_mg, 2),
      vitamin_c_mg: addNullable(acc.vitamin_c_mg, n.vitamin_c_mg),
      calcium_mg: addNullable(acc.calcium_mg, n.calcium_mg),
      iron_mg: addNullable(acc.iron_mg, n.iron_mg),
      potassium_mg: addNullable(acc.potassium_mg, n.potassium_mg),
      vitamin_a_ug: addNullable(acc.vitamin_a_ug, n.vitamin_a_ug),
    }),
    { ...EMPTY }
  );
}

/** Case-insensitive match of an identified food name against the database. */
export function matchFood(name: string, foods: Food[]): Food | null {
  const needle = name.trim().toLowerCase();
  if (!needle) return null;

  const exact = foods.find((f) => f.name.toLowerCase() === needle);
  if (exact) return exact;

  const partial = foods.find(
    (f) => f.name.toLowerCase().includes(needle) || needle.includes(f.name.toLowerCase())
  );
  if (partial) return partial;

  const words = needle.split(/\s+/).filter((w) => w.length > 3);
  let best: { food: Food; score: number } | null = null;
  for (const f of foods) {
    const fname = f.name.toLowerCase();
    const score = words.reduce((s, w) => (fname.includes(w) ? s + 1 : s), 0);
    if (score > 0 && (!best || score > best.score)) best = { food: f, score };
  }
  return best?.food ?? null;
}

export function isValidImageFile(file: File): { ok: boolean; reason?: string } {
  const allowed = ["image/jpeg", "image/png", "image/webp"];
  if (!allowed.includes(file.type)) return { ok: false, reason: "Please choose a JPEG, PNG or WebP image." };
  if (file.size > 8 * 1024 * 1024) return { ok: false, reason: "That image is larger than 8 MB. Please choose a smaller photo." };
  return { ok: true };
}

/** Downscales an image in the browser so uploads and AI calls stay cheap. */
export async function compressImage(file: File, maxDimension = 1024, quality = 0.82): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 1_500_000) return file;

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/jpeg", quality)
    );
    return blob ?? file;
  } catch {
    return file;
  }
}


