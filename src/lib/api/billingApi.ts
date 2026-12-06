import { apiClient, json } from "./apiClient";

export type BillingConfig = { enabled: boolean };

export type MyPlan = {
  plan: string;
  status: string;
  currentPeriodEnd?: string | null;
};

export const getBillingConfig = () => apiClient<BillingConfig>("/billing/config");

export const getMyPlan = () => apiClient<MyPlan>("/billing/me");

/** Creates a Stripe-hosted checkout session and returns its URL (the browser navigates there). */
export const createCheckout = () =>
  apiClient<{ url: string }>("/billing/checkout", { method: "POST", ...json({}) });
