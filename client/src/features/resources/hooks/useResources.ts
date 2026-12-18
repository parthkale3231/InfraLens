import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOwnerQueryKeyScope } from "@/hooks/useOwnerQueryKeyScope.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";
import {
  createDependency,
  createResource,
  deleteDependency,
  deleteResource,
  getFailureImpact,
  getResourceById,
  getResourceDependencies,
  getResourceStats,
  getTopology,
  listResources,
  updateResource,
} from "../api/resourcesApi.ts";
import type { ResourceMutationPayload, ResourceQueryParams } from "../types/resource.ts";

export function useResourcesListQuery(params: ResourceQueryParams = {}, enabled = true) {
  const userId = useOwnerQueryKeyScope();
  const normalizedParams: Record<string, unknown> = { ...params };

  return useQuery({
    queryKey: queryKeys.resources.list(userId, normalizedParams),
    queryFn: ({ signal }) => listResources(params, signal),
    enabled: Boolean(userId) && enabled,
  });
}

export function useResourceStatsQuery(enabled = true) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.resources.stats(userId),
    queryFn: ({ signal }) => getResourceStats(signal),
    enabled: Boolean(userId) && enabled,
  });
}

export function useResourceDetailQuery(resourceId: string | undefined, enabled = true) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.resources.detail(userId, resourceId ?? ""),
    queryFn: ({ signal }) => getResourceById(resourceId ?? "", signal),
    enabled: Boolean(userId) && Boolean(resourceId) && enabled,
  });
}

export function useResourceDependenciesQuery(
  resourceId: string | undefined,
  enabled = true,
) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.dependencies.resource(userId, resourceId ?? ""),
    queryFn: ({ signal }) => getResourceDependencies(resourceId ?? "", signal),
    enabled: Boolean(userId) && Boolean(resourceId) && enabled,
  });
}

export function useTopologyQuery(enabled = true) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.dependencies.topology(userId),
    queryFn: ({ signal }) => getTopology(signal),
    enabled: Boolean(userId) && enabled,
  });
}

export function useFailureImpactQuery(resourceId: string | undefined, enabled = true) {
  const userId = useOwnerQueryKeyScope();

  return useQuery({
    queryKey: queryKeys.dependencies.impact(userId, resourceId ?? ""),
    queryFn: ({ signal }) => getFailureImpact(resourceId ?? "", signal),
    enabled: Boolean(userId) && Boolean(resourceId) && enabled,
  });
}

export function useCreateResourceMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (payload: ResourceMutationPayload) => createResource(payload),
    onSuccess: async () => {
      await Promise.all([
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

export function useUpdateResourceMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (input: {
      resourceId: string;
      payload: Partial<ResourceMutationPayload>;
    }) => updateResource(input.resourceId, input.payload),
    onSuccess: async () => {
      await Promise.all([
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

export function useDeleteResourceMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (resourceId: string) => deleteResource(resourceId),
    onSuccess: async () => {
      await Promise.all([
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

export function useCreateDependencyMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (input: { sourceResourceId: string; dependencyId: string }) =>
      createDependency(input.sourceResourceId, input.dependencyId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.dependencies.scoped(userId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.rootCause.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.simulations.active(userId) }),
      ]);
    },
  });
}

export function useDeleteDependencyMutation() {
  const queryClient = useQueryClient();
  const userId = useOwnerQueryKeyScope();

  return useMutation({
    mutationFn: (input: { sourceResourceId: string; dependencyId: string }) =>
      deleteDependency(input.sourceResourceId, input.dependencyId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.dependencies.scoped(userId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.rootCause.scoped(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.simulations.active(userId) }),
      ]);
    },
  });
}
