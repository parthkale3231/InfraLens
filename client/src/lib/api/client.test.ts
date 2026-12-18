import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiClientError,
  advanceSessionEpoch,
  apiRequest,
  apiRequestRaw,
  resolveApiBaseUrl,
  setUnauthorizedHandler,
} from "./client.ts";

function mockJsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = { "Content-Type": "application/json" },
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers,
  });
}

describe("API client", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("resolves default and overridden API base URLs safely", () => {
    expect(resolveApiBaseUrl()).toBe("/api/v1");
    expect(resolveApiBaseUrl("https://api.example.com/api/v1/")).toBe(
      "https://api.example.com/api/v1",
    );
    expect(resolveApiBaseUrl("   ")).toBe("/api/v1");

    vi.stubEnv("VITE_API_BASE_URL", "http://localhost:5000/api/v1/");
    expect(resolveApiBaseUrl()).toBe("http://localhost:5000/api/v1");
  });

  it("sends credentials: include and unwraps standard success envelopes", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mockJsonResponse({
        success: true,
        message: "Loaded",
        data: { count: 4 },
        timestamp: "2026-01-01T00:00:00.000Z",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await apiRequest<{ count: number }>("/resources");

    expect(result).toEqual({ count: 4 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/v1/resources");
    expect(init?.credentials).toBe("include");
    expect(init?.method).toBe("GET");
    expect((init?.headers as Record<string, string>)["X-Requested-With"]).toBeUndefined();
  });

  it("attaches X-Requested-With: XMLHttpRequest and JSON content-type on mutating requests", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mockJsonResponse({
        success: true,
        message: "Created",
        data: { id: "abc" },
        timestamp: "2026-01-01T00:00:00.000Z",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const payload = await apiRequest<{ id: string }>("/resources", {
      method: "POST",
      body: { name: "orders-db" },
    });

    expect(payload).toEqual({ id: "abc" });
    const [, init] = fetchMock.mock.calls[0]!;
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("include");
    expect(init?.headers).toMatchObject({
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Requested-With": "XMLHttpRequest",
    });
    expect(init?.body).toBe(JSON.stringify({ name: "orders-db" }));
  });

  it("supports raw top-level JSON payloads such as /health", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mockJsonResponse({
        success: true,
        message: "InfraLens API is running",
        environment: "development",
        timestamp: "2026-01-01T00:00:00.000Z",
        uptime: 42,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const data = await apiRequestRaw<{ success: boolean; uptime: number }>("/health");
    expect(data.success).toBe(true);
    expect(data.uptime).toBe(42);
  });

  it("normalizes backend JSON error envelopes and triggers onUnauthorized on 401 without redirect loops", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mockJsonResponse(
        {
          success: false,
          message: "Authentication required",
          code: "AUTHENTICATION_REQUIRED",
          timestamp: "2026-01-01T00:00:00.000Z",
        },
        401,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const onUnauthorized = vi.fn();
    const initialHref = window.location.href;

    await expect(apiRequest("/auth/me", { onUnauthorized })).rejects.toMatchObject({
      name: "ApiClientError",
      message: "Authentication required",
      statusCode: 401,
      code: "AUTHENTICATION_REQUIRED",
    });

    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe(initialHref);
  });

  it("handles network failures and request abortions cleanly", async () => {
    const networkFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", networkFetch);

    await expect(apiRequestRaw("/health")).rejects.toMatchObject({
      name: "ApiClientError",
      code: "NETWORK_ERROR",
      isNetworkError: true,
      isAborted: false,
      statusCode: 0,
    });

    const controller = new AbortController();
    const abortFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new DOMException("Aborted", "AbortError"));
    vi.stubGlobal("fetch", abortFetch);
    controller.abort();

    await expect(
      apiRequestRaw("/health", { signal: controller.signal }),
    ).rejects.toMatchObject({
      name: "ApiClientError",
      code: "REQUEST_ABORTED",
      isAborted: true,
      isNetworkError: false,
    });
  });

  it("handles non-JSON responses and 204 empty responses cleanly", async () => {
    const htmlFetch = vi
      .fn<typeof fetch>()
      .mockImplementation(() =>
        Promise.resolve(new Response("<html>502 Bad Gateway</html>", { status: 502 })),
      );
    vi.stubGlobal("fetch", htmlFetch);

    await expect(apiRequest("/resources")).rejects.toBeInstanceOf(ApiClientError);
    await expect(apiRequest("/resources")).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
      statusCode: 502,
    });

    const noContentFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", noContentFetch);

    await expect(
      apiRequest("/resources/123", { method: "DELETE" }),
    ).resolves.toBeUndefined();
  });

  it("normalizes abort and network errors thrown while reading response.text()", async () => {
    const controller = new AbortController();
    const brokenBodyResponse = {
      ok: true,
      status: 200,
      text: () =>
        Promise.reject(new DOMException("Aborted during body read", "AbortError")),
    } as unknown as Response;

    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(brokenBodyResponse));
    controller.abort();

    await expect(
      apiRequest("/resources", { signal: controller.signal }),
    ).rejects.toMatchObject({
      name: "ApiClientError",
      code: "REQUEST_ABORTED",
      isAborted: true,
    });

    const disconnectBodyResponse = {
      ok: true,
      status: 200,
      text: () => Promise.reject(new TypeError("Stream dropped")),
    } as unknown as Response;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(disconnectBodyResponse),
    );

    await expect(apiRequest("/resources")).rejects.toMatchObject({
      name: "ApiClientError",
      code: "NETWORK_ERROR",
      isNetworkError: true,
    });
  });

  it("retains HTTP 401 status and triggers unauthorized handlers on non-JSON 401 responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response("Unauthorized", { status: 401 })),
    );

    const onUnauthorized = vi.fn();
    const globalHandler = vi.fn();
    const unregister = setUnauthorizedHandler(globalHandler);

    await expect(apiRequest("/resources", { onUnauthorized })).rejects.toMatchObject({
      name: "ApiClientError",
      statusCode: 401,
      code: "UNAUTHORIZED",
    });

    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(globalHandler).toHaveBeenCalledTimes(1);
    unregister();
  });

  it("ignores stale 401 unauthorized callbacks after advanceSessionEpoch()", async () => {
    let resolveDelayed401: ((value: Response) => void) | undefined;
    const delayedPromise = new Promise<Response>((resolve) => {
      resolveDelayed401 = resolve;
    });

    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockReturnValue(delayedPromise));

    const globalHandler = vi.fn();
    const unregister = setUnauthorizedHandler(globalHandler);

    const staleRequest = apiRequest("/resources");
    // Session switches to a newly authenticated user before the old 401 settles
    advanceSessionEpoch();
    resolveDelayed401?.(
      mockJsonResponse(
        {
          success: false,
          message: "Authentication required",
          code: "UNAUTHORIZED",
          timestamp: "2026-01-01T00:00:00.000Z",
        },
        401,
      ),
    );

    await expect(staleRequest).rejects.toMatchObject({ statusCode: 401 });
    expect(globalHandler).not.toHaveBeenCalled();
    unregister();
  });
});
