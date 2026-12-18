import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOwnerQueryKeyScope } from "@/hooks/useOwnerQueryKeyScope.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";
import {
  getActiveSimulation,
  getSimulationById,
  listSimulations,
  recoverSimulation,
  startSimulation,
} from "../api/simulationsApi.ts";
import type {
  RecoverSimulationPayload,
  SimulationOverlayResourceDto,
  SimulationQueryParams,
  StartSimulationPayload,
} from "../types/simulation.ts";

export function useActiveSimulationQuery(enabled = true) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.simulations.active(userId),
    queryFn: ({ signal }) => getActiveSimulation(signal),
    enabled: Boolean(userId) && enabled,
  });
}

export function useSimulationOverlayMap(enabled = true) {
  const activeQuery = useActiveSimulationQuery(enabled);

  const overlayByResourceId = useMemo(() => {
    const map = new Map<string, SimulationOverlayResourceDto>();
    const resources = activeQuery.data?.overlay?.resources;
    if (resources) {
      for (const item of resources) {
        map.set(item.resourceId, item);
      }
    }
    return map;
  }, [activeQuery.data?.overlay?.resources]);

  return {
    ...activeQuery,
    simulation: activeQuery.data?.simulation ?? null,
    overlay: activeQuery.data?.overlay ?? null,
    overlayByResourceId,
  };
}

export function useSimulationsListQuery(
  params: SimulationQueryParams = {},
  enabled = true,
) {
  const userId = useOwnerQueryKeyScope();
  const normalizedParams: Record<string, unknown> = { ...params };

  return useQuery({
    queryKey: queryKeys.simulations.list(userId, normalizedParams),
    queryFn: ({ signal }) => listSimulations(params, signal),
    enabled: Boolean(userId) && enabled,
  });
}

export function useSimulationDetailQuery(
  simulationId: string | undefined,
  enabled = true,
) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.simulations.detail(userId, simulationId ?? ""),
    queryFn: ({ signal }) => getSimulationById(simulationId ?? "", signal),
    enabled: Boolean(userId) && Boolean(simulationId) && enabled,
  });
}

export function useStartSimulationMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (payload: StartSimulationPayload) => startSimulation(payload),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.simulations.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.incidents.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.rootCause.scoped(userId) }),
      ]);
    },
  });
}

export function useRecoverSimulationMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (input: { simulationId: string; payload?: RecoverSimulationPayload }) =>
      recoverSimulation(input.simulationId, input.payload),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.simulations.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.incidents.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.rootCause.scoped(userId) }),
      ]);
    },
  });
}
