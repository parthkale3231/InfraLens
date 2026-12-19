import {
  formatCentsToUsd,
  parseUsdToCents,
  type CreateResourceInput,
  type ResourceQueryInput,
  type ResourceSortField,
  type UpdateResourceInput,
} from "@infralens/shared";
import mongoose from "mongoose";
import { AppError } from "../errors/AppError.js";
import {
  CloudMetricSnapshotModel,
  type ICloudMetricSnapshot,
} from "../models/cloudMetricSnapshot.model.js";
import { DependencyModel } from "../models/dependency.model.js";
import { IncidentModel } from "../models/incident.model.js";
import {
  ResourceModel,
  type IResource,
  type ResourceDto,
  type ResourceMonitoringSummaryDto,
} from "../models/resource.model.js";
import {
  buildOwnedResourceFilter,
  buildOwnedScopeFilter,
} from "../utils/authorization.js";
import { withOwnerLock } from "../utils/ownerLock.js";
import { getLatestCachedOwnerCostSummary } from "./cloudCost.service.js";

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface ResourceListResult {
  resources: ResourceDto[];
  pagination: PaginationMeta;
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
  observedHealthResources: number;
  healthCoveragePercentage: number;
  healthPercentage: number;
  monitoringCoverage: ResourceMonitoringCoverageStats;
  monthlyCostUsd: string;
  annualCostUsd: string;
  costEstimatedResources: number;
  unsetCostResources: number;
  costCoveragePercentage: number;
  cachedAwsCostSummary: CachedAwsCostSummaryDto;
  byProvider: Record<string, number>;
  byEnvironment: Record<string, number>;
  byType: Record<string, number>;
}

type ResourceRecord = IResource & { _id: mongoose.Types.ObjectId };

interface GroupBucket {
  _id: string;
  count: number;
}

interface SummaryBucket {
  totalResources: number;
  healthyResources: number;
  warningResources: number;
  criticalResources: number;
  unknownResources: number;
  totalMonthlyCostCents: number;
  costEstimatedResources: number;
}

interface StatsFacetResult {
  summary: SummaryBucket[];
  byProvider: GroupBucket[];
  byEnvironment: GroupBucket[];
  byType: GroupBucket[];
}

const SORT_FIELD_MAP: Record<ResourceSortField, string> = {
  createdAt: "createdAt",
  updatedAt: "updatedAt",
  name: "normalizedName",
  monthlyCostUsd: "monthlyCostCents",
  status: "status",
  environment: "environment",
  provider: "provider",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isMongoDuplicateKeyError(err: unknown): boolean {
  if (!isRecord(err)) {
    return false;
  }

  if (err["code"] === 11000) {
    return true;
  }

  const cause = err["cause"];
  return isRecord(cause) && cause["code"] === 11000;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toDistributionMap(buckets: GroupBucket[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const bucket of buckets) {
    result[bucket._id] = bucket.count;
  }
  return result;
}

const CLOUD_MONITORED_AWS_TYPES = new Set(["EC2", "RDS", "S3"]);

function isAwsCloudMonitoringCandidate(
  doc: Pick<IResource, "source" | "provider" | "type">,
): boolean {
  return (
    (doc.source ?? "MANUAL") === "CLOUD_IMPORT" &&
    doc.provider === "AWS" &&
    CLOUD_MONITORED_AWS_TYPES.has(doc.type)
  );
}

function toResourceMonitoringSummary(
  doc: IResource,
  snapshot?: ICloudMetricSnapshot,
  now: Date = new Date(),
): ResourceMonitoringSummaryDto | undefined {
  if (snapshot) {
    const stale = snapshot.expiresAt.getTime() <= now.getTime();
    return {
      hasSnapshot: true,
      observedStatus: stale ? "STALE" : snapshot.status,
      lastEvaluatedStatus: snapshot.status,
      coverageStatus: snapshot.coverageStatus,
      stale,
      partialData: snapshot.partialData,
      ...(snapshot.observedAt ? { observedAt: snapshot.observedAt.toISOString() } : {}),
      fetchedAt: snapshot.fetchedAt.toISOString(),
      expiresAt: snapshot.expiresAt.toISOString(),
      ...(snapshot.s3StorageClassCoverageNote
        ? { s3StorageClassCoverageNote: snapshot.s3StorageClassCoverageNote }
        : {}),
      evaluations: snapshot.evaluations.map((e) => ({ ...e })),
      metricsSummary: snapshot.metrics.map((m) => ({
        id: m.id,
        label: m.label,
        latestValue: m.latestValue,
        unit: m.unit,
        hasData: m.hasData,
        stat: m.stat,
        ...(m.latestTimestamp ? { latestTimestamp: m.latestTimestamp } : {}),
      })),
    };
  }

  if (isAwsCloudMonitoringCandidate(doc)) {
    return {
      hasSnapshot: false,
      observedStatus: "UNKNOWN",
      coverageStatus: "NOT_MONITORED",
      stale: false,
      partialData: false,
      evaluations: [],
      metricsSummary: [],
    };
  }

  return undefined;
}

async function loadMonitoringSnapshotMap(
  ownerId: string,
  docs: readonly ResourceRecord[],
): Promise<Map<string, ICloudMetricSnapshot>> {
  const candidateIds = docs
    .filter((doc) => isAwsCloudMonitoringCandidate(doc))
    .map((doc) => doc._id);

  const map = new Map<string, ICloudMetricSnapshot>();
  if (candidateIds.length === 0) {
    return map;
  }

  const snapshots = await CloudMetricSnapshotModel.find({
    ownerId: new mongoose.Types.ObjectId(ownerId),
    resourceId: { $in: candidateIds },
  }).lean();

  for (const snap of snapshots) {
    map.set(snap.resourceId.toString(), snap);
  }
  return map;
}

export function toResourceDto(
  doc: ResourceRecord,
  snapshot?: ICloudMetricSnapshot,
  now: Date = new Date(),
): ResourceDto {
  const monitoring = toResourceMonitoringSummary(doc, snapshot, now);

  return {
    id: doc._id.toString(),
    name: doc.name,
    provider: doc.provider,
    type: doc.type,
    environment: doc.environment,
    region: doc.region,
    status: doc.status,
    monthlyCostUsd: formatCentsToUsd(doc.monthlyCostCents),
    ...(doc.costEstimateSet !== undefined && { costEstimateSet: doc.costEstimateSet }),
    source: doc.source ?? "MANUAL",
    ...(doc.cloudConnectionId !== undefined && {
      cloudConnectionId: doc.cloudConnectionId.toString(),
    }),
    ...(doc.externalResourceId !== undefined && {
      externalResourceId: doc.externalResourceId,
    }),
    ...(doc.externalResourceArn !== undefined && {
      externalResourceArn: doc.externalResourceArn,
    }),
    ...(doc.providerState !== undefined && { providerState: doc.providerState }),
    ...(doc.syncStatus !== undefined && { syncStatus: doc.syncStatus }),
    ...(doc.lastSyncedAt !== undefined && {
      lastSyncedAt: doc.lastSyncedAt.toISOString(),
    }),
    ...(monitoring !== undefined && { monitoring }),
    ...(doc.description !== undefined && { description: doc.description }),
    tags: doc.tags ?? [],
    metadata: doc.metadata ?? {},
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export async function createResource(
  ownerId: string,
  input: CreateResourceInput,
): Promise<ResourceDto> {
  if (!mongoose.isValidObjectId(ownerId)) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  const ownerObjectId = new mongoose.Types.ObjectId(ownerId);
  const monthlyCostCents = parseUsdToCents(input.monthlyCostUsd);

  try {
    const created = await ResourceModel.create({
      ownerId: ownerObjectId,
      source: "MANUAL",
      name: input.name,
      normalizedName: input.name.toLowerCase(),
      provider: input.provider,
      type: input.type,
      environment: input.environment,
      region: input.region,
      status: input.status,
      monthlyCostCents,
      ...(input.costEstimateSet !== undefined
        ? { costEstimateSet: input.costEstimateSet }
        : monthlyCostCents > 0
          ? { costEstimateSet: true }
          : {}),
      ...(input.description !== undefined && { description: input.description }),
      tags: input.tags,
      metadata: input.metadata,
    });

    return toResourceDto(created);
  } catch (error: unknown) {
    if (isMongoDuplicateKeyError(error)) {
      throw new AppError(
        "A resource with this name already exists in the selected environment",
        409,
        "DUPLICATE_RESOURCE",
      );
    }

    throw error;
  }
}

export async function listResources(
  ownerId: string,
  query: ResourceQueryInput,
): Promise<ResourceListResult> {
  const extraFilter: Record<string, unknown> = {};

  if (query.provider !== undefined) {
    extraFilter["provider"] = query.provider;
  }

  if (query.type !== undefined) {
    extraFilter["type"] = query.type;
  }

  if (query.environment !== undefined) {
    extraFilter["environment"] = query.environment;
  }

  if (query.status !== undefined) {
    extraFilter["status"] = query.status;
  }

  const andClauses: Record<string, unknown>[] = [];

  if (query.source === "MANUAL") {
    // Support legacy manual records created before the source field was introduced.
    andClauses.push({
      $or: [{ source: "MANUAL" }, { source: { $exists: false } }],
    });
  } else if (query.source !== undefined) {
    extraFilter["source"] = query.source;
  }

  if (query.search !== undefined) {
    const searchRegex = new RegExp(escapeRegex(query.search), "i");
    andClauses.push({
      $or: [
        { name: searchRegex },
        { region: searchRegex },
        { externalResourceId: searchRegex },
        { tags: searchRegex },
      ],
    });
  }

  if (andClauses.length === 1) {
    Object.assign(extraFilter, andClauses[0]);
  } else if (andClauses.length > 1) {
    extraFilter["$and"] = andClauses;
  }

  const filter = buildOwnedScopeFilter<Record<string, unknown>>(ownerId, extraFilter);
  const sortField = SORT_FIELD_MAP[query.sortBy];
  const sortDirection: 1 | -1 = query.sortOrder === "asc" ? 1 : -1;
  const sort: Record<string, 1 | -1> = {
    [sortField]: sortDirection,
    _id: sortDirection,
  };
  const skip = (query.page - 1) * query.limit;

  const [docs, total] = await Promise.all([
    ResourceModel.find(filter).sort(sort).skip(skip).limit(query.limit).lean(),
    ResourceModel.countDocuments(filter),
  ]);

  const now = new Date();
  const snapshotsByResourceId = await loadMonitoringSnapshotMap(ownerId, docs);
  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    resources: docs.map((doc) =>
      toResourceDto(doc, snapshotsByResourceId.get(doc._id.toString()), now),
    ),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasNextPage: query.page < totalPages,
      hasPreviousPage: query.page > 1 && totalPages > 0,
    },
  };
}

export async function getResourceById(
  ownerId: string,
  resourceId: string,
): Promise<ResourceDto> {
  const filter = buildOwnedResourceFilter(resourceId, ownerId);
  const doc = await ResourceModel.findOne(filter).lean();

  if (!doc) {
    throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
  }

  const snapshotMap = await loadMonitoringSnapshotMap(filter.ownerId, [doc]);
  return toResourceDto(doc, snapshotMap.get(doc._id.toString()));
}

async function assertResourceHasNoDependencies(
  ownerId: string,
  resourceId: string,
  message: string,
): Promise<void> {
  const resourceObjectId = new mongoose.Types.ObjectId(resourceId);
  const ownerObjectId = new mongoose.Types.ObjectId(ownerId);
  const hasDependencies = await DependencyModel.exists({
    ownerId: ownerObjectId,
    $or: [{ sourceResourceId: resourceObjectId }, { targetResourceId: resourceObjectId }],
  });

  if (hasDependencies) {
    throw new AppError(message, 409, "RESOURCE_HAS_DEPENDENCIES");
  }
}

export async function updateResource(
  ownerId: string,
  resourceId: string,
  input: UpdateResourceInput,
): Promise<ResourceDto> {
  const filter = buildOwnedResourceFilter(resourceId, ownerId);
  const updateFields: Record<string, unknown> = {};

  if (input.name !== undefined) {
    updateFields["name"] = input.name;
    updateFields["normalizedName"] = input.name.toLowerCase();
  }

  if (input.provider !== undefined) {
    updateFields["provider"] = input.provider;
  }

  if (input.type !== undefined) {
    updateFields["type"] = input.type;
  }

  if (input.region !== undefined) {
    updateFields["region"] = input.region;
  }

  if (input.status !== undefined) {
    updateFields["status"] = input.status;
  }

  if (input.monthlyCostUsd !== undefined) {
    updateFields["monthlyCostCents"] = parseUsdToCents(input.monthlyCostUsd);
  }

  if (input.costEstimateSet !== undefined) {
    updateFields["costEstimateSet"] = input.costEstimateSet;
  }

  if (input.description !== undefined) {
    updateFields["description"] = input.description;
  }

  if (input.tags !== undefined) {
    updateFields["tags"] = input.tags;
  }

  if (input.metadata !== undefined) {
    updateFields["metadata"] = input.metadata;
  }

  const applyUpdate = async (): Promise<ResourceDto> => {
    const existing = await ResourceModel.findOne(filter)
      .select("source provider type region environment monthlyCostCents costEstimateSet")
      .lean();
    if (!existing) {
      throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
    }

    if (existing.source === "CLOUD_IMPORT") {
      if (
        (input.provider !== undefined && input.provider !== existing.provider) ||
        (input.type !== undefined && input.type !== existing.type) ||
        (input.region !== undefined && input.region !== existing.region)
      ) {
        throw new AppError(
          "Provider, resource type, and region are cloud-managed for imported resources",
          400,
          "VALIDATION_ERROR",
        );
      }

      if (
        input.monthlyCostUsd !== undefined &&
        input.costEstimateSet === undefined &&
        typeof updateFields["monthlyCostCents"] === "number" &&
        (updateFields["monthlyCostCents"] !== existing.monthlyCostCents ||
          updateFields["monthlyCostCents"] > 0)
      ) {
        updateFields["costEstimateSet"] = true;
      }
    }

    if (input.environment !== undefined) {
      if (input.environment !== existing.environment) {
        await assertResourceHasNoDependencies(
          filter.ownerId,
          filter._id,
          "Cannot change resource environment while dependencies exist",
        );
      }

      updateFields["environment"] = input.environment;
    }

    let updated: ResourceRecord | null;
    try {
      updated = await ResourceModel.findOneAndUpdate(
        filter,
        { $set: updateFields },
        { returnDocument: "after", runValidators: true },
      ).lean();
    } catch (error: unknown) {
      if (isMongoDuplicateKeyError(error)) {
        throw new AppError(
          "A resource with this name already exists in the selected environment",
          409,
          "DUPLICATE_RESOURCE",
        );
      }

      throw error;
    }

    if (!updated) {
      throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
    }

    const snapshotMap = await loadMonitoringSnapshotMap(filter.ownerId, [updated]);
    return toResourceDto(updated, snapshotMap.get(updated._id.toString()));
  };

  if (input.environment !== undefined) {
    return withOwnerLock(filter.ownerId, applyUpdate);
  }

  return applyUpdate();
}

export async function deleteResource(ownerId: string, resourceId: string): Promise<void> {
  const filter = buildOwnedResourceFilter(resourceId, ownerId);

  await withOwnerLock(filter.ownerId, async () => {
    const existing = await ResourceModel.findOne(filter).select("_id").lean();
    if (!existing) {
      throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
    }

    await assertResourceHasNoDependencies(
      filter.ownerId,
      filter._id,
      "Cannot delete resource while dependencies exist. Remove its dependencies first.",
    );

    const activeSimulation = await IncidentModel.exists({
      ownerId: new mongoose.Types.ObjectId(filter.ownerId),
      "simulation.status": "ACTIVE",
      "simulation.targetResourceId": new mongoose.Types.ObjectId(filter._id),
    });

    if (activeSimulation) {
      throw new AppError(
        "Cannot delete resource while it is the target of an active failure simulation. Recover the simulation first.",
        409,
        "RESOURCE_IN_ACTIVE_SIMULATION",
      );
    }

    const deleted = await ResourceModel.findOneAndDelete(filter).lean();

    if (!deleted) {
      throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
    }

    await CloudMetricSnapshotModel.deleteMany({
      ownerId: deleted.ownerId,
      resourceId: deleted._id,
    });
  });
}

export async function getResourceStats(ownerId: string): Promise<ResourceStatsResult> {
  if (!mongoose.isValidObjectId(ownerId)) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  const ownerObjectId = new mongoose.Types.ObjectId(ownerId);

  const [facet] = await ResourceModel.aggregate<StatsFacetResult>([
    {
      $match: {
        ownerId: ownerObjectId,
      },
    },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              totalResources: { $sum: 1 },
              healthyResources: {
                $sum: { $cond: [{ $eq: ["$status", "HEALTHY"] }, 1, 0] },
              },
              warningResources: {
                $sum: { $cond: [{ $eq: ["$status", "WARNING"] }, 1, 0] },
              },
              criticalResources: {
                $sum: { $cond: [{ $eq: ["$status", "CRITICAL"] }, 1, 0] },
              },
              unknownResources: {
                $sum: { $cond: [{ $eq: ["$status", "UNKNOWN"] }, 1, 0] },
              },
              totalMonthlyCostCents: { $sum: "$monthlyCostCents" },
              costEstimatedResources: {
                $sum: { $cond: [{ $ne: ["$costEstimateSet", false] }, 1, 0] },
              },
            },
          },
        ],
        byProvider: [{ $group: { _id: "$provider", count: { $sum: 1 } } }],
        byEnvironment: [{ $group: { _id: "$environment", count: { $sum: 1 } } }],
        byType: [{ $group: { _id: "$type", count: { $sum: 1 } } }],
      },
    },
  ]);

  const summary = facet?.summary[0];
  const totalResources = summary?.totalResources ?? 0;
  const healthyResources = summary?.healthyResources ?? 0;
  const warningResources = summary?.warningResources ?? 0;
  const criticalResources = summary?.criticalResources ?? 0;
  const unknownResources = summary?.unknownResources ?? 0;
  const observedHealthResources = healthyResources + warningResources + criticalResources;
  const totalMonthlyCostCents = summary?.totalMonthlyCostCents ?? 0;
  const costEstimatedResources = summary?.costEstimatedResources ?? 0;
  const unsetCostResources = Math.max(0, totalResources - costEstimatedResources);

  const healthPercentage =
    totalResources === 0
      ? 0
      : Math.round((healthyResources / totalResources) * 10000) / 100;

  const healthCoveragePercentage =
    totalResources === 0
      ? 0
      : Math.round((observedHealthResources / totalResources) * 10000) / 100;

  const costCoveragePercentage =
    totalResources === 0
      ? 0
      : Math.round((costEstimatedResources / totalResources) * 10000) / 100;

  const [cachedAwsCostSummary, supportedCloudResources] = await Promise.all([
    getLatestCachedOwnerCostSummary(ownerId),
    ResourceModel.find({
      ownerId: ownerObjectId,
      source: "CLOUD_IMPORT",
      provider: "AWS",
      type: { $in: ["EC2", "RDS", "S3"] },
    })
      .select("_id")
      .lean(),
  ]);

  const supportedIds = new Set(supportedCloudResources.map((r) => r._id.toString()));
  let monitoredResources = 0;
  let healthVerifiedResources = 0;
  let capacityOnlyResources = 0;
  let insufficientSignalResources = 0;
  let staleSnapshotResources = 0;

  if (supportedIds.size > 0) {
    const snapshots = await CloudMetricSnapshotModel.find({
      ownerId: ownerObjectId,
      resourceId: { $in: supportedCloudResources.map((r) => r._id) },
    })
      .select("resourceId coverageStatus expiresAt")
      .lean();

    const nowMs = Date.now();
    for (const snap of snapshots) {
      if (!supportedIds.has(snap.resourceId.toString())) {
        continue;
      }
      monitoredResources += 1;
      const isStale = snap.expiresAt.getTime() <= nowMs;
      if (isStale) {
        staleSnapshotResources += 1;
      } else if (snap.coverageStatus === "MONITORING_AVAILABLE") {
        healthVerifiedResources += 1;
      } else if (snap.coverageStatus === "CAPACITY_METRICS_ONLY") {
        capacityOnlyResources += 1;
      } else {
        insufficientSignalResources += 1;
      }
    }
  }

  const monitoringCoverage: ResourceMonitoringCoverageStats = {
    supportedResources: supportedIds.size,
    monitoredResources,
    healthVerifiedResources,
    capacityOnlyResources,
    insufficientSignalResources,
    staleSnapshotResources,
    unmonitoredResources: Math.max(0, supportedIds.size - monitoredResources),
    coveragePercentage:
      supportedIds.size === 0
        ? 0
        : Math.round((monitoredResources / supportedIds.size) * 10000) / 100,
  };

  return {
    totalResources,
    healthyResources,
    warningResources,
    criticalResources,
    unknownResources,
    observedHealthResources,
    healthCoveragePercentage,
    healthPercentage,
    monitoringCoverage,
    monthlyCostUsd: formatCentsToUsd(totalMonthlyCostCents),
    annualCostUsd: formatCentsToUsd(totalMonthlyCostCents * 12),
    costEstimatedResources,
    unsetCostResources,
    costCoveragePercentage,
    cachedAwsCostSummary,
    byProvider: toDistributionMap(facet?.byProvider ?? []),
    byEnvironment: toDistributionMap(facet?.byEnvironment ?? []),
    byType: toDistributionMap(facet?.byType ?? []),
  };
}
