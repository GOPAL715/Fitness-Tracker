import { apiClient, json } from "./apiClient";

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
  plan?: string;
  admin?: boolean;
  workoutSessions: number;
  meals: number;
};

export const getAdminAccess = () => apiClient<{ admin: boolean }>("/admin/access");
export const getAdminOverview = () => apiClient<AdminOverview>("/admin/overview");
export const listAdminUsers = (limit = 100, offset = 0) =>
  apiClient<AdminUser[]>(`/admin/users?limit=${limit}&offset=${offset}`);

export const updateAdminUser = (id: string, changes: Record<string, unknown>) =>
  apiClient<Record<string, unknown>>(`/admin/users/${id}`, { method: "PUT", ...json(changes) });

export const deleteAdminUser = (id: string) =>
  apiClient<{ deleted: boolean }>(`/admin/users/${id}`, { method: "DELETE" });

/** Full JSON backup document (every account export). Admin-only, server-enforced. */
export const downloadAdminBackup = () => apiClient<unknown>("/admin/backup");
