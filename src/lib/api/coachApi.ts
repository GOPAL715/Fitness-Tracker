import { apiClient, ApiError, API_BASE_URL, getAccessToken, json } from "./apiClient";
import type { TranslationKey } from "../locales";
import type { TextVars } from "../insights";

export type TranslateFn = (key: TranslationKey, vars?: TextVars) => string;

/** The server accepts only these windows; anything else is a 400 by design. */
export const ALLOWED_WINDOW_DAYS = [7, 30, 90] as const;
export type WindowDays = (typeof ALLOWED_WINDOW_DAYS)[number];

/** Matches the server's CoachDtos.DEFAULT_WINDOW_DAYS. */
export const DEFAULT_WINDOW_DAYS: WindowDays = 7;

/** Server-side hard limit. Enforced again on the server; mirrored here to fail fast. */
export const MAX_QUESTION_LENGTH = 500;

export type CoachProposedExercise = {
  name: string;
  sets: number;
  reps: number;
  weight: number | null;
  /** Catalog id stamped server-side; null when the name matched no library exercise. */
  exercise_id?: string | null;
};

export type CoachProposedPlan = {
  title: string;
  exercises: CoachProposedExercise[];
};

export type CoachInsight = {
  summary: string;
  observations: string[];
  recommendations: string[];
  next_actions: string[];
  warnings: string[];
  proposed_plan: CoachProposedPlan | null;
  model: string;
  request_id: string;
  /**
   * Localization descriptors (local fallback only; server answers omit them). The English
   * strings above stay canonical for existing callers/tests; a localized view renders
   * `t(key, vars)` instead. Sentence vars may reference `{window}`, resolved from
   * windowKey/windowVars by the renderer.
   */
  windowKey?: TranslationKey;
  windowVars?: TextVars;
  summaryKey?: TranslationKey;
  summaryVars?: TextVars;
  observationKeys?: Array<TranslationKey | undefined>;
  observationVars?: Array<TextVars | undefined>;
  recommendationKeys?: Array<TranslationKey | undefined>;
  recommendationVars?: Array<TextVars | undefined>;
  nextActionKeys?: Array<TranslationKey | undefined>;
  nextActionVars?: Array<TextVars | undefined>;
  warningKeys?: Array<TranslationKey | undefined>;
  warningVars?: Array<TextVars | undefined>;
};

export type CoachInsightRequest = {
  question?: string;
  window_days?: WindowDays;
};

export type AskCoachOptions = {
  question?: string;
  windowDays?: WindowDays;
  /**
   * Caller-supplied key for replay protection. A repeat of the same key is refused by the server
   * with 409 rather than billed twice, so a retried tap must reuse one key rather than mint a new
   * one for each attempt.
   */
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Optional translator for validation messages; English is used when omitted. */
  translate?: TranslateFn;
};

/** A fresh key per logical ask, so a genuine second question is never mistaken for a replay. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `coach-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function validate(question: string | undefined, windowDays: WindowDays | undefined, tr?: TranslateFn): void {
  if (question !== undefined) {
    if (question.trim().length === 0) throw new Error(tr ? tr("coachApi.questionEmpty") : "Enter a question, or leave it empty for a general review.");
    if (question.length > MAX_QUESTION_LENGTH) throw new Error(tr ? tr("coachApi.questionTooLong", { max: MAX_QUESTION_LENGTH }) : `Keep your question under ${MAX_QUESTION_LENGTH} characters.`);
  }
  if (windowDays !== undefined && !ALLOWED_WINDOW_DAYS.includes(windowDays)) throw new Error(tr ? tr("coachApi.windowInvalid") : "Choose a 7, 30 or 90 day window.");
}

/**
 * Asks the AI Coach for structured insights.
 *
 * <p>The response is normalised into the server contract, so a missing optional array becomes an
 * empty array here rather than a render-time crash. That is deliberately not validation: the server
 * has already range-checked every field, and this only guards the shape the renderer depends on.
 */
export async function askCoach(options: AskCoachOptions = {}): Promise<CoachInsight> {
  const { question, windowDays = DEFAULT_WINDOW_DAYS, idempotencyKey, signal, translate: tr } = options;
  validate(question, windowDays, tr);

  const body: CoachInsightRequest = { window_days: windowDays };
  if (question !== undefined) body.question = question;

  const headers: Record<string, string> = {};
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  const raw = await apiClient<Partial<CoachInsight>>("/coach/insights", {
    method: "POST",
    ...json(body),
    headers,
    ...(signal ? { signal } : {}),
  });

  return normalise(raw);
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function normalisePlan(raw: unknown): CoachProposedPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const plan = raw as { title?: unknown; exercises?: unknown };
  if (typeof plan.title !== "string" || !plan.title.trim() || !Array.isArray(plan.exercises)) return null;
  const exercises: CoachProposedExercise[] = [];
  for (const item of plan.exercises) {
    if (!item || typeof item !== "object") continue;
    const ex = item as Record<string, unknown>;
    if (typeof ex.name !== "string" || !ex.name.trim()) continue;
    exercises.push({
      name: ex.name,
      sets: typeof ex.sets === "number" ? ex.sets : 3,
      reps: typeof ex.reps === "number" ? ex.reps : 10,
      weight: typeof ex.weight === "number" ? ex.weight : null,
      exercise_id: typeof ex.exercise_id === "string" ? ex.exercise_id : null,
    });
  }
  return exercises.length > 0 ? { title: plan.title, exercises } : null;
}

function normalise(raw: Partial<CoachInsight>): CoachInsight {
  return {
    summary: typeof raw.summary === "string" ? raw.summary : "",
    observations: asStringArray(raw.observations),
    recommendations: asStringArray(raw.recommendations),
    next_actions: asStringArray(raw.next_actions),
    warnings: asStringArray(raw.warnings),
    proposed_plan: normalisePlan(raw.proposed_plan),
    model: typeof raw.model === "string" ? raw.model : "",
    request_id: typeof raw.request_id === "string" ? raw.request_id : "",
  };
}

/**
 * Turns a Coach failure into a message worth showing a user.
 *
 * <p>Each status means something different and the copy says so: a quota refusal is temporary, a
 * replay means the request already ran, and a 502 means the provider side failed. Collapsing them
 * into one "something went wrong" would leave the user unable to decide whether retrying is worth it.
 */
// ------------------------------------------------------------------ conversations (V28)

export const MAX_MESSAGE_LENGTH = 1000;

export type CoachConversation = {
  id: string;
  title: string | null;
  created_at: string;
  updated_at: string;
  message_count?: number;
};

export type CoachStoredMessage = {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  insight: CoachInsight | null;
  model: string | null;
  proposal_status: "pending" | "applied" | "dismissed" | null;
  proposal_result: string | null;
  created_at: string;
};

export type CoachConversationDetail = CoachConversation & { messages: CoachStoredMessage[] };

export type CoachMemoryKind = "injury" | "equipment" | "schedule" | "goal" | "preference" | "fact";
export const COACH_MEMORY_KINDS: CoachMemoryKind[] = ["injury", "equipment", "schedule", "goal", "preference", "fact"];

export type CoachMemory = {
  id: string;
  kind: CoachMemoryKind;
  content: string;
  created_at: string;
  updated_at: string;
};

export type SendConversationResult = {
  conversation_id: string;
  replay: boolean;
  user_message: CoachStoredMessage | null;
  assistant_message: CoachStoredMessage;
};

function normaliseStored(raw: Partial<CoachStoredMessage> & { insight?: Partial<CoachInsight> | null }): CoachStoredMessage {
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    conversation_id: typeof raw.conversation_id === "string" ? raw.conversation_id : "",
    role: raw.role === "assistant" ? "assistant" : "user",
    content: typeof raw.content === "string" ? raw.content : "",
    insight: raw.insight ? normalise(raw.insight) : null,
    model: typeof raw.model === "string" ? raw.model : null,
    proposal_status:
      raw.proposal_status === "pending" || raw.proposal_status === "applied" || raw.proposal_status === "dismissed"
        ? raw.proposal_status
        : null,
    proposal_result: typeof raw.proposal_result === "string" ? raw.proposal_result : null,
    created_at: typeof raw.created_at === "string" ? raw.created_at : "",
  };
}

export const listConversations = () => apiClient<CoachConversation[]>("/coach/conversations");

export const createConversation = (title?: string) =>
  apiClient<CoachConversation>("/coach/conversations", { method: "POST", ...json(title ? { title } : {}) });

export const getConversation = async (id: string): Promise<CoachConversationDetail> => {
  const raw = await apiClient<CoachConversationDetail & { messages?: Array<Partial<CoachStoredMessage> & { insight?: Partial<CoachInsight> | null }> }>(
    `/coach/conversations/${id}`,
  );
  return { ...raw, messages: (raw.messages ?? []).map(normaliseStored) };
};

export const deleteConversation = (id: string) =>
  apiClient(`/coach/conversations/${id}`, { method: "DELETE" });

export async function sendConversationMessage(
  conversationId: string,
  content: string,
  windowDays: WindowDays = DEFAULT_WINDOW_DAYS,
  idempotencyKey?: string,
): Promise<SendConversationResult> {
  const headers: Record<string, string> = {};
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const raw = await apiClient<{
    conversation_id: string;
    replay?: boolean;
    user_message?: Partial<CoachStoredMessage> & { insight?: Partial<CoachInsight> | null };
    assistant_message: Partial<CoachStoredMessage> & { insight?: Partial<CoachInsight> | null };
  }>(`/coach/conversations/${conversationId}/messages`, {
    method: "POST",
    ...json({ content, window_days: windowDays }),
    headers,
  });
  return normaliseSendResult(raw);
}

type SendConversationRaw = {
  conversation_id: string;
  replay?: boolean;
  user_message?: Partial<CoachStoredMessage> & { insight?: Partial<CoachInsight> | null };
  assistant_message: Partial<CoachStoredMessage> & { insight?: Partial<CoachInsight> | null };
};

function normaliseSendResult(raw: SendConversationRaw): SendConversationResult {
  return {
    conversation_id: raw.conversation_id,
    replay: raw.replay === true,
    user_message: raw.user_message ? normaliseStored(raw.user_message) : null,
    assistant_message: normaliseStored(raw.assistant_message),
  };
}

/**
 * The stream never produced a usable response (no body reader, connection dropped
 * mid-stream, or the event sequence ended without a result). Distinct from a server
 * error event — which arrives as an {@link ApiError} with the server's status — so
 * callers can safely fall back to the classic endpoint with the same idempotency key:
 * the user turn was persisted server-side first, so the retry replays instead of
 * double-sending.
 */
export class CoachStreamTransportError extends Error {
  constructor(message = "Coach stream unavailable") {
    super(message);
    this.name = "CoachStreamTransportError";
  }
}

/**
 * Streaming twin of {@link sendConversationMessage}: POSTs to the SSE endpoint and
 * resolves with the identical result shape on the `result` event. `onStatus` receives
 * `started`/`working` progress events. A server `error` event throws {@link ApiError}
 * with the server status (quota, provider unavailable, …); transport failures throw
 * {@link CoachStreamTransportError} so the caller can fall back to the classic call.
 */
export async function streamConversationMessage(
  conversationId: string,
  content: string,
  windowDays: WindowDays = DEFAULT_WINDOW_DAYS,
  idempotencyKey?: string,
  onStatus?: (status: "started" | "working") => void,
  onToken?: (accumulated: string) => void,
): Promise<SendConversationResult> {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "text/event-stream" };
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/coach/conversations/${conversationId}/messages/stream`, {
      method: "POST",
      headers,
      body: JSON.stringify({ content, window_days: windowDays }),
    });
  } catch {
    throw new CoachStreamTransportError("Coach stream request failed");
  }
  if (!response.ok) {
    throw new ApiError(response.status, `Coach stream failed (${response.status})`);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new CoachStreamTransportError("Coach stream has no readable body");

  const decoder = new TextDecoder();
  let buffer = "";
  let accumulated = "";
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch {
      throw new CoachStreamTransportError("Coach stream connection dropped");
    }
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary >= 0) {
      const rawEvent = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = parseSseEvent(rawEvent);
      if (event.name === "started" || event.name === "working") {
        onStatus?.(event.name);
      } else if (event.name === "token" && event.data) {
        try {
          const parsed = JSON.parse(event.data) as { delta?: string };
          if (parsed.delta) {
            accumulated += parsed.delta;
            onToken?.(accumulated);
          }
        } catch {
          // Malformed token frame: ignore it — the result event stays authoritative.
        }
      } else if (event.name === "result" && event.data) {
        return normaliseSendResult(JSON.parse(event.data) as SendConversationRaw);
      } else if (event.name === "error" && event.data) {
        const parsed = JSON.parse(event.data) as { status?: number; message?: string };
        throw new ApiError(parsed.status ?? 502, parsed.message ?? "AI provider unavailable");
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
  throw new CoachStreamTransportError("Coach stream ended without a result");
}

function parseSseEvent(raw: string): { name: string; data: string } {
  let name = "message";
  const dataLines: string[] = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("event:")) name = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
  }
  return { name, data: dataLines.join("\n") };
}

export type ProposalConfirmResult = {
  proposal_status: string;
  template_id?: string;
  template_title?: string;
};

export const confirmProposal = (conversationId: string, messageId: string) =>
  apiClient<ProposalConfirmResult>(`/coach/conversations/${conversationId}/messages/${messageId}/proposal/confirm`, {
    method: "POST",
    ...json({}),
  });

export const dismissProposal = (conversationId: string, messageId: string) =>
  apiClient<ProposalConfirmResult>(`/coach/conversations/${conversationId}/messages/${messageId}/proposal/dismiss`, {
    method: "POST",
    ...json({}),
  });

export const listMemories = () => apiClient<CoachMemory[]>("/coach/memories");

export const createMemory = (kind: CoachMemoryKind, content: string) =>
  apiClient<CoachMemory>("/coach/memories", { method: "POST", ...json({ kind, content }) });

export const updateMemory = (id: string, kind: CoachMemoryKind, content: string) =>
  apiClient<CoachMemory>(`/coach/memories/${id}`, { method: "PUT", ...json({ kind, content }) });

export const deleteMemory = (id: string) =>
  apiClient(`/coach/memories/${id}`, { method: "DELETE" });

// ------------------------------------------------------------------ adaptive targets (V36)

/** The closed set of profile targets a proposal may change; mirrors the server allowlist. */
export type CoachAdaptationTarget =
  | "calorie_target"
  | "protein_target_g"
  | "activity_target"
  | "weekly_minutes"
  | "step_target";

export const COACH_ADAPTATION_TARGETS: CoachAdaptationTarget[] = [
  "calorie_target", "protein_target_g", "activity_target", "weekly_minutes", "step_target",
];

export type CoachTargets = {
  goal?: string;
  fitness_level?: string;
  calorie_target?: number;
  protein_target_g?: number;
  activity_target?: number;
  weekly_minutes?: number;
  step_target?: number;
  sleep_target_hours?: number;
};

export type CoachAdaptationChange = {
  target: CoachAdaptationTarget;
  from: number;
  to: number;
  /** Stable rule code; the UI translates it instead of rendering the English reason. */
  rule: string;
  vars: Record<string, number | string>;
  reason: string;
};

export type CoachAdaptationBasis = {
  window_days: number;
  weight: {
    readings: number;
    span_days?: number;
    latest_lb?: number;
    weekly_rate_lb?: number;
  };
  training: { sessions: number; weekly_sessions: number; minutes: number };
  nutrition: { meal_days: number; avg_calories: number; protein_days: number; avg_protein_g: number };
  steps: { days: number; avg_steps: number };
};

export type CoachAdaptation = {
  id: string;
  status: "pending" | "applied" | "dismissed";
  window_days: number;
  changes: CoachAdaptationChange[];
  basis: CoachAdaptationBasis;
  gaps: string[];
  applied_values: Array<{ target: CoachAdaptationTarget; from: number; to: number }> | null;
  created_at: string;
  decided_at: string | null;
};

export type CoachAdaptationOverview = {
  window_days: number;
  targets: CoachTargets;
  pending: CoachAdaptation | null;
  recent: CoachAdaptation[];
};

export type CoachAdaptationEvaluation = CoachAdaptationOverview & {
  status: "pending" | "none";
  basis: CoachAdaptationBasis;
  gaps: string[];
};

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function optionalNum(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normaliseTargets(raw: unknown): CoachTargets {
  if (!raw || typeof raw !== "object") return {};
  const source = raw as Record<string, unknown>;
  const out: CoachTargets = {};
  if (typeof source.goal === "string") out.goal = source.goal;
  if (typeof source.fitness_level === "string") out.fitness_level = source.fitness_level;
  const calorie = optionalNum(source.calorie_target);
  if (calorie !== undefined) out.calorie_target = calorie;
  const protein = optionalNum(source.protein_target_g);
  if (protein !== undefined) out.protein_target_g = protein;
  const activity = optionalNum(source.activity_target);
  if (activity !== undefined) out.activity_target = activity;
  const minutes = optionalNum(source.weekly_minutes);
  if (minutes !== undefined) out.weekly_minutes = minutes;
  const steps = optionalNum(source.step_target);
  if (steps !== undefined) out.step_target = steps;
  const sleep = optionalNum(source.sleep_target_hours);
  if (sleep !== undefined) out.sleep_target_hours = sleep;
  return out;
}

function normaliseBasis(raw: unknown): CoachAdaptationBasis {
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const weight = (source.weight && typeof source.weight === "object" ? source.weight : {}) as Record<string, unknown>;
  const training = (source.training && typeof source.training === "object" ? source.training : {}) as Record<string, unknown>;
  const nutrition = (source.nutrition && typeof source.nutrition === "object" ? source.nutrition : {}) as Record<string, unknown>;
  const steps = (source.steps && typeof source.steps === "object" ? source.steps : {}) as Record<string, unknown>;
  return {
    window_days: num(source.window_days, 28),
    weight: {
      readings: num(weight.readings),
      span_days: optionalNum(weight.span_days),
      latest_lb: optionalNum(weight.latest_lb),
      weekly_rate_lb: optionalNum(weight.weekly_rate_lb),
    },
    training: {
      sessions: num(training.sessions),
      weekly_sessions: num(training.weekly_sessions),
      minutes: num(training.minutes),
    },
    nutrition: {
      meal_days: num(nutrition.meal_days),
      avg_calories: num(nutrition.avg_calories),
      protein_days: num(nutrition.protein_days),
      avg_protein_g: num(nutrition.avg_protein_g),
    },
    steps: { days: num(steps.days), avg_steps: num(steps.avg_steps) },
  };
}

function normaliseAdaptation(raw: Partial<CoachAdaptation> | null | undefined): CoachAdaptation | null {
  if (!raw || typeof raw !== "object") return null;
  const changes: CoachAdaptationChange[] = [];
  for (const item of Array.isArray(raw.changes) ? raw.changes : []) {
    if (!item || typeof item !== "object") continue;
    const change = item as Partial<CoachAdaptationChange>;
    if (!COACH_ADAPTATION_TARGETS.includes(change.target as CoachAdaptationTarget)) continue;
    if (typeof change.from !== "number" || typeof change.to !== "number") continue;
    const vars: Record<string, number | string> = {};
    for (const [key, value] of Object.entries(change.vars && typeof change.vars === "object" ? change.vars : {})) {
      if (typeof value === "number" || typeof value === "string") vars[key] = value;
    }
    changes.push({
      target: change.target as CoachAdaptationTarget,
      from: change.from,
      to: change.to,
      rule: typeof change.rule === "string" ? change.rule : "",
      vars,
      reason: typeof change.reason === "string" ? change.reason : "",
    });
  }
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    status: raw.status === "applied" || raw.status === "dismissed" ? raw.status : "pending",
    window_days: num(raw.window_days, 28),
    changes,
    basis: normaliseBasis(raw.basis),
    gaps: Array.isArray(raw.gaps) ? raw.gaps.filter((g): g is string => typeof g === "string") : [],
    applied_values: Array.isArray(raw.applied_values)
      ? raw.applied_values.filter((v): v is { target: CoachAdaptationTarget; from: number; to: number } =>
          !!v && typeof v === "object" && typeof (v as { from?: unknown }).from === "number")
      : null,
    created_at: typeof raw.created_at === "string" ? raw.created_at : "",
    decided_at: typeof raw.decided_at === "string" ? raw.decided_at : null,
  };
}

function normaliseOverview(raw: Partial<CoachAdaptationOverview> | null | undefined): CoachAdaptationOverview {
  const recent = Array.isArray(raw?.recent)
    ? raw.recent.map((item) => normaliseAdaptation(item)).filter((item): item is CoachAdaptation => item !== null)
    : [];
  return {
    window_days: num(raw?.window_days, 28),
    targets: normaliseTargets(raw?.targets),
    pending: normaliseAdaptation(raw?.pending ?? null),
    recent,
  };
}

export async function getAdaptations(): Promise<CoachAdaptationOverview> {
  return normaliseOverview(await apiClient<Partial<CoachAdaptationOverview>>("/coach/adaptations"));
}

export async function evaluateAdaptations(): Promise<CoachAdaptationEvaluation> {
  const raw = await apiClient<Partial<CoachAdaptationEvaluation>>("/coach/adaptations/evaluate", {
    method: "POST",
    ...json({}),
  });
  const overview = normaliseOverview(raw);
  return {
    ...overview,
    status: raw.status === "pending" ? "pending" : "none",
    basis: normaliseBasis(raw.basis),
    gaps: Array.isArray(raw.gaps) ? raw.gaps.filter((g): g is string => typeof g === "string") : [],
  };
}

export async function applyAdaptation(id: string): Promise<{ proposal: CoachAdaptation | null; targets: CoachTargets }> {
  const raw = await apiClient<{ proposal?: Partial<CoachAdaptation>; targets?: unknown }>(
    `/coach/adaptations/${id}/apply`,
    { method: "POST", ...json({}) },
  );
  return { proposal: normaliseAdaptation(raw.proposal ?? null), targets: normaliseTargets(raw.targets) };
}

export async function dismissAdaptation(id: string): Promise<CoachAdaptation | null> {
  return normaliseAdaptation(
    await apiClient<Partial<CoachAdaptation>>(`/coach/adaptations/${id}/dismiss`, { method: "POST", ...json({}) }),
  );
}

export function coachErrorMessage(error: unknown, tr?: TranslateFn): string {
  const somethingWrong = tr ? tr("coachApi.somethingWrong") : "Something went wrong. Please try again.";
  if (!(error instanceof ApiError)) return error instanceof Error ? error.message : somethingWrong;
  switch (error.status) {
    case 400: return error.message || (tr ? tr("coachApi.invalidRequest") : "That request was not valid. Try a shorter question.");
    case 401: return tr ? tr("coachApi.signInAgain") : "Please sign in again to use the Coach.";
    case 409: return tr ? tr("coachApi.alreadyProcessed") : "That request was already processed. Ask again to get a new answer.";
    case 429: return tr ? tr("coachApi.rateLimited") : "You have reached the Coach request limit. Wait a minute and try again.";
    case 502: return tr ? tr("coachApi.unavailable") : "The Coach is temporarily unavailable. Please try again shortly.";
    case 503: return tr ? tr("coachApi.notConfigured") : "The Coach is not configured right now. Please try again later.";
    default: return error.message || somethingWrong;
  }
}
