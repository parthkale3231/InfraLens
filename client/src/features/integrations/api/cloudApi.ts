import { apiRequest } from "@/lib/api/client.ts";
import type {
  AwsSetupTemplate,
  CloudConnectionDto,
  CloudConnectionVerificationResultDto,
  CloudDiscoveryResultDto,
  CloudImportResultDto,
  CloudIntegrationPublicConfig,
  CloudSyncResultDto,
  CreateCloudConnectionPayload,
  DiscoverCloudResourcesPayload,
  ImportCloudResourcesPayload,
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
