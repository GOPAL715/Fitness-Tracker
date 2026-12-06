// @vitest-environment jsdom
/**
 * General offline queueing at the HTTP layer: a mutation that fails with a network error is
 * persisted (never for auth/uploads/reads) and replayed with its idempotency key on reconnect.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeIndexedDb } from "./fakeIndexedDb";
import { ApiError, apiClient, json, setAuthTokens } from "../src/lib/api/apiClient";
import { listAll } from "../src/lib/offline/mutationQueue";
import { syncWorkoutSessions } from "../src/lib/offline/workoutSync";

beforeEach(() => {
  installFakeIndexedDb();
  setAuthTokens("test-access-token", "test-refresh-token");
});
afterEach(() => {
  vi.restoreAllMocks();
  setAuthTokens(null, null);
});

describe("offline mutation queueing in apiClient", () => {
  it("queues a mutation when the network fails, then replays it with an idempotency key", async () => {
    const seen: { url: string; method: string; key: string | null; body: string }[] = [];
    let online = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!online) throw new TypeError("network down");
      seen.push({
        url: String(input),
        method: init?.method ?? "GET",
        key: new Headers(init?.headers).get("Idempotency-Key"),
        body: String(init?.body ?? ""),
      });
      return { ok: true, status: 200, json: async () => ({}) } as Response;
    });

    await expect(apiClient("/goals", { method: "POST", ...json({ title: "Run 5k" }) }))
      .rejects.toMatchObject({ code: "queued_offline" });
    const queued = await listAll();
    expect(queued).toHaveLength(1);
    expect(queued[0].resource).toBe("/goals");
    expect(queued[0].payload).toEqual({ title: "Run 5k" });

    online = true;
    const summary = await syncWorkoutSessions();
    expect(summary.synced).toBe(1);
    expect(await listAll()).toHaveLength(0);
    expect(seen[0].method).toBe("POST");
    expect(seen[0].url).toContain("/goals");
    expect(seen[0].key).toBeTruthy();
    expect(seen[0].key).toBe(queued[0].idempotencyKey);
  });

  it("never queues auth calls, reads, or multipart uploads", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      throw new TypeError("network down");
    });

    await expect(apiClient("/auth/login", { method: "POST", ...json({ email: "a@b.c", password: "x" }) }))
      .rejects.toBeInstanceOf(ApiError);
    await expect(apiClient("/goals")).rejects.toBeInstanceOf(ApiError);
    const form = new FormData();
    form.append("file", new Blob(["x"]), "a.png");
    await expect(apiClient("/food-scans", { method: "POST", body: form })).rejects.toBeInstanceOf(ApiError);
    expect(await listAll()).toHaveLength(0);
  });
});
