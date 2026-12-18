import { QueryClient, type Query } from "@tanstack/react-query";
import { ApiClientError } from "@/lib/api/client.ts";

const NON_RETRYABLE_STATUS_CODES = new Set([400, 401, 403, 404, 409, 413, 415, 422, 429]);

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) {
    return false;
  }

  if (error instanceof ApiClientError) {
    if (error.isAborted || NON_RETRYABLE_STATUS_CODES.has(error.statusCode)) {
      return false;
    }
  }

  return true;
}

export function isPrivateQuery(query: Query): boolean {
  const rootKey = query.queryKey[0];
  return rootKey !== "system" && rootKey !== "auth";
}

export async function clearPrivateQueryCache(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries({ predicate: isPrivateQuery });
  queryClient.removeQueries({ predicate: isPrivateQuery });
}

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: false,
        retry: shouldRetryQuery,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

export const appQueryClient = createAppQueryClient();
