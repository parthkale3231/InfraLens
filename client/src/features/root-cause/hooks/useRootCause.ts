import { useQuery } from "@tanstack/react-query";
import { getSimulationRootCause } from "@/features/simulations/api/simulationsApi.ts";
import { useOwnerQueryKeyScope } from "@/hooks/useOwnerQueryKeyScope.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";
import { getIncidentRootCause, getResourceRootCause } from "../api/rootCauseApi.ts";

export function useResourceRootCauseQuery(
  resourceId: string | undefined,
  enabled = true,
) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.rootCause.resource(userId, resourceId ?? ""),
    queryFn: ({ signal }) => getResourceRootCause(resourceId ?? "", signal),
    enabled: Boolean(userId) && Boolean(resourceId) && enabled,
  });
}

export function useIncidentRootCauseQuery(
  incidentId: string | undefined,
  enabled = true,
) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.rootCause.incident(userId, incidentId ?? ""),
    queryFn: ({ signal }) => getIncidentRootCause(incidentId ?? "", signal),
    enabled: Boolean(userId) && Boolean(incidentId) && enabled,
  });
}

export function useSimulationRootCauseQuery(
  simulationId: string | undefined,
  resourceId: string | undefined,
  enabled = true,
) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.rootCause.simulation(
      userId,
      simulationId ?? "",
      resourceId ?? "",
    ),
    queryFn: ({ signal }) =>
      getSimulationRootCause(simulationId ?? "", resourceId ?? "", signal),
    enabled: Boolean(userId) && Boolean(simulationId) && Boolean(resourceId) && enabled,
  });
}
