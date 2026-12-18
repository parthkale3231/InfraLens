import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@/lib/api/client.ts";
import { createAppQueryClient, shouldRetryQuery } from "@/lib/query/queryClient.ts";
import { useApiHealthQuery } from "./useApiHealthQuery.ts";

describe("useApiHealthQuery and query retry policy", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("disables retries for aborted requests and client 4xx responses", () => {
    expect(
      shouldRetryQuery(
        0,
        new ApiClientError("Aborted", {
          statusCode: 0,
          code: "REQUEST_ABORTED",
          isAborted: true,
        }),
      ),
    ).toBe(false);
    expect(
      shouldRetryQuery(
        0,
        new ApiClientError("Unauthorized", { statusCode: 401, code: "UNAUTHORIZED" }),
      ),
    ).toBe(false);
    expect(
      shouldRetryQuery(
        0,
        new ApiClientError("Not Found", { statusCode: 404, code: "NOT_FOUND" }),
      ),
    ).toBe(false);
    expect(
      shouldRetryQuery(
        0,
        new ApiClientError("Rate Limited", {
          statusCode: 429,
          code: "RATE_LIMIT_EXCEEDED",
        }),
      ),
    ).toBe(false);
    expect(
      shouldRetryQuery(
        0,
        new ApiClientError("Server Error", {
          statusCode: 503,
          code: "SERVICE_UNAVAILABLE",
        }),
      ),
    ).toBe(true);
    expect(
      shouldRetryQuery(
        1,
        new ApiClientError("Server Error", {
          statusCode: 503,
          code: "SERVICE_UNAVAILABLE",
        }),
      ),
    ).toBe(true);
    expect(
      shouldRetryQuery(
        2,
        new ApiClientError("Server Error", {
          statusCode: 503,
          code: "SERVICE_UNAVAILABLE",
        }),
      ),
    ).toBe(false);
  });

  it("fetches backend API health payload cleanly", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            success: true,
            message: "InfraLens API is running",
            environment: "development",
            timestamp: "2026-01-01T00:00:00.000Z",
            uptime: 128,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const queryClient = createAppQueryClient();
    queryClient.setDefaultOptions({
      queries: {
        ...queryClient.getDefaultOptions().queries,
        retryDelay: 0,
      },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useApiHealthQuery(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toMatchObject({
      success: true,
      environment: "development",
      uptime: 128,
    });
  });

  it("surfaces normalized API error when backend is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch")),
    );

    const queryClient = createAppQueryClient();
    queryClient.setDefaultOptions({
      queries: {
        ...queryClient.getDefaultOptions().queries,
        retryDelay: 0,
      },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useApiHealthQuery(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiClientError);
    expect((result.current.error as ApiClientError).code).toBe("NETWORK_ERROR");
  });
});
