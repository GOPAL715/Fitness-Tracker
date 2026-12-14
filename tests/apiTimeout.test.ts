// @vitest-environment jsdom
/**
 * apiClient timeouts + GET retry: a hanging server (cold start) must fail with a
 * typed network_timeout instead of spinning forever, and a transient GET failure
 * gets exactly one retry. Caller aborts are never retried.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError, setAuthTokens } from "../src/lib/api/apiClient";

afterEach(() => {
  vi.restoreAllMocks();
  setAuthTokens(null, null);
});

function hangingFetch() {
  return vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal as AbortSignal | undefined;
    signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  }));
}

describe("apiClient timeout/retry", () => {
  it("times out a hanging GET (with one retry) as network_timeout", async () => {
    const fetchMock = hangingFetch();
    vi.spyOn(globalThis, "fetch").mockImplementation(fetchMock as never);

    await expect(apiClient("/app-data", { timeoutMs: 60 })).rejects.toMatchObject({
      name: "ApiError", status: 0, code: "network_timeout",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  }, 20000);

  it("retries a transient GET failure once and succeeds", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ hello: "world" }) } as Response);
    vi.spyOn(globalThis, "fetch").mockImplementation(fetchMock as never);

    await expect(apiClient("/app-data")).resolves.toMatchObject({ hello: "world" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry a POST failure", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.spyOn(globalThis, "fetch").mockImplementation(fetchMock as never);

    await expect(apiClient("/auth/login", { method: "POST", body: "{}" })).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
