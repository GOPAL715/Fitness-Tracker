import { describe, expect, it } from "vitest";
import { canonicalFoodName, findCatalogFood } from "../src/lib/foodMatch";

const catalog = [
  { id: "banana", name: "Bananas, raw" },
  { id: "egg-white", name: "Egg, white, raw, fresh" },
  { id: "berry", name: "Blueberries, raw" },
  { id: "rice-raw", name: "Rice, white, long-grain, raw, enriched" },
  { id: "rice-cooked", name: "Rice, white, long-grain, cooked, unenriched" },
];

describe("conservative scanner food matching", () => {
  it("resolves common vision phrases", () => {
    expect(findCatalogFood("banana slices", catalog)?.id).toBe("banana");
    expect(findCatalogFood("blueberries", catalog)?.id).toBe("berry");
    expect(findCatalogFood("egg white", catalog)?.id).toBe("egg-white");
    expect(findCatalogFood("Bananas, raw", catalog)?.id).toBe("banana");
  });

  it("never guesses a nutrition-significant qualifier", () => {
    expect(findCatalogFood("rice", catalog)).toBeNull();
    expect(findCatalogFood("brown rice", catalog)).toBeNull();
    expect(findCatalogFood("white rice", catalog)).toBeNull();
  });

  it("leaves ambiguous names unmatched", () => {
    const eggs = [
      { id: "fried", name: "Egg, whole, cooked, fried" },
      { id: "omelet", name: "Egg, whole, cooked, omelet" },
    ];
    expect(findCatalogFood("egg", eggs)).toBeNull();
    expect(findCatalogFood("unknown food", catalog)).toBeNull();
  });

  it("keeps qualifiers but drops portion words in canonicalisation", () => {
    expect(canonicalFoodName("Banana slices")).toBe("banana");
    expect(canonicalFoodName("whole wheat bread pieces")).toBe("whole wheat bread");
  });
});
