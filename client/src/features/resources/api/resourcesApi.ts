import { apiRequest } from "@/lib/api/client.ts";
import type {
  DependencyDto,
  ImpactAnalysisResult,
  ResourceDependenciesResult,
  ResourceDto,
  ResourceListResult,
  ResourceMutationPayload,
  ResourceQueryParams,
  ResourceStatsResult,
  TopologyResult,
} from "../types/resource.ts";

function buildQueryString(params: ResourceQueryParams): string {
  const searchParams = new URLSearchParams();

  if (params.page !== undefined) {
    searchParams.set("page", String(params.page));
  }
  if (params.limit !== undefined) {
    searchParams.set("limit", String(params.limit));
  }
  if (params.search) {
    searchParams.set("search", params.search);
  }
  if (params.provider) {
    searchParams.set("provider", params.provider);
  }
  if (params.type) {
    searchParams.set("type", params.type);
  }
  if (params.environment) {
    searchParams.set("environment", params.environment);
  }
  if (params.status) {
    searchParams.set("status", params.status);
  }
  if (params.source) {
    searchParams.set("source", params.source);
  }
  if (params.sortBy) {
    searchParams.set("sortBy", params.sortBy);
  }
  if (params.sortOrder) {
    searchParams.set("sortOrder", params.sortOrder);
  }

  const encoded = searchParams.toString();
  return encoded ? `?${encoded}` : "";
}

export function listResources(
  params: ResourceQueryParams = {},
  signal?: AbortSignal,
): Promise<ResourceListResult> {
  return apiRequest<ResourceListResult>(`/resources${buildQueryString(params)}`, {
    signal,
  });
}

export function getResourceStats(signal?: AbortSignal): Promise<ResourceStatsResult> {
  return apiRequest<ResourceStatsResult>("/resources/stats", { signal });
}

export async function getResourceById(
  resourceId: string,
  signal?: AbortSignal,
): Promise<ResourceDto> {
  const result = await apiRequest<{ resource: ResourceDto }>(`/resources/${resourceId}`, {
    signal,
  });
  return result.resource;
}

export async function createResource(
  payload: ResourceMutationPayload,
): Promise<ResourceDto> {
  const result = await apiRequest<{ resource: ResourceDto }>("/resources", {
    method: "POST",
    body: payload,
  });
  return result.resource;
}

export async function updateResource(
  resourceId: string,
  payload: Partial<ResourceMutationPayload>,
): Promise<ResourceDto> {
  const result = await apiRequest<{ resource: ResourceDto }>(`/resources/${resourceId}`, {
    method: "PATCH",
    body: payload,
  });
  return result.resource;
}

export function deleteResource(resourceId: string): Promise<null> {
  return apiRequest<null>(`/resources/${resourceId}`, {
    method: "DELETE",
  });
}

export function getResourceDependencies(
  resourceId: string,
  signal?: AbortSignal,
): Promise<ResourceDependenciesResult> {
  return apiRequest<ResourceDependenciesResult>(`/resources/${resourceId}/dependencies`, {
    signal,
  });
}

export async function createDependency(
  sourceResourceId: string,
  dependencyId: string,
): Promise<DependencyDto> {
  const result = await apiRequest<{ dependency: DependencyDto }>(
    `/resources/${sourceResourceId}/dependencies`,
    {
      method: "POST",
      body: { dependencyId },
    },
  );
  return result.dependency;
}

export function deleteDependency(
  sourceResourceId: string,
  dependencyId: string,
): Promise<null> {
  return apiRequest<null>(`/resources/${sourceResourceId}/dependencies/${dependencyId}`, {
    method: "DELETE",
  });
}

export function getTopology(signal?: AbortSignal): Promise<TopologyResult> {
  return apiRequest<TopologyResult>("/resources/topology", { signal });
}

export function getFailureImpact(
  resourceId: string,
  signal?: AbortSignal,
): Promise<ImpactAnalysisResult> {
  return apiRequest<ImpactAnalysisResult>(`/resources/${resourceId}/impact`, { signal });
}
