import { apiClient } from "./apiClient";

export type AdminOverview = {
  users: number;
  verifiedUsers: number;
  workoutSessions: number;
  meals: number;
  foodScans: number;
  reminders: number;
  aiRequests: number;
  aiCostUsd: number;
};

export type AdminUser = {
  id: string;
  email: string;
  emailVerified: boolean;
  enabled: boolean;
  timezone?: string | null;
  workoutSessions: number;
  meals: number;
};

export const getAdminAccess = () => apiClient<{ admin: boolean }>("/admin/access");
export const getAdminOverview = () => apiClient<AdminOverview>("/admin/overview");
export const listAdminUsers = (limit = 100, offset = 0) =>
  apiClient<AdminUser[]>(`/admin/users?limit=${limit}&offset=${offset}`);
