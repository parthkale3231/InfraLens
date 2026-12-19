import type {
  ActiveCloudProvider,
  AwsDiscoveryService,
  CloudConnectionStatus,
  CloudCostMetric,
  CloudMonitoringStatus,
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
  costExplorerEnabled?: boolean;
  cloudWatchEnabled?: boolean;
  costExplorerRegion?: string;
  costCacheTtlMinutes?: number;
  metricsCacheTtlMinutes?: number;
  costMaxRequestsPerDay?: number;
  metricsMaxRequestsPerDay?: number;
  monitoringThresholds?: {
    cpuWarningPercent: number;
    cpuCriticalPercent: number;
  };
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

export interface BudgetStatusDto {
  dateKey: string;
  requestsUsed: number;
  requestsLimit: number;
  requestsRemaining: number;
  metricQueriesUsed: number;
  lastRequestAt?: string;
}

export interface CostDailyPointDto {
  date: string;
  amount: string;
  currency: string;
  estimated: boolean;
}

export interface CostServiceBreakdownDto {
  service: string;
  amount: string;
  currency: string;
  sharePercent: number | null;
  estimated: boolean;
}

export interface CostAnalyticsSnapshotDto {
  connectionId: string;
  maskedAccountId?: string;
  metric: CloudCostMetric;
  costExplorerRegion: string;
  periodStart: string;
  periodEnd: string;
  previousMonthStart: string;
  previousMonthEnd: string;
  comparablePeriodStart: string;
  comparablePeriodEnd: string;
  currency: string | null;
  multiCurrencyDetected: boolean;
  currenciesFound: string[];
  currentMonthToDateAmount: string | null;
  previousMonthTotalAmount: string | null;
  previousComparableAmount: string | null;
  comparableDeltaAmount: string | null;
  comparableDeltaPercent: number | null;
  estimated: boolean;
  billedServicesCount: number;
  dailyTrend: CostDailyPointDto[];
  serviceBreakdown: CostServiceBreakdownDto[];
  emptyData: boolean;
  awsRequestsConsumed: number;
  fetchedAt: string;
  expiresAt: string;
  stale: boolean;
  lastAttemptedRefreshAt?: string;
  lastRefreshErrorCode?: string;
  lastRefreshErrorMessage?: string;
}

export interface ConnectionCostsResponseDto {
  enabled: boolean;
  integrationEnabled: boolean;
  costExplorerRegion: string;
  cacheTtlMinutes: number;
  cacheState: "FRESH" | "STALE" | "EMPTY";
  budget: BudgetStatusDto;
  snapshot: CostAnalyticsSnapshotDto | null;
}

export type MonitoringCoverageStatus =
  | "MONITORING_AVAILABLE"
  | "INSUFFICIENT_SIGNALS"
  | "CAPACITY_METRICS_ONLY"
  | "PARTIAL"
  | "ACCESS_DENIED";

export interface MetricDatapointDto {
  timestamp: string;
  value: number;
}

export interface CloudMetricSeriesDto {
  id: string;
  metricName: string;
  label: string;
  namespace: string;
  stat: string;
  unit: string;
  hasData: boolean;
  latestValue: number | null;
  latestTimestamp?: string;
  averageValue: number | null;
  maxValue: number | null;
  partialData: boolean;
  note?: string;
  datapoints: MetricDatapointDto[];
}

export interface MonitoringHealthEvaluationDto {
  metric: string;
  observedValue: number;
  unit: string;
  threshold: number;
  thresholdOperator: ">=" | "<=";
  windowDescription: string;
  severity: "HEALTHY" | "WARNING" | "CRITICAL" | "INFO";
  observedAt: string;
  summary: string;
}

export interface ResourceMonitoringSnapshotDto {
  resourceId: string;
  resourceName: string;
  resourceType: "EC2" | "RDS" | "S3";
  externalResourceId: string;
  connectionId: string;
  region: string;
  observedStatus: CloudMonitoringStatus;
  coverageStatus: MonitoringCoverageStatus;
  stale: boolean;
  partialData: boolean;
  s3StorageClassCoverageNote?: string;
  observedAt?: string;
  fetchedAt: string;
  expiresAt: string;
  metrics: CloudMetricSeriesDto[];
  evaluations: MonitoringHealthEvaluationDto[];
  lastAttemptedRefreshAt?: string;
  lastRefreshErrorCode?: string;
  lastRefreshErrorMessage?: string;
}

export interface ConnectionMonitoringResponseDto {
  enabled: boolean;
  integrationEnabled: boolean;
  cacheTtlMinutes: number;
  thresholds: {
    cpuWarningPercent: number;
    cpuCriticalPercent: number;
  };
  budget: BudgetStatusDto;
  summary: {
    totalMonitoredResources: number;
    healthy: number;
    warning: number;
    critical: number;
    unknown: number;
    stale: number;
  };
  lastRefreshedAt?: string;
  resources: ResourceMonitoringSnapshotDto[];
}

export interface SingleResourceMetricsResponseDto {
  enabled: boolean;
  integrationEnabled: boolean;
  supported: boolean;
  cacheTtlMinutes: number;
  thresholds: {
    cpuWarningPercent: number;
    cpuCriticalPercent: number;
  };
  budget: BudgetStatusDto | null;
  snapshot: ResourceMonitoringSnapshotDto | null;
}

export interface CloudMonitoringQueryParams {
  region?: string;
  type?: "EC2" | "RDS" | "S3";
  status?: CloudMonitoringStatus;
  search?: string;
}
