import { enqueue, newOpId } from "../offline/mutationQueue";
import { translate, isLocale, LOCALE_STORAGE_KEY, type TranslationKey } from "../locales/en";
import { isRunningInNativeShell } from "../nativeShell";

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") ?? "http://localhost:8080/api/v1";

const storage = typeof localStorage === "undefined" ? null : localStorage;
let accessToken: string | null = storage?.getItem("fittrack_access_token") ?? null;
let refreshToken: string | null = storage?.getItem("fittrack_refresh_token") ?? null;
let onUnauthorized: (() => void) | null = null;

/**
 * Native session broker exposed by the Android shell's FitTrackHealth plugin. The backend rotates
 * refresh tokens and revokes the whole family if an old one is presented again, so inside that
 * shell the native store (shared with the background health worker) is the single owner of token
 * rotation: the web layer mirrors pairs into it, refreshes through it, and adopts what it rotated.
 * Older shells / iOS do not implement these methods, so every call is optional and falls back to
 * the plain fetch-based flow below.
 */
type NativeAuthBridge = {
  storeAuth?: (args: { accessToken: string | null; refreshToken: string | null; baseUrl: string }) => Promise<unknown>;
  getAuthState?: () => Promise<{ accessToken?: string | null; refreshToken?: string | null }>;
  refreshAuth?: () => Promise<{ ok?: boolean; accessToken?: string | null; refreshToken?: string | null }>;
};

function nativeAuthBridge(): NativeAuthBridge | null {
  if (!isRunningInNativeShell()) return null;
  const capacitor = (globalThis as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
  return (capacitor?.Plugins?.FitTrackHealth as NativeAuthBridge | undefined) ?? null;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: unknown) {
    super(message); this.name = "ApiError";
  }
}

export function setAuthTokens(access: string | null, refresh?: string | null, options: { skipNative?: boolean } = {}) {
  // `null` clears the refresh token too (sign-out); only `undefined` keeps the current one.
  accessToken = access; refreshToken = refresh === undefined ? refreshToken : refresh;
  if (access) storage?.setItem("fittrack_access_token", access);
  else storage?.removeItem("fittrack_access_token");
  if (refresh !== undefined) {
    if (refresh) storage?.setItem("fittrack_refresh_token", refresh);
    else storage?.removeItem("fittrack_refresh_token");
  }
  // Mirror the pair into the native broker so the background health worker can use (and rotate)
  // it. Sign-out (both null) clears the native store and disarms the worker there.
  if (!options.skipNative) {
    const bridge = nativeAuthBridge();
    if (bridge?.storeAuth) {
      void Promise.resolve(
        bridge.storeAuth({ accessToken: access, refreshToken: refreshToken, baseUrl: API_BASE_URL }),
      ).catch(() => {});
    }
  }
}
export function getAccessToken() { return accessToken; }
export function getRefreshToken() { return refreshToken; }
export function setUnauthorizedHandler(handler: () => void) { onUnauthorized = handler; }

/**
 * Adopts the token pair the native broker currently holds (it may have rotated while the app was
 * in the background). Returns true when the in-memory/localStorage pair changed. Never pushes the
 * adopted pair back to the broker.
 */
export async function adoptNativeAuthState(): Promise<boolean> {
  const bridge = nativeAuthBridge();
  if (!bridge?.getAuthState) return false;
  try {
    const state = await bridge.getAuthState();
    const access = state?.accessToken || null;
    const refresh = state?.refreshToken || null;
    if (!access) return false;
    if (access === accessToken && (!refresh || refresh === refreshToken)) return false;
    setAuthTokens(access, refresh ?? refreshToken ?? null, { skipNative: true });
    return true;
  } catch { return false; }
}

async function refreshSession() {
  const bridge = nativeAuthBridge();
  if (bridge?.refreshAuth) {
    try {
      const result = await bridge.refreshAuth();
      if (result?.ok && result.accessToken) {
        setAuthTokens(result.accessToken, result.refreshToken ?? refreshToken, { skipNative: true });
        return true;
      }
      if (result && result.ok === false) return false;
    } catch {
      // An older shell without the broker (or a bridge error): fall back to the web refresh.
    }
  }
  if (!refreshToken) return false;
  try {
    const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken }),
    });
    if (!response.ok) return false;
    const body = unwrap<any>(await response.json());
    setAuthTokens(body.access_token ?? body.accessToken, body.refresh_token ?? body.refreshToken);
    return true;
  } catch { return false; }
}

function unwrap<T>(value: any): T {
  return (value?.data ?? value?.result ?? value) as T;
}

/** Stable server error codes that have a localized generic message (see locales/en.ts). */
const LOCALIZED_ERROR_CODES: Record<string, TranslationKey> = {
  not_found: "error.code.notFound",
  validation_failed: "error.code.validationFailed",
  malformed_body: "error.code.malformedBody",
  invalid_request: "error.code.invalidRequest",
  invalid_parameter: "error.code.invalidParameter",
  rate_limited: "error.code.rateLimited",
  conflict: "error.code.conflict",
  forbidden: "error.code.forbidden",
  timezone_required: "error.code.timezoneRequired",
  ai_quota_exceeded: "error.code.aiQuotaExceeded",
  internal_error: "error.code.internalError",
  request_failed: "error.code.requestFailed",
  network_timeout: "error.code.networkTimeout",
};

/**
 * Localizes generic server errors for non-English locales when that dictionary is
 * already loaded; English and unmapped codes keep the server's own message verbatim
 * (specific messages with field detail stay server-authored, as before).
 */
function localizedErrorMessage(code: unknown, fallback: string): string {
  if (typeof code !== "string") return fallback;
  const key = LOCALIZED_ERROR_CODES[code];
  if (!key) return fallback;
  try {
    const locale = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (!isLocale(locale) || locale === "en") return fallback;
    const translated = translate(locale, key);
    return translated !== key ? translated : fallback;
  } catch {
    return fallback;
  }
}

export async function apiClient<T = unknown>(path: string, options: RequestInit & { retry?: boolean; timeoutMs?: number } = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && options.body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  const url = `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const timeoutMs = options.timeoutMs ?? (options.body instanceof FormData ? 120_000 : 30_000);
  const method = (options.method ?? "GET").toUpperCase();
  let timedOut = false;

  const fetchOnce = async (): Promise<Response> => {
    const controller = new AbortController();
    timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    const onCallerAbort = () => controller.abort();
    if (options.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener("abort", onCallerAbort, { once: true });
    }
    try {
      return await fetch(url, { ...options, headers, signal: controller.signal });
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onCallerAbort);
    }
  };

  let response: Response;
  try {
    try {
      response = await fetchOnce();
    } catch (firstError) {
      // One retry for idempotent reads (cold-start hiccups are the common case);
      // caller-initiated aborts are never retried.
      if (method !== "GET" || options.signal?.aborted) throw firstError;
      await new Promise((resolve) => setTimeout(resolve, 800));
      response = await fetchOnce();
    }
  }
  catch (error) {
    if (options.signal?.aborted) throw error;
    // Network failure on a mutation: persist it in the offline queue (the same IndexedDB
    // queue workout sessions use) instead of losing the user's change. Auth calls and
    // multipart uploads never queue — they cannot be replayed verbatim safely.
    if (await tryQueueOffline(path, options)) {
      throw new ApiError(0, "You are offline. This change was queued and will sync when you reconnect.", "queued_offline");
    }
    if (timedOut) {
      throw new ApiError(0, localizedErrorMessage("network_timeout", "The server took too long to respond. Please try again."), "network_timeout");
    }
    throw new ApiError(0, "Unable to reach the server. Check your connection and try again.");
  }
  if (response.status === 401 && options.retry !== false && await refreshSession()) return apiClient<T>(path, { ...options, retry: false });
  if (response.status === 401) { setAuthTokens(null, null); onUnauthorized?.(); }
  const payload = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const serverMessage = payload?.message ?? payload?.error ?? "The request failed.";
    throw new ApiError(response.status, localizedErrorMessage(payload?.code, serverMessage), payload?.code, payload);
  }
  return unwrap<T>(payload);
}

export const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body) });

type QueueMethod = "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * Persists a failed mutation for replay on reconnect. Returns false when the request is not
 * queueable: reads, auth endpoints (credentials must never be queued/replayed), multipart
 * uploads, already-handled workout-session submissions (workoutSync owns its queue), and
 * non-JSON bodies. The idempotency key rides along on replay via the existing drain path.
 */
async function tryQueueOffline(path: string, options: RequestInit): Promise<boolean> {
  const rawMethod = (options.method ?? "GET").toUpperCase();
  if (rawMethod === "GET" || rawMethod === "HEAD") return false;
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(rawMethod)) return false;
  const method = rawMethod as QueueMethod;
  if (path.startsWith("/auth/") || path.includes("/workout-sessions/complete")) return false;
  if (options.body instanceof FormData) return false;
  let payload: unknown;
  if (typeof options.body === "string") {
    try { payload = JSON.parse(options.body); } catch { return false; }
  } else if (options.body != null) {
    return false;
  }
  try {
    await enqueue({ opId: newOpId(), resource: path.startsWith("/") ? path : `/${path}`, method, payload });
    return true;
  } catch {
    return false;
  }
}

/** Fetches a binary payload (e.g. the caller's avatar) with the same auth/refresh rules. */
export async function apiClientBlob(path: string): Promise<Blob> {
  const headers = new Headers();
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`, { headers });
  } catch {
    throw new ApiError(0, "Unable to reach the server. Check your connection and try again.");
  }
  if (response.status === 401 && await refreshSession()) {
    if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
    response = await fetch(`${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`, { headers });
  }
  if (!response.ok) throw new ApiError(response.status, "The request failed.");
  return response.blob();
}

