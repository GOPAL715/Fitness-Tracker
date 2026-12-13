import { apiClient, json } from "./apiClient";
const resources = ["workouts", "workout-sessions", "workout-templates", "workout-template-exercises", "exercise-sets", "plan-sessions"] as const;
type Resource = typeof resources[number];
const resourceApi = <T,>(resource: Resource) => ({
  list: () => apiClient<T>(`/${resource}`),
  get: (id: string) => apiClient<T>(`/${resource}/${id}`),
  create: (payload: unknown) => apiClient<T>(`/${resource}`, { method: "POST", ...json(payload) }),
  update: (id: string, payload: unknown) => apiClient<T>(`/${resource}/${id}`, { method: "PUT", ...json(payload) }),
  remove: (id: string) => apiClient<void>(`/${resource}/${id}`, { method: "DELETE" }),
});
export const workoutsApi = resourceApi<unknown>("workouts");
export const workoutSessionsApi = resourceApi<unknown>("workout-sessions");
export const workoutTemplatesApi = resourceApi<unknown>("workout-templates");
// No resourceApi for workout-template-exercises / exercise-sets: session and template children
// are written through the composite endpoints below (and the one routable child POST, template
// exercise appends, goes through the data adapter from the library). A generic CRUD surface
// here would 404 on update/remove, so it was removed rather than left as a trap.
export const completeWorkoutSession = (payload: unknown) => apiClient("/workout-sessions/complete", { method: "POST", ...json(payload) });
export const completeWorkoutTemplate = (payload: unknown) => apiClient("/workout-templates/complete", { method: "POST", ...json(payload) });
/**
 * Replaces an existing template and its exercises in a single transaction.
 *
 * <p>Used for edits so a rejected exercise cannot leave the template with no exercises, which is what
 * a separate update-then-delete-then-insert sequence allowed.
 */
export const updateWorkoutTemplate = (id: string, payload: unknown) => apiClient(`/workout-templates/${id}/complete`, { method: "PUT", ...json(payload) });
export const planSessionsApi = resourceApi<unknown>("plan-sessions");
