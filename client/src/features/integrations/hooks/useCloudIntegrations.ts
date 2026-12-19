import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOwnerQueryKeyScope } from "@/hooks/useOwnerQueryKeyScope.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";
import {
  createCloudConnection,
  disconnectCloudConnection,
  discoverCloudResources,
  getCloudConnection,
  getConnectionCosts,
  getConnectionMonitoring,
  getResourceMetrics,
  importCloudResources,
  listCloudConnections,
  refreshConnectionCosts,
  refreshConnectionMonitoring,
  refreshResourceMetrics,
  syncCloudConnection,
  updateCloudConnection,
  verifyCloudConnection,
} from "../api/cloudApi.ts";
import type {
  CloudMonitoringQueryParams,
  CreateCloudConnectionPayload,
  DiscoverCloudResourcesPayload,
  ImportCloudResourcesPayload,
  UpdateCloudConnectionPayload,
  VerifyCloudConnectionPayload,
} from "../types/cloud.ts";

export function useCloudConnectionsQuery(enabled = true) {
  const userId = useOwnerQueryKeyScope();
  return useQuery({
    queryKey: queryKeys.cloud.connections(userId),
    queryFn: ({ signal }) => listCloudConnections(signal),
    enabled: Boolean(userId) && enabled,
  });
}

export function useCloudConnectionDetailQuery(
  connectionId: string | undefined,
  enabled = true,
) {
  const userId = useOwnerQueryKeyScope();
  return useQuery({
    queryKey: queryKeys.cloud.connectionDetail(userId, connectionId ?? ""),
    queryFn: ({ signal }) => getCloudConnection(connectionId ?? "", signal),
    enabled: Boolean(userId) && Boolean(connectionId) && enabled,
  });
}

export function useCreateCloudConnectionMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (payload: CreateCloudConnectionPayload) => createCloudConnection(payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.cloud.scoped(userId) });
    },
  });
}

export function useUpdateCloudConnectionMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: ({
      connectionId,
      payload,
    }: {
      connectionId: string;
      payload: UpdateCloudConnectionPayload;
    }) => updateCloudConnection(connectionId, payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.cloud.scoped(userId) });
    },
  });
}

export function useVerifyCloudConnectionMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: ({
      connectionId,
      payload,
    }: {
      connectionId: string;
      payload?: VerifyCloudConnectionPayload;
    }) => verifyCloudConnection(connectionId, payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.cloud.scoped(userId) });
    },
  });
}

export function useDiscoverCloudResourcesMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: ({
      connectionId,
      payload,
    }: {
      connectionId: string;
      payload?: DiscoverCloudResourcesPayload;
    }) => discoverCloudResources(connectionId, payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.cloud.scoped(userId) });
    },
  });
}

export function useImportCloudResourcesMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: ({
      connectionId,
      payload,
    }: {
      connectionId: string;
      payload: ImportCloudResourcesPayload;
    }) => importCloudResources(connectionId, payload),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.cloud.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.resources.scoped(userId) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.dependencies.scoped(userId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.simulations.active(userId) }),
      ]);
    },
  });
}

export function useSyncCloudConnectionMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (connectionId: string) => syncCloudConnection(connectionId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.cloud.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.resources.scoped(userId) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.dependencies.scoped(userId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.rootCause.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.simulations.active(userId) }),
      ]);
    },
  });
}

export function useDisconnectCloudConnectionMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (connectionId: string) => disconnectCloudConnection(connectionId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.cloud.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.resources.scoped(userId) }),
      ]);
    },
  });
}

export function useConnectionCostsQuery(
  connectionId: string | undefined,
  enabled = true,
) {
  const userId = useOwnerQueryKeyScope();
  return useQuery({
    queryKey: queryKeys.cloud.costs(userId, connectionId ?? ""),
    queryFn: ({ signal }) => getConnectionCosts(connectionId ?? "", signal),
    enabled: Boolean(userId) && Boolean(connectionId) && enabled,
    refetchOnWindowFocus: false,
  });
}

export function useRefreshConnectionCostsMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (connectionId: string) => refreshConnectionCosts(connectionId),
    onSuccess: async (data, connectionId) => {
      queryClient.setQueryData(queryKeys.cloud.costs(userId, connectionId), data);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.resources.stats(userId),
      });
    },
  });
}

export function useConnectionMonitoringQuery(
  connectionId: string | undefined,
  params: CloudMonitoringQueryParams = {},
  enabled = true,
) {
  const userId = useOwnerQueryKeyScope();
  return useQuery({
    queryKey: queryKeys.cloud.monitoring(userId, connectionId ?? "", { ...params }),
    queryFn: ({ signal }) => getConnectionMonitoring(connectionId ?? "", params, signal),
    enabled: Boolean(userId) && Boolean(connectionId) && enabled,
    refetchOnWindowFocus: false,
  });
}

export function useRefreshConnectionMonitoringMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: ({
      connectionId,
      regions,
    }: {
      connectionId: string;
      regions?: string[];
    }) => refreshConnectionMonitoring(connectionId, regions),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.cloud.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.resources.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.rootCause.scoped(userId) }),
      ]);
    },
  });
}

export function useResourceMetricsQuery(resourceId: string | undefined, enabled = true) {
  const userId = useOwnerQueryKeyScope();
  return useQuery({
    queryKey: queryKeys.resources.metrics(userId, resourceId ?? ""),
    queryFn: ({ signal }) => getResourceMetrics(resourceId ?? "", signal),
    enabled: Boolean(userId) && Boolean(resourceId) && enabled,
    refetchOnWindowFocus: false,
  });
}

export function useRefreshResourceMetricsMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (resourceId: string) => refreshResourceMetrics(resourceId),
    onSuccess: async (data, resourceId) => {
      queryClient.setQueryData(queryKeys.resources.metrics(userId, resourceId), data);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.cloud.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.rootCause.scoped(userId) }),
      ]);
    },
  });
}
