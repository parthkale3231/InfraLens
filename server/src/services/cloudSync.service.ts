import type {
  DiscoverCloudResourcesInput,
  ImportCloudResourcesInput,
  ResourceMetadataValue,
} from "@infralens/shared";
import crypto from "node:crypto";
import mongoose from "mongoose";
import { AppError } from "../errors/AppError.js";
import { getAwsRuntimeConfig } from "../integrations/aws/awsClientFactory.js";
import {
  assertApprovedRoleTarget,
  assertAwsIntegrationEnabled,
  assertRegionsAllowed,
} from "../integrations/aws/awsCredentials.js";
import { buildCloudDiscoveryKey } from "../integrations/aws/awsNormalizer.js";
import type {
  CloudServiceCheckResult,
  ExistingCloudResourceSnapshot,
  NormalizedCloudResource,
} from "../integrations/cloudProvider.js";
import {
  CloudConnectionModel,
  type ICloudSyncSummary,
} from "../models/cloudConnection.model.js";
import { DiscoveryPreviewModel } from "../models/discoveryPreview.model.js";
import { ResourceModel, type ResourceDto } from "../models/resource.model.js";
import { buildOwnedResourceFilter } from "../utils/authorization.js";
import { withOwnerLock } from "../utils/ownerLock.js";
import {
  clearConnectionPreviews,
  getActiveCloudProviderAdapter,
  loadVerifiedConnectionForOperation,
  toCloudConnectionDto,
} from "./cloudConnection.service.js";
import { toResourceDto } from "./resource.service.js";

const activeSyncConnectionIds = new Set<string>();

export interface DiscoveryPreviewItemDto extends NormalizedCloudResource {
  alreadyImported: boolean;
  existingResourceId?: string;
}

export interface DiscoverCloudResourcesResponse {
  previewToken: string;
  expiresAt: string;
  partialFailure: boolean;
  warningCode?: "AWS_DISCOVERY_PARTIAL";
  regionsChecked: string[];
  serviceChecks: CloudServiceCheckResult[];
  resources: DiscoveryPreviewItemDto[];
}

export interface CloudSyncResponse {
  connection: ReturnType<typeof toCloudConnectionDto>;
  partialFailure: boolean;
  warningCode?: "AWS_DISCOVERY_PARTIAL";
  summary: ICloudSyncSummary;
  serviceChecks: CloudServiceCheckResult[];
  staleResourceIds: string[];
}

const AWS_MANAGED_METADATA_KEYS = new Set<string>([
  "awsResourceId",
  "instanceType",
  "availabilityZone",
  "launchTime",
  "engine",
  "instanceClass",
  "multiAz",
  "bucketRegion",
  "createdAtAws",
]);

function mergePreservedOperationalMetadata(
  existingMetadata: Record<string, ResourceMetadataValue> | undefined,
  cloudMetadata: Record<string, ResourceMetadataValue>,
): Record<string, ResourceMetadataValue> {
  const merged: Record<string, ResourceMetadataValue> = {};
  for (const [key, value] of Object.entries(existingMetadata ?? {})) {
    if (!AWS_MANAGED_METADATA_KEYS.has(key)) {
      merged[key] = value;
    }
  }
  for (const [key, value] of Object.entries(cloudMetadata)) {
    merged[key] = value;
  }
  return merged;
}

function stableMetadataEquals(
  a: Record<string, ResourceMetadataValue> | undefined,
  b: Record<string, ResourceMetadataValue> | undefined,
): boolean {
  const recA = a ?? {};
  const recB = b ?? {};
  const keysA = Object.keys(recA).sort();
  const keysB = Object.keys(recB).sort();
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every((key, idx) => key === keysB[idx] && recA[key] === recB[key]);
}

function acquireSyncLock(connectionId: string): void {
  if (activeSyncConnectionIds.has(connectionId)) {
    throw new AppError(
      "A cloud synchronization or import operation is already running for this connection",
      409,
      "CLOUD_SYNC_IN_PROGRESS",
    );
  }
  activeSyncConnectionIds.add(connectionId);
}

function releaseSyncLock(connectionId: string): void {
  activeSyncConnectionIds.delete(connectionId);
}

export async function discoverConnectionResources(
  ownerId: string,
  connectionId: string,
  input: DiscoverCloudResourcesInput,
): Promise<DiscoverCloudResourcesResponse> {
  const runtimeConfig = getAwsRuntimeConfig();
  assertAwsIntegrationEnabled(runtimeConfig);

  const connection = await loadVerifiedConnectionForOperation(ownerId, connectionId, {
    requireConnected: true,
  });
  const targetRegions =
    input.regions && input.regions.length > 0 ? input.regions : [...connection.regions];
  for (const region of targetRegions) {
    if (!connection.regions.includes(region)) {
      throw new AppError(
        `AWS region "${region}" is not configured on this cloud connection`,
        400,
        "VALIDATION_ERROR",
      );
    }
  }
  assertRegionsAllowed(targetRegions, runtimeConfig);

  const adapter = getActiveCloudProviderAdapter();

  let discovery;
  try {
    discovery = await adapter.discoverResources(
      {
        connectionId: connection._id.toString(),
        ownerId: connection.ownerId.toString(),
        provider: connection.provider,
        ...(connection.accountId ? { accountId: connection.accountId } : {}),
        roleArn: connection.roleArn!,
        externalId: connection.externalId,
        regions: [...connection.regions],
      },
      targetRegions,
    );
  } catch (err: unknown) {
    const appError =
      err instanceof AppError
        ? err
        : new AppError("AWS resource discovery failed", 502, "AWS_CONNECTION_FAILED");
    connection.status = "ERROR";
    connection.lastErrorCode = appError.code;
    connection.lastErrorMessage = appError.message.slice(0, 300);
    await connection.save();
    throw appError;
  }

  // If every single checked service failed across all requested regions, report explicitly
  // instead of returning an empty inventory silently.
  const anySucceeded = discovery.serviceChecks.some(
    (check) => check.status === "SUCCEEDED" || check.status === "PARTIAL",
  );
  if (discovery.serviceChecks.length > 0 && !anySucceeded) {
    const allDenied = discovery.serviceChecks.every(
      (check) => check.status === "ACCESS_DENIED",
    );
    const err = new AppError(
      allDenied
        ? "AWS denied read-only access for all requested services (EC2, RDS, S3)."
        : "Discovery failed across all requested AWS services and regions.",
      allDenied ? 403 : 502,
      allDenied ? "AWS_ACCESS_DENIED" : "AWS_DISCOVERY_PARTIAL",
    );
    connection.status = "ERROR";
    connection.lastErrorCode = err.code;
    connection.lastErrorMessage = err.message;
    await connection.save();
    throw err;
  }

  connection.accountId = discovery.verifiedAccountId;
  connection.status = "CONNECTED";
  connection.lastVerifiedAt = new Date(discovery.discoveredAt);
  connection.lastErrorCode = discovery.partialFailure
    ? "AWS_DISCOVERY_PARTIAL"
    : undefined;
  connection.lastErrorMessage = discovery.partialFailure
    ? "Some AWS services or regions returned partial or denied results."
    : undefined;
  await connection.save();

  const existingImported = await ResourceModel.find({
    ownerId: connection.ownerId,
    source: "CLOUD_IMPORT",
    provider: "AWS",
    cloudAccountId: discovery.verifiedAccountId,
  })
    .select("_id type cloudAccountId cloudScope externalResourceId")
    .lean();

  const existingIdByKey = new Map<string, string>();
  for (const existing of existingImported) {
    if (existing.type !== "EC2" && existing.type !== "RDS" && existing.type !== "S3") {
      continue;
    }
    if (
      !existing.cloudAccountId ||
      !existing.cloudScope ||
      !existing.externalResourceId
    ) {
      continue;
    }
    const key = buildCloudDiscoveryKey({
      accountId: existing.cloudAccountId,
      cloudScope: existing.cloudScope,
      type: existing.type,
      externalResourceId: existing.externalResourceId,
    });
    existingIdByKey.set(key, existing._id.toString());
  }

  const previewToken = `prev-${crypto.randomBytes(20).toString("hex")}`;
  const expiresAt = new Date(Date.now() + runtimeConfig.previewTtlMinutes * 60 * 1000);

  await DiscoveryPreviewModel.create({
    ownerId: connection.ownerId,
    cloudConnectionId: connection._id,
    previewToken,
    verifiedAccountId: discovery.verifiedAccountId,
    complete: discovery.complete,
    partialFailure: discovery.partialFailure,
    regionsChecked: discovery.regionsChecked,
    resources: discovery.resources,
    serviceChecks: discovery.serviceChecks,
    expiresAt,
  });

  const annotatedResources: DiscoveryPreviewItemDto[] = discovery.resources.map(
    (item) => {
      const existingResourceId = existingIdByKey.get(item.discoveryKey);
      return {
        ...item,
        alreadyImported: Boolean(existingResourceId),
        ...(existingResourceId ? { existingResourceId } : {}),
      };
    },
  );

  return {
    previewToken,
    expiresAt: expiresAt.toISOString(),
    partialFailure: discovery.partialFailure,
    ...(discovery.partialFailure
      ? { warningCode: "AWS_DISCOVERY_PARTIAL" as const }
      : {}),
    regionsChecked: discovery.regionsChecked,
    serviceChecks: discovery.serviceChecks,
    resources: annotatedResources,
  };
}

export async function importDiscoveredResources(
  ownerId: string,
  connectionId: string,
  input: ImportCloudResourcesInput,
): Promise<{
  importedCount: number;
  alreadyImportedCount: number;
  resources: ResourceDto[];
}> {
  const runtimeConfig = getAwsRuntimeConfig();
  assertAwsIntegrationEnabled(runtimeConfig);

  const connection = await loadVerifiedConnectionForOperation(ownerId, connectionId, {
    requireConnected: true,
  });
  const ownerObjectId = connection.ownerId;
  const connIdStr = connection._id.toString();

  const preview = await DiscoveryPreviewModel.findOne({
    ownerId: ownerObjectId,
    cloudConnectionId: connection._id,
    previewToken: input.previewToken,
  }).lean();

  if (!preview || preview.expiresAt.getTime() <= Date.now()) {
    throw new AppError(
      "Discovery preview has expired or is invalid. Run Discover Resources again.",
      410,
      "DISCOVERY_PREVIEW_EXPIRED",
    );
  }

  // Verify the preview still matches current connection identity & server allowlist/region policies.
  if (
    connection.accountId &&
    preview.verifiedAccountId !== connection.accountId
  ) {
    throw new AppError(
      "Discovery preview no longer matches the configured AWS account. Run Discover Resources again.",
      409,
      "DISCOVERY_PREVIEW_STALE",
    );
  }

  assertApprovedRoleTarget(
    connection.roleArn!,
    preview.verifiedAccountId,
    runtimeConfig,
  );
  assertRegionsAllowed(preview.regionsChecked, runtimeConfig);

  const previewByKey = new Map<string, NormalizedCloudResource>();
  for (const item of preview.resources) {
    previewByKey.set(item.discoveryKey, item);
  }

  const selectedItems: NormalizedCloudResource[] = [];
  for (const key of input.selectedResourceKeys) {
    const found = previewByKey.get(key);
    if (!found) {
      throw new AppError(
        `Resource "${key}" was not discovered in the verified preview for this connection.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    if (found.cloudAccountId !== preview.verifiedAccountId) {
      throw new AppError(
        `Discovered resource "${key}" metadata does not match the verified connection account.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    if (!connection.regions.includes(found.region)) {
      throw new AppError(
        `Resource region "${found.region}" is no longer enabled on this connection. Run Discover Resources again.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    assertRegionsAllowed([found.region], runtimeConfig);
    selectedItems.push(found);
  }

  acquireSyncLock(connIdStr);
  try {
    return await withOwnerLock(ownerObjectId.toString(), async () => {
      const freshConn = await CloudConnectionModel.findById(connection._id)
        .select("status lastVerifiedAt regions accountId")
        .lean();
      if (
        !freshConn ||
        freshConn.status !== "CONNECTED" ||
        !freshConn.lastVerifiedAt
      ) {
        throw new AppError(
          "Cloud connection status changed during import. Verify connection and retry.",
          409,
          "CLOUD_CONNECTION_NOT_VERIFIED",
        );
      }

      const now = new Date();
      let importedCount = 0;
      let alreadyImportedCount = 0;
      const persistedDtos: ResourceDto[] = [];

      for (const candidate of selectedItems) {
        const existing = await ResourceModel.findOne({
          ownerId: ownerObjectId,
          source: "CLOUD_IMPORT",
          provider: candidate.provider,
          cloudAccountId: candidate.cloudAccountId,
          cloudScope: candidate.cloudScope,
          type: candidate.type,
          externalResourceId: candidate.externalResourceId,
        });

        if (existing) {
          alreadyImportedCount += 1;
          existing.cloudConnectionId = connection._id;
          existing.providerState = candidate.providerState;
          if (candidate.externalResourceArn) {
            existing.externalResourceArn = candidate.externalResourceArn;
          }
          existing.metadata = mergePreservedOperationalMetadata(
            existing.metadata,
            candidate.metadata,
          );
          existing.syncStatus = "SYNCED";
          existing.lastSyncedAt = now;
          await existing.save();
          persistedDtos.push(toResourceDto(existing));
          continue;
        }

        const created = await ResourceModel.create({
          ownerId: ownerObjectId,
          source: "CLOUD_IMPORT",
          cloudConnectionId: connection._id,
          cloudAccountId: candidate.cloudAccountId,
          cloudScope: candidate.cloudScope,
          externalResourceId: candidate.externalResourceId,
          ...(candidate.externalResourceArn
            ? { externalResourceArn: candidate.externalResourceArn }
            : {}),
          providerState: candidate.providerState,
          syncStatus: "SYNCED",
          lastSyncedAt: now,
          name: candidate.name,
          normalizedName: candidate.name.toLowerCase(),
          provider: candidate.provider,
          type: candidate.type,
          environment: input.environment,
          region: candidate.region,
          status: "UNKNOWN",
          monthlyCostCents: 0,
          costEstimateSet: false,
          tags: candidate.tags,
          metadata: candidate.metadata,
        });

        importedCount += 1;
        persistedDtos.push(toResourceDto(created));
      }

      return {
        importedCount,
        alreadyImportedCount,
        resources: persistedDtos,
      };
    });
  } finally {
    releaseSyncLock(connIdStr);
  }
}

export async function synchronizeCloudConnection(
  ownerId: string,
  connectionId: string,
): Promise<CloudSyncResponse> {
  const runtimeConfig = getAwsRuntimeConfig();
  assertAwsIntegrationEnabled(runtimeConfig);

  const connection = await loadVerifiedConnectionForOperation(ownerId, connectionId);
  const connIdStr = connection._id.toString();
  const ownerIdStr = connection.ownerId.toString();

  acquireSyncLock(connIdStr);
  try {
    const existingDocs = await ResourceModel.find({
      ownerId: connection.ownerId,
      source: "CLOUD_IMPORT",
      cloudConnectionId: connection._id,
    }).lean();

    const snapshots: ExistingCloudResourceSnapshot[] = existingDocs
      .filter(
        (
          doc,
        ): doc is typeof doc & {
          cloudAccountId: string;
          cloudScope: string;
          externalResourceId: string;
        } => Boolean(doc.cloudAccountId && doc.cloudScope && doc.externalResourceId),
      )
      .map((doc) => ({
        id: doc._id.toString(),
        type: doc.type,
        region: doc.region,
        cloudAccountId: doc.cloudAccountId,
        cloudScope: doc.cloudScope,
        externalResourceId: doc.externalResourceId,
      }));

    const adapter = getActiveCloudProviderAdapter();
    let diff;
    try {
      diff = await adapter.synchronizeResources(
        {
          connectionId: connIdStr,
          ownerId: ownerIdStr,
          provider: connection.provider,
          ...(connection.accountId ? { accountId: connection.accountId } : {}),
          roleArn: connection.roleArn!,
          externalId: connection.externalId,
          regions: [...connection.regions],
        },
        snapshots,
      );
    } catch (err: unknown) {
      const appError =
        err instanceof AppError
          ? err
          : new AppError("AWS synchronization failed", 502, "AWS_CONNECTION_FAILED");

      connection.status = "ERROR";
      connection.lastSyncAt = new Date();
      connection.lastErrorCode = appError.code;
      connection.lastErrorMessage = appError.message.slice(0, 300);
      await connection.save();
      throw appError;
    }

    const failedChecks = diff.discovery.serviceChecks.filter(
      (check) => check.status !== "SUCCEEDED",
    ).length;
    const anySucceeded = diff.discovery.serviceChecks.some(
      (check) => check.status === "SUCCEEDED" || check.status === "PARTIAL",
    );

    if (diff.discovery.serviceChecks.length > 0 && !anySucceeded) {
      const allDenied = diff.discovery.serviceChecks.every(
        (check) => check.status === "ACCESS_DENIED",
      );
      const err = new AppError(
        allDenied
          ? "AWS denied read-only access for all configured services during synchronization."
          : "AWS synchronization failed across all configured services.",
        allDenied ? 403 : 502,
        allDenied ? "AWS_ACCESS_DENIED" : "AWS_DISCOVERY_PARTIAL",
      );
      connection.status = "ERROR";
      connection.lastSyncAt = new Date();
      connection.lastErrorCode = err.code;
      connection.lastErrorMessage = err.message;
      await connection.save();
      throw err;
    }

    return await withOwnerLock(ownerIdStr, async () => {
      const syncTime = new Date(diff.discovery.discoveredAt);
      const existingById = new Map(existingDocs.map((doc) => [doc._id.toString(), doc]));

      let updatedCount = 0;
      let unchangedCount = 0;

      for (const [resId, normalized] of diff.matchedResourceIds.entries()) {
        const current = existingById.get(resId);
        if (!current) {
          continue;
        }

        const mergedMetadata = mergePreservedOperationalMetadata(
          current.metadata,
          normalized.metadata,
        );
        const providerChanged =
          current.providerState !== normalized.providerState ||
          current.externalResourceArn !== normalized.externalResourceArn ||
          current.syncStatus !== "SYNCED" ||
          !stableMetadataEquals(current.metadata, mergedMetadata);

        // Preserve description, monthlyCostCents, costEstimateSet, recorded status, environment, tags,
        // user-entered metadata keys, dependencies, incidents, and simulation history.
        await ResourceModel.updateOne(
          { _id: current._id, ownerId: connection.ownerId },
          {
            $set: {
              providerState: normalized.providerState,
              ...(normalized.externalResourceArn
                ? { externalResourceArn: normalized.externalResourceArn }
                : {}),
              metadata: mergedMetadata,
              syncStatus: "SYNCED",
              lastSyncedAt: syncTime,
            },
          },
        );

        if (providerChanged) {
          updatedCount += 1;
        } else {
          unchangedCount += 1;
        }
      }

      if (diff.discovery.complete && diff.missingResourceIds.length > 0) {
        const staleObjectIds = diff.missingResourceIds.map(
          (id) => new mongoose.Types.ObjectId(id),
        );
        await ResourceModel.updateMany(
          {
            _id: { $in: staleObjectIds },
            ownerId: connection.ownerId,
            source: "CLOUD_IMPORT",
          },
          {
            $set: {
              syncStatus: "STALE",
              lastSyncedAt: syncTime,
            },
          },
        );
      }

      const summary: ICloudSyncSummary = {
        discovered: diff.discovery.resources.length,
        imported: 0,
        updated: updatedCount,
        unchanged: unchangedCount,
        stale: diff.discovery.complete ? diff.missingResourceIds.length : 0,
        failed: failedChecks,
        skipped: diff.newlyDiscovered.length,
      };

      connection.accountId = diff.discovery.verifiedAccountId;
      connection.status = "CONNECTED";
      connection.lastVerifiedAt = syncTime;
      connection.lastSyncAt = syncTime;
      if (diff.discovery.complete) {
        connection.lastSuccessfulSyncAt = syncTime;
        connection.lastErrorCode = undefined;
        connection.lastErrorMessage = undefined;
      } else {
        connection.lastErrorCode = "AWS_DISCOVERY_PARTIAL";
        connection.lastErrorMessage =
          "Partial discovery during synchronization; missing checks were skipped without marking resources stale.";
      }
      connection.lastSyncSummary = summary;
      await connection.save();

      const totalImportedCount = await ResourceModel.countDocuments({
        ownerId: connection.ownerId,
        source: "CLOUD_IMPORT",
        cloudConnectionId: connection._id,
      });

      return {
        connection: toCloudConnectionDto(connection, totalImportedCount),
        partialFailure: diff.discovery.partialFailure,
        ...(diff.discovery.partialFailure
          ? { warningCode: "AWS_DISCOVERY_PARTIAL" as const }
          : {}),
        summary,
        serviceChecks: diff.discovery.serviceChecks,
        staleResourceIds: diff.discovery.complete ? diff.missingResourceIds : [],
      };
    });
  } finally {
    releaseSyncLock(connIdStr);
  }
}

export async function disconnectCloudConnection(
  ownerId: string,
  connectionId: string,
): Promise<{
  connection: ReturnType<typeof toCloudConnectionDto>;
  disconnectedResourceCount: number;
}> {
  const filter = buildOwnedResourceFilter(connectionId, ownerId);
  const existing = await CloudConnectionModel.findOne(filter);
  if (!existing) {
    throw new AppError("Cloud connection not found", 404, "CLOUD_CONNECTION_NOT_FOUND");
  }

  const connIdStr = existing._id.toString();
  if (activeSyncConnectionIds.has(connIdStr)) {
    throw new AppError(
      "Cannot disconnect while synchronization or import is in progress",
      409,
      "CLOUD_SYNC_IN_PROGRESS",
    );
  }

  return withOwnerLock(existing.ownerId.toString(), async () => {
    const updated = await CloudConnectionModel.findOneAndUpdate(
      { _id: existing._id, ownerId: existing.ownerId },
      {
        $set: { status: "DISCONNECTED" },
        $unset: {
          roleArn: 1,
          lastVerifiedAt: 1,
          lastErrorCode: 1,
          lastErrorMessage: 1,
        },
      },
      { returnDocument: "after" },
    ).lean();

    if (!updated) {
      throw new AppError("Cloud connection not found", 404, "CLOUD_CONNECTION_NOT_FOUND");
    }

    const resUpdate = await ResourceModel.updateMany(
      {
        ownerId: existing.ownerId,
        source: "CLOUD_IMPORT",
        cloudConnectionId: existing._id,
      },
      {
        $set: {
          syncStatus: "DISCONNECTED",
        },
      },
    );

    await clearConnectionPreviews(existing.ownerId.toString(), connIdStr);

    return {
      connection: toCloudConnectionDto(updated, resUpdate.matchedCount),
      disconnectedResourceCount: resUpdate.matchedCount,
    };
  });
}
