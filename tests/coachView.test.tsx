// @vitest-environment jsdom
/**
 * Coach surface (single-turn contract, now over persisted conversations), through the real
 * component and the real API client with fetch routed by endpoint.
 *
 * <p>Pins the contract regression that motivated the rewrite: the view used to read a
 * `payload.review` shape the backend never sent, so it could fail even with a working provider. The
 * assertions here are deliberately about what reaches the user: a structured contract, a labelled
 * fallback that is never passed off as AI output, distinct messages per failure status, thread
 * rendering, and memory-note CRUD.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CoachView from "../src/views/CoachView";
import { buildLocalFallback, windowLabel } from "../src/lib/coachFallback";
import { setAuthTokens } from "../src/lib/api/apiClient";
import { ALLOWED_WINDOW_DAYS, DEFAULT_WINDOW_DAYS, MAX_QUESTION_LENGTH } from "../src/lib/api/coachApi";

type Call = { url: string; method: string; body: any; headers: Record<string, string> };
let calls: Call[] = [];

function stubFetch(status: number, body: unknown = {}) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => { headers[k.toLowerCase()] = v; });
    const url = String(input);
    const method = init?.method ?? "GET";
    const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body: parsedBody, headers });
    const reply = (s: number, b: unknown) =>
      ({ ok: s >= 200 && s < 300, status: s, json: async () => b }) as Response;
    // Conversations/memories surface (V28): list + create are always available in tests.
    if (method === "GET" && url.includes("/coach/conversations") && !url.includes("/messages")) {
      return reply(200, url.includes("conv-1") ? { id: "conv-1", title: "Should I squat?", messages: [] } : []);
    }
    if (method === "POST" && url.endsWith("/coach/conversations")) {
      return reply(200, { id: "conv-1", title: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", message_count: 0 });
    }
    if (method === "GET" && url.includes("/coach/memories")) return reply(200, []);
    if (method === "POST" && url.includes("/coach/memories")) {
      return reply(200, { id: "mem-1", kind: parsedBody?.kind ?? "fact", content: parsedBody?.content ?? "", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" });
    }
    if (method === "POST" && url.includes("/proposal/confirm")) {
      return reply(200, { proposal_status: "applied", template_id: "t1", template_title: "Push Day Starter" });
    }
    if (method === "POST" && url.includes("/proposal/dismiss")) {
      return reply(200, { proposal_status: "dismissed" });
    }
    if (method === "POST" && url.includes("/messages")) {
      if (status >= 300) return reply(status, body);
      const insight = body as Record<string, unknown>;
      return reply(200, {
        conversation_id: "conv-1",
        replay: false,
        user_message: { id: "m1", conversation_id: "conv-1", role: "user", content: parsedBody?.content ?? "", insight: null, model: null, created_at: "2026-12-01T00:00:00Z" },
        assistant_message: { id: "m2", conversation_id: "conv-1", role: "assistant", content: String(insight.summary ?? ""), insight, model: String(insight.model ?? ""), proposal_status: insight.proposed_plan ? "pending" : null, proposal_result: null, created_at: "2026-12-01T00:01:00Z" },
      });
    }
    return reply(status, body);
  });
}

function messageCalls() {
  // Classic (non-stream) message posts only: the SSE twin is attempted first and these
  // tests pin the classic idempotency-key contract it falls back to on transport failure.
  return calls.filter((c) => c.url.includes("/messages") && !c.url.endsWith("/messages/stream") && c.method === "POST");
}

const VALID = {
  summary: "A steady week with good consistency.",
  observations: ["Three completed sessions.", "Protein averaged above target."],
  recommendations: ["Keep the current weekly rhythm."],
  next_actions: ["Schedule next week's first session."],
  warnings: ["Recovery trended down midweek."],
  model: "gpt-4o-mini",
  request_id: "req-123",
};

const fallbackInput = { sessions: 3, totalMinutes: 180, avgSleepHours: 7.1, mealsLogged: 14, habitsTracked: 4 };

function ask() {
  fireEvent.click(screen.getByRole("button", { name: /get insights|send/i }));
}

beforeEach(() => {
  calls = [];
  setAuthTokens("test-access-token");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CoachView", () => {
  it("renders the structured contract from the server", async () => {
    stubFetch(200, VALID);
    render(<CoachView fallbackInput={fallbackInput} />);
    ask();

    await waitFor(() => expect(screen.getByText(VALID.summary)).toBeTruthy());
    expect(screen.getByText("Three completed sessions.")).toBeTruthy();
    expect(screen.getByText("Keep the current weekly rhythm.")).toBeTruthy();
    expect(screen.getByText("Schedule next week's first session.")).toBeTruthy();
    expect(screen.getByText("Recovery trended down midweek.")).toBeTruthy();
    expect(screen.getByText(/Generated by gpt-4o-mini/)).toBeTruthy();
  });

  it("posts the general-review turn with the default 7 day window", async () => {
    stubFetch(200, VALID);
    render(<CoachView fallbackInput={fallbackInput} />);
    ask();

    await waitFor(() => expect(messageCalls()).toHaveLength(1));
    expect(messageCalls()[0].url).toContain("/coach/conversations/conv-1/messages");
    expect(messageCalls()[0].body).toEqual({
      content: "Give me a general review of my recent training.",
      window_days: DEFAULT_WINDOW_DAYS,
    });
  });

  it("sends only the allowed windows", async () => {
    stubFetch(200, VALID);
    render(<CoachView fallbackInput={fallbackInput} />);

    for (const days of ALLOWED_WINDOW_DAYS) {
      fireEvent.click(screen.getByRole("button", { name: `${days}d` }));
    }
    ask();

    await waitFor(() => expect(messageCalls()).toHaveLength(1));
    expect(messageCalls()[0].body.window_days).toBe(90);
  });

  it("sends the question when one is typed", async () => {
    stubFetch(200, VALID);
    render(<CoachView fallbackInput={fallbackInput} />);
    fireEvent.change(screen.getByLabelText(/ask a question/i), { target: { value: "Should I deload?" } });
    ask();

    await waitFor(() => expect(messageCalls()).toHaveLength(1));
    expect(messageCalls()[0].body.content).toBe("Should I deload?");
  });

  it("sends the general review prompt as the user turn when none is typed", async () => {
    stubFetch(200, VALID);
    render(<CoachView fallbackInput={fallbackInput} />);
    ask();

    await waitFor(() => expect(messageCalls()).toHaveLength(1));
    expect(messageCalls()[0].body.content).toBe("Give me a general review of my recent training.");
  });

  it("caps the question at the server limit and refuses to send a longer one", async () => {
    stubFetch(200, VALID);
    render(<CoachView fallbackInput={fallbackInput} />);
    const field = screen.getByLabelText(/ask a question/i) as HTMLTextAreaElement;

    expect(field.maxLength).toBe(MAX_QUESTION_LENGTH);
    // A value past the cap cannot survive the attribute, so a client bypass is what matters here.
    fireEvent.change(field, { target: { value: "a".repeat(MAX_QUESTION_LENGTH + 1) } });
    ask();

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(messageCalls()).toHaveLength(0);
    expect(screen.getByRole("alert").textContent).toMatch(/under 500 characters/i);
  });


  it("sends an idempotency key so a replay cannot be billed twice", async () => {
    stubFetch(200, VALID);
    render(<CoachView fallbackInput={fallbackInput} />);
    ask();

    await waitFor(() => expect(messageCalls()).toHaveLength(1));
    expect(messageCalls()[0].headers["idempotency-key"]).toBeTruthy();
  });

  it("keeps one key across a retry of the same question", async () => {
    stubFetch(409, { code: "coach_request_already_processed", error: "Conflict" });
    render(<CoachView fallbackInput={fallbackInput} />);
    ask();
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    // The first attempt goes to the stream endpoint now; its key is the one that must persist.
    const allPosts = () => calls.filter((c) => c.url.includes("/messages") && c.method === "POST");
    const firstKey = allPosts()[0].headers["idempotency-key"];
    expect(firstKey).toBeTruthy();

    stubFetch(200, VALID);
    ask();
    // Retry: stream attempt (transport-fails against the stub) + classic fallback, same key throughout.
    await waitFor(() => expect(allPosts().length).toBeGreaterThanOrEqual(3));
    for (const call of allPosts()) {
      expect(call.headers["idempotency-key"]).toBe(firstKey);
    }
  });

  it("mints a new key when the user clears the form for a new question", async () => {
    stubFetch(200, VALID);
    render(<CoachView fallbackInput={fallbackInput} />);
    ask();
    await waitFor(() => expect(messageCalls()).toHaveLength(1));
    const firstKey = messageCalls()[0].headers["idempotency-key"];

    fireEvent.click(screen.getByRole("button", { name: /clear/i }));
    ask();
    await waitFor(() => expect(messageCalls()).toHaveLength(2));
    expect(messageCalls()[1].headers["idempotency-key"]).not.toBe(firstKey);
  });

  it("shows a quota message on 429 and does not substitute a fallback", async () => {
    stubFetch(429, { error: "Too Many Requests" });
    render(<CoachView fallbackInput={fallbackInput} />);
    ask();

    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/request limit/i));
    expect(screen.queryByText(/not AI advice/i)).toBeNull();
  });

  it("explains a 409 replay rather than showing a generic failure", async () => {
    stubFetch(409, { code: "coach_request_already_processed", error: "Conflict" });
    render(<CoachView fallbackInput={fallbackInput} />);
    ask();

    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/already processed/i));
  });

  it("falls back to a labelled local summary when the provider is unavailable", async () => {
    stubFetch(502, { error: "Bad Gateway" });
    render(<CoachView fallbackInput={fallbackInput} />);
    ask();

    await waitFor(() => expect(screen.getByText(/not AI advice/i)).toBeTruthy());
    // The fallback must describe the user's own records and must not claim a model produced it.
    expect(screen.getByText(/your own recorded numbers/i)).toBeTruthy();
    expect(screen.queryByText(/Generated by/)).toBeNull();
  });

  it("always states the general-wellness boundary", () => {
    stubFetch(200, VALID);
    render(<CoachView fallbackInput={fallbackInput} />);

    const text = document.body.textContent ?? "";
    expect(text).toMatch(/does not diagnose/i);
    expect(text).toMatch(/emergency service/i);
  });

  it("survives a response whose optional arrays are missing", async () => {
    // The server validates, but a dropped field must not crash the renderer.
    stubFetch(200, { summary: "Only a summary.", model: "m", request_id: "r" });
    render(<CoachView fallbackInput={fallbackInput} />);
    ask();

    await waitFor(() => expect(screen.getByText("Only a summary.")).toBeTruthy());
    expect(screen.getByRole("button", { name: /get insights/i })).toBeTruthy();
  });

  it("renders the sent turn and the assistant insight as a thread", async () => {
    stubFetch(200, VALID);
    render(<CoachView fallbackInput={fallbackInput} />);
    fireEvent.change(screen.getByLabelText(/ask a question/i), { target: { value: "Should I squat heavy?" } });
    ask();

    expect(await screen.findByText("Should I squat heavy?")).toBeTruthy();
    expect(await screen.findByText(VALID.summary)).toBeTruthy();
    expect(screen.getByText(/Generated by gpt-4o-mini/)).toBeTruthy();
  });

  it("previews a proposed plan and applies it only on confirm", async () => {
    stubFetch(200, {
      ...VALID,
      proposed_plan: {
        title: "Push Day Starter",
        exercises: [
          { name: "Barbell Bench Press", sets: 4, reps: 8, weight: 80, exercise_id: "e0000000-0000-0000-0000-000000000001" },
        ],
      },
    });
    render(<CoachView fallbackInput={fallbackInput} />);
    fireEvent.change(screen.getByLabelText(/ask a question/i), { target: { value: "Give me a push workout" } });
    ask();

    expect(await screen.findByText(/Suggested plan: Push Day Starter/)).toBeTruthy();
    expect(screen.getByText(/Barbell Bench Press · 4 × 8 @ 80/)).toBeTruthy();
    // Nothing applied until the user confirms.
    expect(calls.some((c) => c.url.includes("/proposal/confirm"))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /add to my templates/i }));
    await waitFor(() => expect(calls.some((c) => c.url.includes("/proposal/confirm") && c.method === "POST")).toBe(true));
    expect(await screen.findByText(/Added to your templates/)).toBeTruthy();
  });

  it("dismisses a proposed plan without applying it", async () => {
    stubFetch(200, {
      ...VALID,
      proposed_plan: {
        title: "Push Day Starter",
        exercises: [{ name: "Barbell Bench Press", sets: 4, reps: 8, weight: 80, exercise_id: "e1" }],
      },
    });
    render(<CoachView fallbackInput={fallbackInput} />);
    fireEvent.change(screen.getByLabelText(/ask a question/i), { target: { value: "Give me a push workout" } });
    ask();

    expect(await screen.findByText(/Suggested plan: Push Day Starter/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^dismiss$/i }));
    await waitFor(() => expect(calls.some((c) => c.url.includes("/proposal/dismiss") && c.method === "POST")).toBe(true));
    await waitFor(() => expect(screen.queryByText(/Suggested plan/)).toBeNull());
    expect(calls.some((c) => c.url.includes("/proposal/confirm"))).toBe(false);
  });

  it("adds and deletes a coach memory note", async () => {
    stubFetch(200, VALID);
    render(<CoachView fallbackInput={fallbackInput} />);

    fireEvent.change(screen.getByPlaceholderText(/left knee/i), { target: { value: "Left knee ACL history" } });
    fireEvent.click(screen.getByRole("button", { name: /add note/i }));
    expect(await screen.findByText("Left knee ACL history")).toBeTruthy();
    expect(calls.some((c) => c.url.includes("/coach/memories") && c.method === "POST")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /delete note: left knee acl history/i }));
    await waitFor(() => expect(calls.some((c) => c.url.includes("/coach/memories/mem-1") && c.method === "DELETE")).toBe(true));
    await waitFor(() => expect(screen.queryByText("Left knee ACL history")).toBeNull());
  });
});

describe("buildLocalFallback", () => {
  it("is deterministic for identical input", () => {
    expect(buildLocalFallback(fallbackInput, 7)).toEqual(buildLocalFallback(fallbackInput, 7));
  });

  it("never claims a model produced it", () => {
    expect(buildLocalFallback(fallbackInput, 7).model).toBe("");
  });

  it("says so plainly when there is no data at all", () => {
    const result = buildLocalFallback({}, 7);
    expect(result.summary).toMatch(/not enough recorded data/i);
    expect(result.observations).toHaveLength(0);
  });

  it("describes a single session without pluralising it", () => {
    const result = buildLocalFallback({ sessions: 1, totalMinutes: 45 }, 7);
    expect(result.observations.join(" ")).toMatch(/completed 1 workout across/);
  });

  it("flags a thin window rather than inventing encouragement", () => {
    // Meals were logged, so there is signal to report even with no training in the window.
    const result = buildLocalFallback({ sessions: 0, mealsLogged: 3 }, 7);
    expect(result.observations.join(" ")).toMatch(/No completed workouts/i);
    expect(result.next_actions.length).toBeGreaterThan(0);
  });

  it("says nothing was recorded when every signal is zero", () => {
    // An all-zero window has no observations to report, so it must not claim there are.
    const result = buildLocalFallback({ sessions: 0, mealsLogged: 0, habitsTracked: 0 }, 7);
    expect(result.summary).toMatch(/not enough recorded data/i);
    expect(result.observations).toHaveLength(0);
  });

  it("labels the window in words", () => {
    expect(windowLabel(7)).toBe("the last 7 days");
    expect(windowLabel(30)).toBe("the last 30 days");
    expect(windowLabel(90)).toBe("the last 90 days");
  });
});

  it("rejects a whitespace-only question without calling the server", async () => {
    stubFetch(200, VALID);
    render(<CoachView fallbackInput={fallbackInput} />);
    fireEvent.change(screen.getByLabelText(/ask a question/i), { target: { value: "   " } });
    ask();

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(messageCalls()).toHaveLength(0);
  });
