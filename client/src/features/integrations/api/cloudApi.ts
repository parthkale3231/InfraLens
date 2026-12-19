import { apiRequest } from "@/lib/api/client.ts";
import type {
  AwsSetupTemplate,
  CloudConnectionDto,
  CloudConnectionVerificationResultDto,
  CloudDiscoveryResultDto,
  CloudImportResultDto,
  CloudIntegrationPublicConfig,
  CloudMonitoringQueryParams,
  CloudSyncResultDto,
  ConnectionCostsResponseDto,
  ConnectionMonitoringResponseDto,
  CreateCloudConnectionPayload,
  DiscoverCloudResourcesPayload,
  ImportCloudResourcesPayload,
  SingleResourceMetricsResponseDto,
  UpdateCloudConnectionPayload,
  VerifyCloudConnectionPayload,
} from "../types/cloud.ts";

export function listCloudConnections(signal?: AbortSignal): Promise<{
  config: CloudIntegrationPublicConfig;
  connections: CloudConnectionDto[];
}> {
  return apiRequest<{
    config: CloudIntegrationPublicConfig;
    connections: CloudConnectionDto[];
  }>("/cloud/connections", { signal });
}

export function getCloudConnection(
  connectionId: string,
  signal?: AbortSignal,
): Promise<{
  connection: CloudConnectionDto;
  setupTemplate: AwsSetupTemplate;
  config: CloudIntegrationPublicConfig;
}> {
  return apiRequest<{
    connection: CloudConnectionDto;
    setupTemplate: AwsSetupTemplate;
    config: CloudIntegrationPublicConfig;
  }>(`/cloud/connections/${connectionId}`, { signal });
}

export function createCloudConnection(payload: CreateCloudConnectionPayload): Promise<{
  connection: CloudConnectionDto;
  setupTemplate: AwsSetupTemplate;
}> {
  return apiRequest<{
    connection: CloudConnectionDto;
    setupTemplate: AwsSetupTemplate;
  }>("/cloud/connections", {
    method: "POST",
    body: payload,
  });
}

export function updateCloudConnection(
  connectionId: string,
  payload: UpdateCloudConnectionPayload,
): Promise<{
  connection: CloudConnectionDto;
  setupTemplate: AwsSetupTemplate;
}> {
  return apiRequest<{
    connection: CloudConnectionDto;
    setupTemplate: AwsSetupTemplate;
  }>(`/cloud/connections/${connectionId}`, {
    method: "PATCH",
    body: payload,
  });
}

export function verifyCloudConnection(
  connectionId: string,
  payload: VerifyCloudConnectionPayload = {},
): Promise<{
  connection: CloudConnectionDto;
  verification: CloudConnectionVerificationResultDto;
}> {
  return apiRequest<{
    connection: CloudConnectionDto;
    verification: CloudConnectionVerificationResultDto;
  }>(`/cloud/connections/${connectionId}/verify`, {
    method: "POST",
    body: payload,
  });
}

export function discoverCloudResources(
  connectionId: string,
  payload: DiscoverCloudResourcesPayload = {},
): Promise<CloudDiscoveryResultDto> {
  return apiRequest<CloudDiscoveryResultDto>(
    `/cloud/connections/${connectionId}/discover`,
    {
      method: "POST",
      body: payload,
    },
  );
}

export function importCloudResources(
  connectionId: string,
  payload: ImportCloudResourcesPayload,
): Promise<CloudImportResultDto> {
  return apiRequest<CloudImportResultDto>(`/cloud/connections/${connectionId}/import`, {
    method: "POST",
    body: payload,
  });
}

export function syncCloudConnection(connectionId: string): Promise<CloudSyncResultDto> {
  return apiRequest<CloudSyncResultDto>(`/cloud/connections/${connectionId}/sync`, {
    method: "POST",
  });
}

export function disconnectCloudConnection(connectionId: string): Promise<{
  connection: CloudConnectionDto;
  disconnectedResourceCount: number;
}> {
  return apiRequest<{
    connection: CloudConnectionDto;
    disconnectedResourceCount: number;
  }>(`/cloud/connections/${connectionId}/disconnect`, {
    method: "POST",
  });
}

export function getConnectionCosts(
  connectionId: string,
  signal?: AbortSignal,
): Promise<ConnectionCostsResponseDto> {
  return apiRequest<ConnectionCostsResponseDto>(
    `/cloud/connections/${connectionId}/costs`,
    { signal },
  );
}

export function refreshConnectionCosts(
  connectionId: string,
): Promise<ConnectionCostsResponseDto> {
  return apiRequest<ConnectionCostsResponseDto>(
    `/cloud/connections/${connectionId}/costs/refresh`,
    {
      method: "POST",
      body: { confirmBillableRequest: true },
    },
  );
}

export function getConnectionMonitoring(
  connectionId: string,
  params: CloudMonitoringQueryParams = {},
  signal?: AbortSignal,
): Promise<ConnectionMonitoringResponseDto> {
  const sp = new URLSearchParams();
  if (params.region) sp.set("region", params.region);
  if (params.type) sp.set("type", params.type);
  if (params.status) sp.set("status", params.status);
  if (params.search?.trim()) sp.set("search", params.search.trim());
  const qs = sp.toString();

  return apiRequest<ConnectionMonitoringResponseDto>(
    `/cloud/connections/${connectionId}/monitoring${qs ? `?${qs}` : ""}`,
    { signal },
  );
}

export function refreshConnectionMonitoring(
  connectionId: string,
  regions?: string[],
): Promise<ConnectionMonitoringResponseDto> {
  return apiRequest<ConnectionMonitoringResponseDto>(
    `/cloud/connections/${connectionId}/monitoring/refresh`,
    {
      method: "POST",
      body: {
        confirmBillableRequest: true,
        ...(regions && regions.length > 0 ? { regions } : {}),
      },
    },
  );
}

export function getResourceMetrics(
  resourceId: string,
  signal?: AbortSignal,
): Promise<SingleResourceMetricsResponseDto> {
  return apiRequest<SingleResourceMetricsResponseDto>(
    `/resources/${resourceId}/metrics`,
    { signal },
  );
}

export function refreshResourceMetrics(
  resourceId: string,
): Promise<SingleResourceMetricsResponseDto> {
  return apiRequest<SingleResourceMetricsResponseDto>(
    `/resources/${resourceId}/metrics/refresh`,
    {
      method: "POST",
      body: { confirmBillableRequest: true },
    },
  );
}
