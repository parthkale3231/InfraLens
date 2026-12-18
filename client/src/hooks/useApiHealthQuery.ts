import { useQuery } from "@tanstack/react-query";
import { fetchApiHealth } from "@/lib/api/health.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";

export function useApiHealthQuery() {
  return useQuery({
    queryKey: queryKeys.system.apiHealth(),
    queryFn: ({ signal }) => fetchApiHealth(signal),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}
