import { ApiError } from "./api/apiClient";

/**
 * Food-scan failures are reduced to four user-facing states. Only server-supplied safe codes and
 * statuses are inspected; raw provider text is never rendered in the browser.
 */
export type ScanErrorKind =
  | "temporary_provider_unavailable"
  | "configuration"
  | "invalid_request"
  | "no_food_detected";

export type ScanErrorView = { kind: ScanErrorKind; message: string };

const MESSAGES: Record<ScanErrorKind, string> = {
  temporary_provider_unavailable:
    "The AI service is temporarily unavailable. Please try again in a moment.",
  configuration:
    "Photo scanning is not configured correctly on the server. Check the AI model and credentials; manual meal logging still works.",
  invalid_request: "That photo could not be processed. Please try a different image.",
  no_food_detected: "No food was detected in that photo. Try a clearer shot.",
};

const CODE_KINDS: Record<string, ScanErrorKind> = {
  not_configured: "configuration",
  configuration: "configuration",
  ai_configuration_error: "configuration",
  provider: "temporary_provider_unavailable",
  provider_rate_limited: "temporary_provider_unavailable",
  ai_provider_unavailable: "temporary_provider_unavailable",
  ai_provider_rate_limited: "temporary_provider_unavailable",
  provider_request: "invalid_request",
  malformed: "invalid_request",
  ai_invalid_request: "invalid_request",
  no_food_detected: "no_food_detected",
};

function fromCode(code: unknown): ScanErrorKind | null {
  if (typeof code !== "string") return null;
  return CODE_KINDS[code] ?? null;
}

function fromMessage(message: unknown): ScanErrorKind | null {
  if (typeof message !== "string" || message.trim() === "") return null;
  const text = message.toLowerCase();
  if (/no food|not detect|could not identify/.test(text)) return "no_food_detected";
  if (/configur|credential|api key|not configured|model/.test(text)) return "configuration";
  if (/temporar|unavailable|busy|try again|rate limit|overloaded/.test(text))
    return "temporary_provider_unavailable";
  return "invalid_request";
}

function fromStatus(status: unknown): ScanErrorKind | null {
  if (typeof status !== "number") return null;
  if (status === 401 || status === 403) return "configuration";
  if (status === 429 || status === 502 || status === 503 || status === 504)
    return "temporary_provider_unavailable";
  if (status === 400 || status === 404 || status === 422) return "invalid_request";
  return null;
}

/** Maps a scan failure to a stable kind and a fixed, safe message. */
export function mapScanError(error: unknown, payload?: unknown): ScanErrorView {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;

  const kind =
    fromCode(body?.errorCode) ??
    fromCode(body?.code) ??
    (error instanceof ApiError ? fromCode(error.code) : null) ??
    (error instanceof ApiError ? fromStatus(error.status) : null) ??
    (body && Array.isArray(body.items) && body.items.length === 0
      ? fromMessage(body.error)
      : null) ??
    fromMessage(error instanceof Error ? error.message : error) ??
    "invalid_request";

  return { kind, message: MESSAGES[kind] };
}
