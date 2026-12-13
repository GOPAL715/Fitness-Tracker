import { apiClient, json } from "./apiClient";
import type { TrackPoint } from "../geo";

export type ActivitySummary = {
  id: string;
  activity_type: string;
  title: string | null;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  distance_m: number;
  point_count: number;
};

export type ActivityTrack = ActivitySummary & { points: TrackPoint[] };

export type CreateActivityInput = {
  activity_type: string;
  title?: string;
  started_at: string;
  ended_at: string;
  points: TrackPoint[];
};

export const listActivities = () => apiClient<ActivitySummary[]>("/activities");

export const getActivity = (id: string) => apiClient<ActivityTrack>(`/activities/${id}`);

export const createActivity = (input: CreateActivityInput) =>
  apiClient<ActivityTrack>("/activities", { method: "POST", ...json(input) });

export const deleteActivity = (id: string) =>
  apiClient(`/activities/${id}`, { method: "DELETE" });
