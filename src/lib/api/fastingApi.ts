import { apiClient, json } from "./apiClient";

export type FastingPeriod = {
  id: string;
  started_at: string;
  ended_at: string | null;
  target_hours: number;
  duration_minutes: number;
  running: boolean;
};

export const listFasting = () => apiClient<FastingPeriod[]>("/fasting");

export const startFasting = (targetHours: number) =>
  apiClient<FastingPeriod>("/fasting/start", { method: "POST", ...json({ target_hours: targetHours }) });

export const endFasting = (id: string) =>
  apiClient<FastingPeriod>(`/fasting/${id}/end`, { method: "POST", ...json({}) });

export const deleteFasting = (id: string) =>
  apiClient(`/fasting/${id}`, { method: "DELETE" });
