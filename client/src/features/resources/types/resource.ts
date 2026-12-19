import type {
  CloudMonitoringStatus,
  ImpactType,
  ResourceEnvironment,
  ResourceMetadataValue,
  ResourceProvider,
  ResourceSortField,
  ResourceSource,
  ResourceStatus,
  ResourceSyncStatus,
  ResourceType,
} from "@infralens/shared";
import type { PaginationState } from "@/components/common/TablePagination.tsx";
import type {
  MonitoringCoverageStatus,
  MonitoringHealthEvaluationDto,
} from "@/features/integrations/types/cloud.ts";

export interface ResourceMonitoringMetricSummaryDto {
  id: string;
  label: string;
  latestValue: number | null;
  unit: string;
  hasData: boolean;
  stat: string;
  latestTimestamp?: string;
}

export interface ResourceMonitoringSummaryDto {
  hasSnapshot: boolean;
  observedStatus: CloudMonitoringStatus;
  lastEvaluatedStatus?: CloudMonitoringStatus;
  coverageStatus: MonitoringCoverageStatus | "NOT_MONITORED";
  stale: boolean;
  partialData: boolean;
  observedAt?: string;
  fetchedAt?: string;
  expiresAt?: string;
  s3StorageClassCoverageNote?: string;
  evaluations: MonitoringHealthEvaluationDto[];
  metricsSummary: ResourceMonitoringMetricSummaryDto[];
}

export interface ResourceDto {
  id: string;
  name: string;
  provider: ResourceProvider;
  type: ResourceType;
  environment: ResourceEnvironment;
  region: string;
  status: ResourceStatus;
  monthlyCostUsd: string;
  costEstimateSet?: boolean;
  source: ResourceSource;
  cloudConnectionId?: string;
  externalResourceId?: string;
  externalResourceArn?: string;
  providerState?: string;
  syncStatus?: ResourceSyncStatus;
  lastSyncedAt?: string;
  monitoring?: ResourceMonitoringSummaryDto;
  description?: string;
  tags: string[];
  metadata: Record<string, ResourceMetadataValue>;
  createdAt: string;
  updatedAt: string;
}

export interface ResourceListResult {
  resources: ResourceDto[];
  pagination: PaginationState;
}

export interface CachedAwsCostSummaryDto {
  available: boolean;
  connectionId?: string;
  connectionName?: string;
  maskedAccountId?: string;
  currency?: string | null;
  multiCurrencyDetected?: boolean;
  currentMonthToDateAmount?: string | null;
  estimated?: boolean;
  fetchedAt?: string;
  stale?: boolean;
}

export interface ResourceMonitoringCoverageStats {
  supportedResources: number;
  monitoredResources: number;
  healthVerifiedResources: number;
  capacityOnlyResources: number;
  insufficientSignalResources: number;
  staleSnapshotResources: number;
  unmonitoredResources: number;
  coveragePercentage: number;
}

export interface ResourceStatsResult {
  totalResources: number;
  healthyResources: number;
  warningResources: number;
  criticalResources: number;
  unknownResources: number;
  observedHealthResources?: number;
  healthCoveragePercentage?: number;
  healthPercentage: number;
  monitoringCoverage?: ResourceMonitoringCoverageStats;
  monthlyCostUsd: string;
  annualCostUsd: string;
  costEstimatedResources?: number;
  unsetCostResources?: number;
  costCoveragePercentage?: number;
  cachedAwsCostSummary?: CachedAwsCostSummaryDto;
  byProvider: Record<string, number>;
  byEnvironment: Record<string, number>;
  byType: Record<string, number>;
}

export interface ResourceSummaryDto {
  id: string;
  name: string;
  provider: ResourceProvider;
  type: ResourceType;
  environment: ResourceEnvironment;
  region: string;
  status: ResourceStatus;
}

export interface ResourceDependenciesResult {
  resource: ResourceDto;
  dependencies: ResourceSummaryDto[];
  dependents: ResourceSummaryDto[];
  dependencyCount: number;
  dependentCount: number;
}

export interface DependencyDto {
  id: string;
  sourceResourceId: string;
  targetResourceId: string;
  createdAt: string;
}

export interface TopologyNodeDto {
  id: string;
  label: string;
  type: ResourceType;
  provider: ResourceProvider;
  environment: ResourceEnvironment;
  status: ResourceStatus;
  region: string;
}

export interface TopologyEdgeDto {
  id: string;
  source: string;
  target: string;
}

export interface TopologyResult {
  nodes: TopologyNodeDto[];
  edges: TopologyEdgeDto[];
}

export interface ImpactedNodeDto {
  id: string;
  name: string;
  type: ResourceType;
  provider: ResourceProvider;
  environment: ResourceEnvironment;
  status: ResourceStatus;
  region: string;
  distance: number;
  impactType: ImpactType;
}

export interface ImpactAnalysisResult {
  origin: ResourceSummaryDto;
  summary: {
    totalAffected: number;
    directlyAffected: number;
    indirectlyAffected: number;
    maximumDepth: number;
  };
  affectedResources: ImpactedNodeDto[];
}

export interface ResourceQueryParams {
  page?: number;
  limit?: number;
  search?: string;
  provider?: ResourceProvider;
  type?: ResourceType;
  environment?: ResourceEnvironment;
  status?: ResourceStatus;
  source?: ResourceSource;
  sortBy?: ResourceSortField;
  sortOrder?: "asc" | "desc";
}

export interface ResourceMutationPayload {
  name: string;
  provider: ResourceProvider;
  type: ResourceType;
  environment: ResourceEnvironment;
  region: string;
  status?: ResourceStatus;
  monthlyCostUsd?: string;
  costEstimateSet?: boolean;
  description?: string;
  tags?: string[];
  metadata?: Record<string, ResourceMetadataValue>;
}
