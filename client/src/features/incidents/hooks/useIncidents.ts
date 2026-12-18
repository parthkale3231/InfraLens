import type { IncidentSource } from "@infralens/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOwnerQueryKeyScope } from "@/hooks/useOwnerQueryKeyScope.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";
import {
  addInvestigationNote,
  createIncident,
  getIncidentById,
  getIncidentStats,
  getIncidentTimeline,
  listIncidents,
  transitionIncidentStatus,
} from "../api/incidentsApi.ts";
import type {
  CreateIncidentPayload,
  IncidentQueryParams,
  TransitionIncidentStatusPayload,
} from "../types/incident.ts";

export function useIncidentsListQuery(params: IncidentQueryParams = {}, enabled = true) {
  const userId = useOwnerQueryKeyScope();
  const normalizedParams: Record<string, unknown> = { ...params };

  return useQuery({
    queryKey: queryKeys.incidents.list(userId, normalizedParams),
    queryFn: ({ signal }) => listIncidents(params, signal),
    enabled: Boolean(userId) && enabled,
  });
}

export function useIncidentStatsQuery(source?: IncidentSource, enabled = true) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.incidents.stats(userId, source),
    queryFn: ({ signal }) => getIncidentStats(source, signal),
    enabled: Boolean(userId) && enabled,
  });
}

export function useIncidentDetailQuery(incidentId: string | undefined, enabled = true) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.incidents.detail(userId, incidentId ?? ""),
    queryFn: ({ signal }) => getIncidentById(incidentId ?? "", signal),
    enabled: Boolean(userId) && Boolean(incidentId) && enabled,
  });
}

export function useIncidentTimelineQuery(incidentId: string | undefined, enabled = true) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.incidents.timeline(userId, incidentId ?? ""),
    queryFn: ({ signal }) => getIncidentTimeline(incidentId ?? "", signal),
    enabled: Boolean(userId) && Boolean(incidentId) && enabled,
  });
}

export function useCreateIncidentMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (payload: CreateIncidentPayload) => createIncident(payload),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.incidents.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.rootCause.scoped(userId) }),
      ]);
    },
  });
}

export function useTransitionIncidentStatusMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (input: {
      incidentId: string;
      payload: TransitionIncidentStatusPayload;
    }) => transitionIncidentStatus(input.incidentId, input.payload),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.incidents.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.rootCause.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.simulations.scoped(userId) }),
      ]);
    },
  });
}

export function useAddInvestigationNoteMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (input: { incidentId: string; message: string }) =>
      addInvestigationNote(input.incidentId, input.message),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.incidents.scoped(userId),
      });
    },
  });
}
