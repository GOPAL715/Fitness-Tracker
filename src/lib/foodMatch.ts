/**
 * Conservative food-name matching shared by the scanner UI.
 *
 * <p>The backend ({@code FoodNameMatcher.java}) uses the same rules. A wrong automatic match stores
 * the wrong calories for every gram of the portion, so an ambiguous name is left unmatched and the
 * user chooses it in the review UI.
 */
const FORM_WORDS = new Set(["slice", "sliced", "piece", "pieces", "chopped", "diced", "mashed"]);

const SIGNIFICANT = new Set([
  "white", "brown", "whole", "wheat", "plain", "nonfat", "lowfat", "skim", "dried", "fried",
  "grilled", "roasted", "boiled", "steamed", "cooked", "enriched", "unenriched", "salted",
  "sweetened", "ground", "instant", "powder", "reduced", "calorie",
]);

const BENIGN = new Set([
  "raw", "fresh", "ripe", "frozen", "canned", "drained", "juice", "pack", "with", "without",
  "skin", "all", "commercial", "varieties", "seedless",
]);

export function normalizeFoodName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

/** Singularise and drop portion words, but keep nutrition-significant qualifiers. */
export function canonicalFoodName(value: string): string {
  return normalizeFoodName(value)
    .split(" ")
    .filter(Boolean)
    .map((word) => {
      if (word.length > 3 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
      if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
      return word;
    })
    // Singularising "slices" produces "slice": drop form words after that step too.
    .filter((word) => !FORM_WORDS.has(word))
    .join(" ");
}

/** Returns the catalog food only when the name resolves unambiguously; otherwise null. */
export function findCatalogFood<T extends { id: string; name: string }>(
  detectedName: string,
  foods: T[]
): T | null {
  const queryCanonical = canonicalFoodName(detectedName);
  if (!queryCanonical || !foods.length) return null;

  const exact = foods.filter((food) => canonicalFoodName(food.name) === queryCanonical);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;

  const queryTokens = new Set(queryCanonical.split(" ").filter(Boolean));
  let bestExtras = Infinity;
  let best: T[] = [];
  for (const food of foods) {
    const tokens = canonicalFoodName(food.name).split(" ").filter(Boolean);
    if (!tokens.length || !queryTokens.size || !Array.from(queryTokens).every((t) => tokens.includes(t))) continue;
    const extras = tokens.filter((t) => !queryTokens.has(t));
    if (!extras.every((t) => queryTokens.has(t) || BENIGN.has(t))) continue;
    if (extras.some((t) => SIGNIFICANT.has(t))) continue;
    if (extras.length < bestExtras) { bestExtras = extras.length; best = [food]; }
    else if (extras.length === bestExtras) best.push(food);
  }
  return best.length === 1 ? best[0] : null;
}
