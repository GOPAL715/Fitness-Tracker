// @vitest-environment jsdom
/**
 * Coach SSE client: parses started/working/result events into the same result shape as
 * the classic endpoint, maps server error events to ApiError, and distinguishes
 * transport failures (fallback-safe) from server errors (surface immediately).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  streamConversationMessage, CoachStreamTransportError,
} from "../src/lib/api/coachApi";
import { setAuthTokens } from "../src/lib/api/apiClient";

function sseResponse(events: string) {
  const encoder = new TextEncoder();
  const payload = encoder.encode(events);
  let sent = false;
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          if (sent) return { done: true, value: undefined };
          sent = true;
          return { done: false, value: payload };
        },
      }),
    },
  } as unknown as Response;
}

const RESULT_PAYLOAD = JSON.stringify({
  conversation_id: "c1",
  replay: false,
  user_message: { id: "m1", conversation_id: "c1", role: "user", content: "How did I train?", created_at: "2026-12-14T00:00:00Z" },
  assistant_message: {
    id: "m2", conversation_id: "c1", role: "assistant", content: "summary text",
    created_at: "2026-12-14T00:00:01Z", model: "fake-model",
    insight: { summary: "summary text", observations: [], recommendations: [], next_actions: [], warnings: [] },
  },
});

afterEach(() => {
  vi.restoreAllMocks();
  setAuthTokens(null, null);
});

describe("streamConversationMessage", () => {
  it("resolves with the normalised result and reports progress events", async () => {
    setAuthTokens("token-1");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      sseResponse(
        'event:started\ndata:{"status":"started"}\n\n'
        + 'event:working\ndata:{"status":"working"}\n\n'
        + `event:result\ndata:${RESULT_PAYLOAD}\n\n`,
      ),
    );
    const statuses: string[] = [];
    const result = await streamConversationMessage("c1", "How did I train?", 7, "key-1", (s) => statuses.push(s));

    expect(result.conversation_id).toBe("c1");
    expect(result.assistant_message.content).toBe("summary text");
    expect(statuses).toEqual(["started", "working"]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/coach/conversations/c1/messages/stream");
    expect((init?.headers as Record<string, string>)["Idempotency-Key"]).toBe("key-1");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token-1");
  });

  it("accumulates token events into onToken calls", async () => {
    setAuthTokens("token-1");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      sseResponse(
        'event:token\ndata:{"delta":"Hel"}\n\n'
        + 'event:token\ndata:{"delta":"lo"}\n\n'
        + `event:result\ndata:${RESULT_PAYLOAD}\n\n`,
      ),
    );
    const seen: string[] = [];
    const result = await streamConversationMessage("c1", "hi?", 7, undefined, undefined, (acc) => seen.push(acc));
    expect(result.assistant_message.content).toBe("summary text");
    expect(seen).toEqual(["Hel", "Hello"]);
  });

  it("throws ApiError with the server status on an error event", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      sseResponse('event:error\ndata:{"status":502,"message":"AI provider unavailable"}\n\n'),
    );
    await expect(streamConversationMessage("c1", "hi?", 7)).rejects.toMatchObject({
      name: "ApiError", status: 502, message: "AI provider unavailable",
    });
  });

  it("throws CoachStreamTransportError when there is no readable body (fallback-safe)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      { ok: true, status: 200, body: null } as unknown as Response,
    );
    await expect(streamConversationMessage("c1", "hi?", 7)).rejects.toBeInstanceOf(CoachStreamTransportError);
  });

  it("throws CoachStreamTransportError when the stream ends without a result", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      sseResponse('event:started\ndata:{"status":"started"}\n\n'),
    );
    await expect(streamConversationMessage("c1", "hi?", 7)).rejects.toBeInstanceOf(CoachStreamTransportError);
  });

  it("surfaces a non-200 response as ApiError, not a transport failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      { ok: false, status: 429, body: null } as unknown as Response,
    );
    await expect(streamConversationMessage("c1", "hi?", 7)).rejects.toMatchObject({ status: 429 });
    await expect(streamConversationMessage("c1", "hi?", 7)).rejects.not.toBeInstanceOf(CoachStreamTransportError);
  });
});
