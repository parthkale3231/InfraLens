import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query/queryKeys.ts";
import { getCurrentUser } from "../api/authApi.ts";

export function useCurrentUser() {
  return useQuery({
    queryKey: queryKeys.auth.me(),
    queryFn: ({ signal }) => getCurrentUser(signal),
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
  });
}
