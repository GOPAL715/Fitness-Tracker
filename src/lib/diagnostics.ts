/**
 * On-device diagnostics ring buffer (opt-in export, nothing leaves the device
 * unless the user downloads the file themselves).
 *
 * Records window errors and unhandled promise rejections — timestamp, kind and
 * message only. No tokens, no health values, no URLs with data: messages are
 * truncated and anything looking like a bearer token is redacted before storage.
 * The user reaches it from Profile → "Download diagnostics", which is how a
 * support report can include exactly what happened on their device without any
 * third-party crash SDK (privacy-first: no external reporting endpoint exists).
 */
const STORAGE_KEY = "fittrack-diagnostics";
const MAX_ENTRIES = 25;
const MAX_MESSAGE = 300;

export type DiagnosticEntry = { at: string; kind: string; message: string };

function redact(message: string): string {
  return message
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]")
    .slice(0, MAX_MESSAGE);
}

export function recordDiagnostic(kind: string, message: string): void {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const entries: DiagnosticEntry[] = raw ? (JSON.parse(raw) as DiagnosticEntry[]) : [];
    entries.push({ at: new Date().toISOString(), kind, message: redact(message) });
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch {
    // Storage unavailable (private mode): diagnostics are best-effort only.
  }
}

export function readDiagnostics(): DiagnosticEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as DiagnosticEntry[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function clearDiagnostics(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}

let installed = false;

/** Wires window.onerror + unhandledrejection into the ring buffer. Idempotent. */
export function installDiagnostics(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => {
    recordDiagnostic("error", event.message || "Unknown error");
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    recordDiagnostic("unhandledrejection", reason instanceof Error ? reason.message : String(reason));
  });
}

/** Builds the downloadable diagnostics file content (versioned envelope). */
export function diagnosticsExport(): string {
  return JSON.stringify({
    app: "AI FitTrack",
    exported_at: new Date().toISOString(),
    user_agent: typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 200) : "",
    entries: readDiagnostics(),
  }, null, 2);
}
