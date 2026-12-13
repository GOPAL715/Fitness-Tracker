import { apiClient, json } from "./apiClient";
const resource = "/meals";
export const listMeals = () => apiClient(resource);
export const getMeal = (id: string) => apiClient(`${resource}/${id}`);
export const createMeal = (payload: unknown) => apiClient(resource, { method: "POST", ...json(payload) });
export const updateMeal = (id: string, payload: unknown) => apiClient(`${resource}/${id}`, { method: "PUT", ...json(payload) });
export const deleteMeal = (id: string) => apiClient<void>(`${resource}/${id}`, { method: "DELETE" });
// No createMealItems helper: meal items are written atomically through /meals/complete below.
// The old helper posted a {mealId, items} body to a route that does not exist, with no callers.
export const completeMeal = (payload: unknown) => apiClient("/meals/complete", { method: "POST", ...json(payload) });

/** Creates a food owned by the caller (macros per 100 g). Rejects (409) on a duplicate own barcode. */
export const createCustomFood = <T>(payload: unknown) =>
  apiClient<T>("/foods/custom", { method: "POST", ...json(payload) });

/** Replaces an owned custom food's fields. Rejects (409) when the new barcode is already held. */
export const updateCustomFood = <T>(id: string, payload: unknown) =>
  apiClient<T>(`/foods/custom/${id}`, { method: "PUT", ...json(payload) });

/** Deletes one of the caller's own custom foods. Rejects (409) when logged meals reference it. */
export const deleteCustomFood = (id: string) =>
  apiClient<void>(`/foods/custom/${id}`, { method: "DELETE" });

/**
 * Resolves a scanned/typed barcode to a catalog food (Open Food Facts fallback server-side:
 * a valid-GTIN catalog miss is fetched and catalogued on first scan). Rejects (404) when the
 * code is unknown or carries no usable nutrition data.
 */
export const lookupBarcode = <T>(code: string) =>
  apiClient<T>(`/foods/barcode/${encodeURIComponent(code.trim())}`);
