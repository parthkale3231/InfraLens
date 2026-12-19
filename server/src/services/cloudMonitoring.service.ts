import type {
  CloudMonitoringQueryInput,
  CloudMonitoringStatus,
  RefreshCloudMonitoringInput,
} from "@infralens/shared";
import mongoose from "mongoose";
import { AppError } from "../errors/AppError.js";
import {
  getActiveAwsClientFactory,
  getAwsRuntimeConfig,
} from "../integrations/aws/awsClientFactory.js";
import { assertRegionsAllowed } from "../integrations/aws/awsCredentials.js";
import {
  fetchCloudWatchMetricsForResources,
  type CloudWatchTargetResource,
} from "../integrations/aws/cloudWatchService.js";
import { evaluateCloudWatchResourceHealth } from "../integrations/aws/monitoringHealthEvaluator.js";
import { CloudConnectionModel } from "../models/cloudConnection.model.js";
import {
  CloudMetricSnapshotModel,
  type ICloudMetricSeries,
  type ICloudMetricSnapshot,
  type IMonitoringHealthEvaluation,
  type MonitoringCoverageStatus,
} from "../models/cloudMetricSnapshot.model.js";
import { ResourceModel } from "../models/resource.model.js";
import { buildOwnedResourceFilter } from "../utils/authorization.js";
import {
  getConnectionBudgetStatus,
  reserveDailyCloudApiRequest,
  type BudgetStatusSnapshot,
} from "./cloudBudget.service.js";
import { loadVerifiedConnectionForOperation } from "./cloudConnection.service.js";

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
  metrics: ICloudMetricSeries[];
  evaluations: IMonitoringHealthEvaluation[];
  lastAttemptedRefreshAt?: string;
  lastRefreshErrorCode?: string;
  lastRefreshErrorMessage?: string;
}

export interface MonitoringSummaryCounts {
  totalMonitoredResources: number;
  healthy: number;
  warning: number;
  critical: number;
  unknown: number;
  stale: number;
}

export interface ConnectionMonitoringResponse {
  enabled: boolean;
  integrationEnabled: boolean;
  cacheTtlMinutes: number;
  thresholds: {
    cpuWarningPercent: number;
    cpuCriticalPercent: number;
  };
  budget: BudgetStatusSnapshot;
  summary: MonitoringSummaryCounts;
  lastRefreshedAt?: string;
  resources: ResourceMonitoringSnapshotDto[];
}

export interface SingleResourceMetricsResponse {
  enabled: boolean;
  integrationEnabled: boolean;
  supported: boolean;
  cacheTtlMinutes: number;
  thresholds: {
    cpuWarningPercent: number;
    cpuCriticalPercent: number;
  };
  budget: BudgetStatusSnapshot | null;
  snapshot: ResourceMonitoringSnapshotDto | null;
}

const inFlightConnectionMetricsRefreshes = new Map<
  string,
  Promise<ConnectionMonitoringResponse>
>();
const inFlightResourceMetricsRefreshes = new Map<
  string,
  Promise<SingleResourceMetricsResponse>
>();

function toMonitoringSnapshotDto(
  doc: ICloudMetricSnapshot,
  now: Date = new Date(),
): ResourceMonitoringSnapshotDto {
  const isExpired = doc.expiresAt.getTime() <= now.getTime();
  const observedStatus: CloudMonitoringStatus = isExpired ? "STALE" : doc.status;

  return {
    resourceId: doc.resourceId.toString(),
    resourceName: doc.resourceName,
    resourceType: doc.resourceType,
    externalResourceId: doc.externalResourceId,
    connectionId: doc.cloudConnectionId.toString(),
    region: doc.region,
    observedStatus,
    coverageStatus: doc.coverageStatus,
    stale: isExpired,
    partialData: doc.partialData,
    ...(doc.s3StorageClassCoverageNote
      ? { s3StorageClassCoverageNote: doc.s3StorageClassCoverageNote }
      : {}),
    ...(doc.observedAt ? { observedAt: doc.observedAt.toISOString() } : {}),
    fetchedAt: doc.fetchedAt.toISOString(),
    expiresAt: doc.expiresAt.toISOString(),
    metrics: doc.metrics.map((m) => ({
      ...m,
      datapoints: m.datapoints.map((d) => ({ ...d })),
    })),
    evaluations: doc.evaluations.map((e) => ({ ...e })),
    ...(doc.lastAttemptedRefreshAt
      ? { lastAttemptedRefreshAt: doc.lastAttemptedRefreshAt.toISOString() }
      : {}),
    ...(doc.lastRefreshErrorCode
      ? { lastRefreshErrorCode: doc.lastRefreshErrorCode }
      : {}),
    ...(doc.lastRefreshErrorMessage
      ? { lastRefreshErrorMessage: doc.lastRefreshErrorMessage }
      : {}),
  };
}

function summarizeSnapshots(
  snapshots: readonly ResourceMonitoringSnapshotDto[],
): MonitoringSummaryCounts {
  const counts: MonitoringSummaryCounts = {
    totalMonitoredResources: snapshots.length,
    healthy: 0,
    warning: 0,
    critical: 0,
    unknown: 0,
    stale: 0,
  };

  for (const snap of snapshots) {
    if (snap.observedStatus === "HEALTHY") counts.healthy += 1;
    else if (snap.observedStatus === "WARNING") counts.warning += 1;
    else if (snap.observedStatus === "CRITICAL") counts.critical += 1;
    else if (snap.observedStatus === "STALE") counts.stale += 1;
    else counts.unknown += 1;
  }

  return counts;
}

/**
 * Reads cached CloudWatch monitoring snapshots for a connection strictly from MongoDB.
 * Never makes AWS CloudWatch GetMetricData calls on GET.
 */
export async function getConnectionMonitoringOverview(
  ownerId: string,
  connectionId: string,
  query: CloudMonitoringQueryInput = {},
  now: Date = new Date(),
): Promise<ConnectionMonitoringResponse> {
  const filter = buildOwnedResourceFilter(connectionId, ownerId);
  const connection = await CloudConnectionModel.findOne(filter).lean();
  if (!connection) {
    throw new AppError("Cloud connection not found", 404, "CLOUD_CONNECTION_NOT_FOUND");
  }

  const config = getAwsRuntimeConfig();
  const budget = await getConnectionBudgetStatus({
    ownerId: connection.ownerId,
    connectionId: connection._id,
    feature: "CLOUDWATCH",
    limit: config.metricsMaxRequestsPerDay,
    now,
  });

  const dbFilter: Record<string, unknown> = {
    ownerId: connection.ownerId,
    cloudConnectionId: connection._id,
  };
  if (query.region) {
    dbFilter["region"] = query.region;
  }
  if (query.type) {
    dbFilter["resourceType"] = query.type;
  }

  const docs = await CloudMetricSnapshotModel.find(dbFilter)
    .sort({ resourceName: 1, _id: 1 })
    .lean();

  let dtos = docs.map((doc) => toMonitoringSnapshotDto(doc, now));

  if (query.status) {
    dtos = dtos.filter((d) => d.observedStatus === query.status);
  }
  if (query.search) {
    const q = query.search.toLowerCase();
    dtos = dtos.filter(
      (d) =>
        d.resourceName.toLowerCase().includes(q) ||
        d.externalResourceId.toLowerCase().includes(q) ||
        d.region.toLowerCase().includes(q),
    );
  }

  let latestFetchedMs = -1;
  for (const dto of dtos) {
    const ms = Date.parse(dto.fetchedAt);
    if (Number.isFinite(ms) && ms > latestFetchedMs) {
      latestFetchedMs = ms;
    }
  }

  return {
    enabled: config.enabled && config.cloudWatchEnabled,
    integrationEnabled: config.enabled,
    cacheTtlMinutes: config.metricsCacheTtlMinutes,
    thresholds: {
      cpuWarningPercent: config.cpuWarningThresholdPercent,
      cpuCriticalPercent: config.cpuCriticalThresholdPercent,
    },
    budget,
    summary: summarizeSnapshots(dtos),
    ...(latestFetchedMs >= 0
      ? { lastRefreshedAt: new Date(latestFetchedMs).toISOString() }
      : {}),
    resources: dtos,
  };
}

/**
 * Triggers a manual user-confirmed CloudWatch refresh for imported EC2/RDS/S3 resources
 * linked to an active verified AWS connection, deduplicating concurrent requests and
 * preserving existing snapshots on failure.
 */
export async function refreshConnectionMonitoring(
  ownerId: string,
  connectionId: string,
  input: RefreshCloudMonitoringInput,
): Promise<ConnectionMonitoringResponse> {
  const config = getAwsRuntimeConfig();
  if (!config.enabled) {
    throw new AppError(
      "AWS cloud integration is disabled in this environment configuration.",
      503,
      "AWS_INTEGRATION_DISABLED",
    );
  }
  if (!config.cloudWatchEnabled) {
    throw new AppError(
      "AWS CloudWatch monitoring is disabled in this environment configuration.",
      503,
      "AWS_CLOUDWATCH_DISABLED",
    );
  }

  const connection = await loadVerifiedConnectionForOperation(ownerId, connectionId, {
    requireConnected: true,
  });
  const ownerIdStr = connection.ownerId.toString();
  const connIdStr = connection._id.toString();

  const targetRegions =
    input.regions && input.regions.length > 0 ? input.regions : [...connection.regions];
  for (const region of targetRegions) {
    if (!connection.regions.includes(region)) {
      throw new AppError(
        `AWS region "${region}" is not configured on this cloud connection.`,
        400,
        "VALIDATION_ERROR",
      );
    }
  }
  assertRegionsAllowed(targetRegions, config);

  const dedupeKey = `${ownerIdStr}:${connIdStr}:${targetRegions.slice().sort().join(",")}`;
  const inFlight = inFlightConnectionMetricsRefreshes.get(dedupeKey);
  if (inFlight) {
    return inFlight;
  }

  const refreshPromise = (async (): Promise<ConnectionMonitoringResponse> => {
    const now = new Date();
    const resourceDocs = await ResourceModel.find({
      ownerId: connection.ownerId,
      source: "CLOUD_IMPORT",
      cloudConnectionId: connection._id,
      type: { $in: ["EC2", "RDS", "S3"] },
      region: { $in: targetRegions },
    })
      .select("_id name type region externalResourceId metadata")
      .lean();

    const targets: CloudWatchTargetResource[] = resourceDocs
      .filter(
        (
          doc,
        ): doc is typeof doc & {
          type: "EC2" | "RDS" | "S3";
          externalResourceId: string;
        } => Boolean(doc.externalResourceId),
      )
      .map((doc) => ({
        resourceId: doc._id.toString(),
        resourceName: doc.name,
        type: doc.type,
        region: doc.region,
        externalResourceId: doc.externalResourceId,
      }));

    if (targets.length === 0) {
      return getConnectionMonitoringOverview(ownerIdStr, connIdStr, {}, now);
    }

    try {
      const fetchResult = await fetchCloudWatchMetricsForResources({
        target: {
          connectionId: connIdStr,
          ownerId: ownerIdStr,
          provider: connection.provider,
          ...(connection.accountId ? { accountId: connection.accountId } : {}),
          roleArn: connection.roleArn!,
          externalId: connection.externalId,
          regions: [...connection.regions],
        },
        resources: targets,
        config,
        clientFactory: getActiveAwsClientFactory(),
        now,
        onBeforeApiRequest: (metricQueryCount) =>
          reserveDailyCloudApiRequest({
            ownerId: connection.ownerId,
            connectionId: connection._id,
            accountId: connection.accountId ?? "unknown",
            feature: "CLOUDWATCH",
            limit: config.metricsMaxRequestsPerDay,
            metricQueryCount,
            now,
          }),
      });

      const fetchedAt = new Date();
      const expiresAt = new Date(
        fetchedAt.getTime() + config.metricsCacheTtlMinutes * 60 * 1000,
      );

      for (const item of fetchResult.resources) {
        const meta = targets.find((t) => t.resourceId === item.resourceId);
        if (!meta) continue;

        const evaluated = evaluateCloudWatchResourceHealth({
          resourceType: meta.type,
          metrics: item.metrics,
          thresholds: {
            cpuWarningPercent: config.cpuWarningThresholdPercent,
            cpuCriticalPercent: config.cpuCriticalThresholdPercent,
          },
          partialData: item.partialData,
        });

        await CloudMetricSnapshotModel.findOneAndUpdate(
          {
            ownerId: connection.ownerId,
            resourceId: new mongoose.Types.ObjectId(item.resourceId),
          },
          {
            $set: {
              cloudConnectionId: connection._id,
              accountId: connection.accountId ?? fetchResult.verifiedAccountId,
              resourceName: meta.resourceName,
              resourceType: meta.type,
              externalResourceId: meta.externalResourceId,
              provider: "AWS",
              region: meta.region,
              status: evaluated.status,
              coverageStatus: evaluated.coverageStatus,
              ...(evaluated.observedAt ? { observedAt: evaluated.observedAt } : {}),
              fetchedAt,
              expiresAt,
              partialData: item.partialData,
              ...(evaluated.s3StorageClassCoverageNote
                ? { s3StorageClassCoverageNote: evaluated.s3StorageClassCoverageNote }
                : {}),
              metrics: item.metrics,
              evaluations: evaluated.evaluations,
              lastAttemptedRefreshAt: fetchedAt,
            },
            $unset: {
              lastRefreshErrorCode: 1,
              lastRefreshErrorMessage: 1,
            },
          },
          { upsert: true },
        );
      }

      return getConnectionMonitoringOverview(ownerIdStr, connIdStr, {}, fetchedAt);
    } catch (err: unknown) {
      const appErr =
        err instanceof AppError
          ? err
          : new AppError(
              "Unable to refresh AWS CloudWatch metrics cleanly.",
              502,
              "AWS_CONNECTION_FAILED",
            );

      await CloudMetricSnapshotModel.updateMany(
        {
          ownerId: connection.ownerId,
          cloudConnectionId: connection._id,
        },
        {
          $set: {
            lastAttemptedRefreshAt: new Date(),
            lastRefreshErrorCode: appErr.code,
            lastRefreshErrorMessage: appErr.message.slice(0, 300),
          },
        },
      );

      throw appErr;
    } finally {
      inFlightConnectionMetricsRefreshes.delete(dedupeKey);
    }
  })();

  inFlightConnectionMetricsRefreshes.set(dedupeKey, refreshPromise);
  return refreshPromise;
}

/**
 * Reads cached CloudWatch metrics for a single resource (0 AWS API calls).
 */
export async function getSingleResourceMetrics(
  ownerId: string,
  resourceId: string,
  now: Date = new Date(),
): Promise<SingleResourceMetricsResponse> {
  const filter = buildOwnedResourceFilter(resourceId, ownerId);
  const resource = await ResourceModel.findOne(filter).lean();
  if (!resource) {
    throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
  }

  const config = getAwsRuntimeConfig();
  const supported =
    resource.source === "CLOUD_IMPORT" &&
    resource.provider === "AWS" &&
    (resource.type === "EC2" || resource.type === "RDS" || resource.type === "S3") &&
    Boolean(resource.cloudConnectionId) &&
    Boolean(resource.externalResourceId);

  const budget = resource.cloudConnectionId
    ? await getConnectionBudgetStatus({
        ownerId: resource.ownerId,
        connectionId: resource.cloudConnectionId,
        feature: "CLOUDWATCH",
        limit: config.metricsMaxRequestsPerDay,
        now,
      })
    : null;

  const snapshotDoc = await CloudMetricSnapshotModel.findOne({
    ownerId: resource.ownerId,
    resourceId: resource._id,
  }).lean();

  return {
    enabled: config.enabled && config.cloudWatchEnabled,
    integrationEnabled: config.enabled,
    supported,
    cacheTtlMinutes: config.metricsCacheTtlMinutes,
    thresholds: {
      cpuWarningPercent: config.cpuWarningThresholdPercent,
      cpuCriticalPercent: config.cpuCriticalThresholdPercent,
    },
    budget,
    snapshot: snapshotDoc ? toMonitoringSnapshotDto(snapshotDoc, now) : null,
  };
}

/**
 * Refreshes CloudWatch metrics for one supported imported AWS resource, enforcing
 * connection verification, daily budgets, and preserving cached snapshots on error.
 */
export async function refreshSingleResourceMetrics(
  ownerId: string,
  resourceId: string,
): Promise<SingleResourceMetricsResponse> {
  const config = getAwsRuntimeConfig();
  if (!config.enabled) {
    throw new AppError(
      "AWS cloud integration is disabled in this environment configuration.",
      503,
      "AWS_INTEGRATION_DISABLED",
    );
  }
  if (!config.cloudWatchEnabled) {
    throw new AppError(
      "AWS CloudWatch monitoring is disabled in this environment configuration.",
      503,
      "AWS_CLOUDWATCH_DISABLED",
    );
  }

  const filter = buildOwnedResourceFilter(resourceId, ownerId);
  const resource = await ResourceModel.findOne(filter).lean();
  if (!resource) {
    throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
  }

  if (
    resource.source !== "CLOUD_IMPORT" ||
    resource.provider !== "AWS" ||
    (resource.type !== "EC2" && resource.type !== "RDS" && resource.type !== "S3") ||
    !resource.cloudConnectionId ||
    !resource.externalResourceId
  ) {
    throw new AppError(
      "CloudWatch metric refresh is only supported for AWS-imported EC2, RDS, and S3 resources.",
      400,
      "UNSUPPORTED_MONITORING_RESOURCE",
    );
  }

  const connection = await loadVerifiedConnectionForOperation(
    ownerId,
    resource.cloudConnectionId.toString(),
    { requireConnected: true },
  );

  if (!connection.regions.includes(resource.region)) {
    throw new AppError(
      `Resource region "${resource.region}" is not enabled on its linked AWS connection.`,
      400,
      "VALIDATION_ERROR",
    );
  }

  const dedupeKey = `${ownerId}:${resource._id.toString()}`;
  const inFlight = inFlightResourceMetricsRefreshes.get(dedupeKey);
  if (inFlight) {
    return inFlight;
  }

  const refreshPromise = (async (): Promise<SingleResourceMetricsResponse> => {
    const now = new Date();
    const target: CloudWatchTargetResource = {
      resourceId: resource._id.toString(),
      resourceName: resource.name,
      type: resource.type as "EC2" | "RDS" | "S3",
      region: resource.region,
      externalResourceId: resource.externalResourceId!,
    };

    try {
      const fetchResult = await fetchCloudWatchMetricsForResources({
        target: {
          connectionId: connection._id.toString(),
          ownerId: connection.ownerId.toString(),
          provider: connection.provider,
          ...(connection.accountId ? { accountId: connection.accountId } : {}),
          roleArn: connection.roleArn!,
          externalId: connection.externalId,
          regions: [...connection.regions],
        },
        resources: [target],
        config,
        clientFactory: getActiveAwsClientFactory(),
        now,
        onBeforeApiRequest: (metricQueryCount) =>
          reserveDailyCloudApiRequest({
            ownerId: connection.ownerId,
            connectionId: connection._id,
            accountId: connection.accountId ?? "unknown",
            feature: "CLOUDWATCH",
            limit: config.metricsMaxRequestsPerDay,
            metricQueryCount,
            now,
          }),
      });

      const fetchedAt = new Date();
      const expiresAt = new Date(
        fetchedAt.getTime() + config.metricsCacheTtlMinutes * 60 * 1000,
      );
      const item = fetchResult.resources[0];

      if (item) {
        const evaluated = evaluateCloudWatchResourceHealth({
          resourceType: target.type,
          metrics: item.metrics,
          thresholds: {
            cpuWarningPercent: config.cpuWarningThresholdPercent,
            cpuCriticalPercent: config.cpuCriticalThresholdPercent,
          },
          partialData: item.partialData,
        });

        await CloudMetricSnapshotModel.findOneAndUpdate(
          {
            ownerId: resource.ownerId,
            resourceId: resource._id,
          },
          {
            $set: {
              cloudConnectionId: connection._id,
              accountId: connection.accountId ?? fetchResult.verifiedAccountId,
              resourceName: target.resourceName,
              resourceType: target.type,
              externalResourceId: target.externalResourceId,
              provider: "AWS",
              region: target.region,
              status: evaluated.status,
              coverageStatus: evaluated.coverageStatus,
              ...(evaluated.observedAt ? { observedAt: evaluated.observedAt } : {}),
              fetchedAt,
              expiresAt,
              partialData: item.partialData,
              ...(evaluated.s3StorageClassCoverageNote
                ? { s3StorageClassCoverageNote: evaluated.s3StorageClassCoverageNote }
                : {}),
              metrics: item.metrics,
              evaluations: evaluated.evaluations,
              lastAttemptedRefreshAt: fetchedAt,
            },
            $unset: {
              lastRefreshErrorCode: 1,
              lastRefreshErrorMessage: 1,
            },
          },
          { upsert: true },
        );
      }

      return getSingleResourceMetrics(ownerId, target.resourceId, fetchedAt);
    } catch (err: unknown) {
      const appErr =
        err instanceof AppError
          ? err
          : new AppError(
              "Unable to refresh AWS CloudWatch metrics cleanly.",
              502,
              "AWS_CONNECTION_FAILED",
            );

      await CloudMetricSnapshotModel.updateOne(
        {
          ownerId: resource.ownerId,
          resourceId: resource._id,
        },
        {
          $set: {
            lastAttemptedRefreshAt: new Date(),
            lastRefreshErrorCode: appErr.code,
            lastRefreshErrorMessage: appErr.message.slice(0, 300),
          },
        },
      );

      throw appErr;
    } finally {
      inFlightResourceMetricsRefreshes.delete(dedupeKey);
    }
  })();

  inFlightResourceMetricsRefreshes.set(dedupeKey, refreshPromise);
  return refreshPromise;
}
