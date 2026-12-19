import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOwnerQueryKeyScope } from "@/hooks/useOwnerQueryKeyScope.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";
import {
  createCloudConnection,
  disconnectCloudConnection,
  discoverCloudResources,
  getCloudConnection,
  importCloudResources,
  listCloudConnections,
  syncCloudConnection,
  updateCloudConnection,
  verifyCloudConnection,
} from "../api/cloudApi.ts";
import type {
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
