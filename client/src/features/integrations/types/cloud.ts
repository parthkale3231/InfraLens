import type {
  ActiveCloudProvider,
  AwsDiscoveryService,
  CloudConnectionStatus,
  CloudServiceCheckStatus,
  ResourceEnvironment,
  ResourceMetadataValue,
  ResourceStatus,
  ResourceType,
} from "@infralens/shared";
import type { ResourceDto } from "@/features/resources/types/resource.ts";

export interface CloudSyncSummaryDto {
  discovered: number;
  imported: number;
  updated: number;
  unchanged: number;
  stale: number;
  failed: number;
  skipped: number;
}

export interface CloudConnectionDto {
  id: string;
  provider: ActiveCloudProvider;
  displayName: string;
  maskedAccountId?: string;
  roleConfigured: boolean;
  roleName?: string;
  externalId: string;
  regions: string[];
  status: CloudConnectionStatus;
  importedResourceCount?: number;
  lastVerifiedAt?: string;
  lastSyncAt?: string;
  lastSuccessfulSyncAt?: string;
  lastSyncSummary?: CloudSyncSummaryDto;
  lastErrorCode?: string;
  lastErrorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CloudIntegrationPublicConfig {
  enabled: boolean;
  provider: ActiveCloudProvider;
  mode: "assume_role" | "default_chain";
  defaultRegion: string;
  allowedRegions: string[];
  allowlistConfigured: boolean;
  previewTtlMinutes: number;
}

export interface AwsSetupTemplate {
  sourcePrincipalArn: string;
  readOnlyActions: string[];
  trustPolicyJson: string;
  permissionsPolicyJson: string;
}

export interface CloudServiceCheckResultDto {
  service: AwsDiscoveryService;
  region: string;
  status: CloudServiceCheckStatus;
  discoveredCount: number;
  message: string;
}

export interface CloudConnectionVerificationResultDto {
  verifiedAccountId: string;
  verifiedAt: string;
  serviceChecks: CloudServiceCheckResultDto[];
}

export interface DiscoveryPreviewItemDto {
  discoveryKey: string;
  name: string;
  provider: ActiveCloudProvider;
  type: Extract<ResourceType, "EC2" | "RDS" | "S3">;
  region: string;
  cloudAccountId: string;
  cloudScope: string;
  externalResourceId: string;
  externalResourceArn?: string;
  providerState: string;
  status: Extract<ResourceStatus, "UNKNOWN">;
  monthlyCostUsd: "0.00";
  costEstimateSet: false;
  tags: string[];
  metadata: Record<string, ResourceMetadataValue>;
  alreadyImported: boolean;
  existingResourceId?: string;
}

export interface CloudDiscoveryResultDto {
  previewToken: string;
  expiresAt: string;
  partialFailure: boolean;
  warningCode?: "AWS_DISCOVERY_PARTIAL";
  regionsChecked: string[];
  serviceChecks: CloudServiceCheckResultDto[];
  resources: DiscoveryPreviewItemDto[];
}

export interface CloudImportResultDto {
  importedCount: number;
  alreadyImportedCount: number;
  resources: ResourceDto[];
}

export interface CloudSyncResultDto {
  connection: CloudConnectionDto;
  partialFailure: boolean;
  warningCode?: "AWS_DISCOVERY_PARTIAL";
  summary: CloudSyncSummaryDto;
  serviceChecks: CloudServiceCheckResultDto[];
  staleResourceIds: string[];
}

export interface CreateCloudConnectionPayload {
  provider?: ActiveCloudProvider;
  displayName: string;
  regions: string[];
  roleArn?: string;
  accountId?: string;
}

export interface UpdateCloudConnectionPayload {
  displayName?: string;
  regions?: string[];
  roleArn?: string;
  accountId?: string;
}

export interface VerifyCloudConnectionPayload {
  roleArn?: string;
  accountId?: string;
}

export interface DiscoverCloudResourcesPayload {
  regions?: string[];
}

export interface ImportCloudResourcesPayload {
  previewToken: string;
  selectedResourceKeys: string[];
  environment: ResourceEnvironment;
}
