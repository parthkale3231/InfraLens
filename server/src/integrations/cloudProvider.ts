import type {
  ActiveCloudProvider,
  AwsDiscoveryService,
  CloudServiceCheckStatus,
  ResourceMetadataValue,
  ResourceStatus,
  ResourceType,
} from "@infralens/shared";

export interface CloudConnectionTarget {
  connectionId: string;
  ownerId: string;
  provider: ActiveCloudProvider;
  accountId?: string;
  roleArn: string;
  externalId: string;
  regions: string[];
}

export interface NormalizedCloudResource {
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
}

export interface CloudServiceCheckResult {
  service: AwsDiscoveryService;
  region: string;
  status: CloudServiceCheckStatus;
  discoveredCount: number;
  message: string;
}

export interface CloudConnectionVerificationResult {
  verifiedAccountId: string;
  verifiedAt: string;
  serviceChecks: CloudServiceCheckResult[];
}

export interface CloudDiscoveryResult {
  verifiedAccountId: string;
  discoveredAt: string;
  complete: boolean;
  partialFailure: boolean;
  regionsChecked: string[];
  resources: NormalizedCloudResource[];
  serviceChecks: CloudServiceCheckResult[];
}

export interface ExistingCloudResourceSnapshot {
  id: string;
  type: ResourceType;
  region: string;
  cloudAccountId: string;
  cloudScope: string;
  externalResourceId: string;
}

export interface CloudSyncDiff {
  discovery: CloudDiscoveryResult;
  matchedResourceIds: Map<string, NormalizedCloudResource>;
  newlyDiscovered: NormalizedCloudResource[];
  missingResourceIds: string[];
}

export interface CloudProviderAdapter {
  readonly provider: ActiveCloudProvider;
  testConnection(
    target: CloudConnectionTarget,
  ): Promise<CloudConnectionVerificationResult>;
  discoverResources(
    target: CloudConnectionTarget,
    regionsOverride?: readonly string[],
  ): Promise<CloudDiscoveryResult>;
  normalizeResource(raw: unknown): NormalizedCloudResource;
  synchronizeResources(
    target: CloudConnectionTarget,
    existingImported: readonly ExistingCloudResourceSnapshot[],
  ): Promise<CloudSyncDiff>;
}
