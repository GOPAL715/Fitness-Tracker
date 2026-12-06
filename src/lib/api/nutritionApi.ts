import { apiClient, json } from "./apiClient";
const resource = "/meals";
export const listMeals = () => apiClient(resource);
export const getMeal = (id: string) => apiClient(`${resource}/${id}`);
export const createMeal = (payload: unknown) => apiClient(resource, { method: "POST", ...json(payload) });
export const updateMeal = (id: string, payload: unknown) => apiClient(`${resource}/${id}`, { method: "PUT", ...json(payload) });
export const deleteMeal = (id: string) => apiClient<void>(`${resource}/${id}`, { method: "DELETE" });
export const createMealItems = (mealId: string, items: unknown[]) => apiClient("/meal-items", { method: "POST", ...json({ mealId, items }) });
export const completeMeal = (payload: unknown) => apiClient("/meals/complete", { method: "POST", ...json(payload) });

/** Resolves a scanned/typed barcode to a catalog food. Rejects (404) when the code is unknown. */
export const lookupBarcode = <T>(code: string) =>
  apiClient<T>(`/foods/barcode/${encodeURIComponent(code.trim())}`);
