import {
  extractAccountIdFromRoleArn,
  type CreateCloudConnectionInput,
  type UpdateCloudConnectionInput,
  type VerifyCloudConnectionInput,
} from "@infralens/shared";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { AppError } from "../errors/AppError.js";
import { getAwsRuntimeConfig } from "../integrations/aws/awsClientFactory.js";
import {
  assertApprovedRoleTarget,
  assertAwsIntegrationEnabled,
  assertRegionsAllowed,
} from "../integrations/aws/awsCredentials.js";
import { AwsCloudProviderAdapter } from "../integrations/aws/awsDiscovery.js";
import type { CloudProviderAdapter } from "../integrations/cloudProvider.js";
import {
  CloudConnectionModel,
  extractSafeRoleName,
  generateCloudExternalId,
  maskAwsAccountId,
  type CloudConnectionDto,
  type ICloudConnection,
} from "../models/cloudConnection.model.js";
import { DiscoveryPreviewModel } from "../models/discoveryPreview.model.js";
import { ResourceModel } from "../models/resource.model.js";
import {
  buildOwnedResourceFilter,
  buildOwnedScopeFilter,
} from "../utils/authorization.js";

type CloudConnectionRecord = ICloudConnection & { _id: mongoose.Types.ObjectId };

let activeAwsAdapter: CloudProviderAdapter = new AwsCloudProviderAdapter();

/**
 * Test-only hook for injecting a mocked CloudProviderAdapter during isolated automated tests.
 * Refuses to execute outside NODE_ENV=test.
 */
export function setCloudProviderAdapterForTesting(adapter: CloudProviderAdapter): void {
  if (env.NODE_ENV !== "test") {
    throw new Error("Mock cloud provider adapter can only be configured in test mode");
  }
  activeAwsAdapter = adapter;
}

export function resetCloudProviderAdapterForTesting(): void {
  activeAwsAdapter = new AwsCloudProviderAdapter();
}

export function getActiveCloudProviderAdapter(): CloudProviderAdapter {
  return activeAwsAdapter;
}

export interface AwsSetupTemplate {
  sourcePrincipalArn: string;
  readOnlyActions: readonly string[];
  trustPolicyJson: string;
  permissionsPolicyJson: string;
}

export interface CloudIntegrationPublicConfig {
  enabled: boolean;
  provider: "AWS";
  mode: "assume_role" | "default_chain";
  defaultRegion: string;
  allowedRegions: readonly string[];
  allowlistConfigured: boolean;
  previewTtlMinutes: number;
  costExplorerEnabled: boolean;
  cloudWatchEnabled: boolean;
  costExplorerRegion: string;
  costCacheTtlMinutes: number;
  metricsCacheTtlMinutes: number;
  costMaxRequestsPerDay: number;
  metricsMaxRequestsPerDay: number;
  monitoringThresholds: {
    cpuWarningPercent: number;
    cpuCriticalPercent: number;
  };
}

export function getPublicCloudIntegrationConfig(): CloudIntegrationPublicConfig {
  const cfg = getAwsRuntimeConfig();
  return {
    enabled: cfg.enabled,
    provider: "AWS",
    mode: cfg.mode,
    defaultRegion: cfg.defaultRegion,
    allowedRegions: cfg.allowedRegions,
    allowlistConfigured:
      cfg.allowedRoleArns.length > 0 || cfg.allowedAccountIds.length > 0,
    previewTtlMinutes: cfg.previewTtlMinutes,
    costExplorerEnabled: cfg.costExplorerEnabled,
    cloudWatchEnabled: cfg.cloudWatchEnabled,
    costExplorerRegion: cfg.costExplorerRegion,
    costCacheTtlMinutes: cfg.costCacheTtlMinutes,
    metricsCacheTtlMinutes: cfg.metricsCacheTtlMinutes,
    costMaxRequestsPerDay: cfg.costMaxRequestsPerDay,
    metricsMaxRequestsPerDay: cfg.metricsMaxRequestsPerDay,
    monitoringThresholds: {
      cpuWarningPercent: cfg.cpuWarningThresholdPercent,
      cpuCriticalPercent: cfg.cpuCriticalThresholdPercent,
    },
  };
}

export function buildAwsSetupTemplate(externalId: string): AwsSetupTemplate {
  const cfg = getAwsRuntimeConfig();
  const sourcePrincipalArn =
    cfg.sourcePrincipalArn ??
    "arn:aws:iam::<BACKEND_ACCOUNT_ID>:role/<INFRALENS_SOURCE_ROLE>";

  const readOnlyActions: string[] = [
    "ec2:DescribeInstances",
    "rds:DescribeDBInstances",
    "s3:ListAllMyBuckets",
  ];
  if (cfg.costExplorerEnabled) {
    readOnlyActions.push("ce:GetCostAndUsage");
  }
  if (cfg.cloudWatchEnabled) {
    readOnlyActions.push("cloudwatch:GetMetricData");
  }

  const trustPolicyJson = JSON.stringify(
    {
      Version: "2012-10-17",
      Statement: [
        {
          Sid: "AllowInfraLensReadOnlyAssumeRole",
          Effect: "Allow",
          Principal: { AWS: sourcePrincipalArn },
          Action: "sts:AssumeRole",
          Condition: {
            StringEquals: {
              "sts:ExternalId": externalId,
            },
          },
        },
      ],
    },
    null,
    2,
  );

  const permissionsPolicyJson = JSON.stringify(
    {
      Version: "2012-10-17",
      Statement: [
        {
          Sid: "InfraLensReadOnlyDiscovery",
          Effect: "Allow",
          Action: readOnlyActions,
          Resource: "*",
        },
      ],
    },
    null,
    2,
  );

  return {
    sourcePrincipalArn,
    readOnlyActions,
    trustPolicyJson,
    permissionsPolicyJson,
  };
}

function isMongoDuplicateKeyError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const record = err as Record<string, unknown>;
  if (record["code"] === 11000) {
    return true;
  }
  const cause = record["cause"];
  return (
    typeof cause === "object" &&
    cause !== null &&
    (cause as Record<string, unknown>)["code"] === 11000
  );
}

export function toCloudConnectionDto(
  doc: CloudConnectionRecord,
  importedResourceCount?: number,
): CloudConnectionDto {
  const maskedAccountId = maskAwsAccountId(doc.accountId);
  const roleName = extractSafeRoleName(doc.roleArn);

  return {
    id: doc._id.toString(),
    provider: doc.provider,
    displayName: doc.displayName,
    ...(maskedAccountId ? { maskedAccountId } : {}),
    roleConfigured: Boolean(doc.roleArn),
    ...(roleName ? { roleName } : {}),
    externalId: doc.externalId,
    regions: [...doc.regions],
    status: doc.status,
    ...(importedResourceCount !== undefined ? { importedResourceCount } : {}),
    ...(doc.lastVerifiedAt ? { lastVerifiedAt: doc.lastVerifiedAt.toISOString() } : {}),
    ...(doc.lastSyncAt ? { lastSyncAt: doc.lastSyncAt.toISOString() } : {}),
    ...(doc.lastSuccessfulSyncAt
      ? { lastSuccessfulSyncAt: doc.lastSuccessfulSyncAt.toISOString() }
      : {}),
    ...(doc.lastSyncSummary ? { lastSyncSummary: doc.lastSyncSummary } : {}),
    ...(doc.lastErrorCode ? { lastErrorCode: doc.lastErrorCode } : {}),
    ...(doc.lastErrorMessage ? { lastErrorMessage: doc.lastErrorMessage } : {}),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export async function listCloudConnections(ownerId: string): Promise<{
  config: CloudIntegrationPublicConfig;
  connections: CloudConnectionDto[];
}> {
  const filter = buildOwnedScopeFilter(ownerId);
  const docs = await CloudConnectionModel.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .lean();

  const counts = await ResourceModel.aggregate<{
    _id: mongoose.Types.ObjectId;
    count: number;
  }>([
    {
      $match: {
        ownerId: new mongoose.Types.ObjectId(filter.ownerId),
        source: "CLOUD_IMPORT",
        cloudConnectionId: { $exists: true },
      },
    },
    { $group: { _id: "$cloudConnectionId", count: { $sum: 1 } } },
  ]);

  const countMap = new Map<string, number>();
  for (const bucket of counts) {
    countMap.set(bucket._id.toString(), bucket.count);
  }

  return {
    config: getPublicCloudIntegrationConfig(),
    connections: docs.map((doc) =>
      toCloudConnectionDto(doc, countMap.get(doc._id.toString()) ?? 0),
    ),
  };
}

export async function getCloudConnectionById(
  ownerId: string,
  connectionId: string,
): Promise<{
  connection: CloudConnectionDto;
  setupTemplate: AwsSetupTemplate;
  config: CloudIntegrationPublicConfig;
}> {
  const filter = buildOwnedResourceFilter(connectionId, ownerId);
  const doc = await CloudConnectionModel.findOne(filter).lean();
  if (!doc) {
    throw new AppError("Cloud connection not found", 404, "CLOUD_CONNECTION_NOT_FOUND");
  }

  const importedResourceCount = await ResourceModel.countDocuments({
    ownerId: new mongoose.Types.ObjectId(filter.ownerId),
    source: "CLOUD_IMPORT",
    cloudConnectionId: doc._id,
  });

  return {
    connection: toCloudConnectionDto(doc, importedResourceCount),
    setupTemplate: buildAwsSetupTemplate(doc.externalId),
    config: getPublicCloudIntegrationConfig(),
  };
}

export async function createCloudConnection(
  ownerId: string,
  input: CreateCloudConnectionInput,
): Promise<{
  connection: CloudConnectionDto;
  setupTemplate: AwsSetupTemplate;
}> {
  if (!mongoose.isValidObjectId(ownerId)) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  const runtimeConfig = getAwsRuntimeConfig();
  assertAwsIntegrationEnabled(runtimeConfig);
  assertRegionsAllowed(input.regions, runtimeConfig);

  let derivedAccountId = input.accountId;
  if (input.roleArn) {
    derivedAccountId = assertApprovedRoleTarget(
      input.roleArn,
      input.accountId,
      runtimeConfig,
    );
  } else if (
    derivedAccountId &&
    runtimeConfig.allowedAccountIds.length > 0 &&
    !runtimeConfig.allowedAccountIds.includes(derivedAccountId)
  ) {
    throw new AppError(
      "The target AWS account ID is not on the server allowlist",
      403,
      "AWS_ROLE_NOT_ALLOWED",
    );
  }

  const ownerObjectId = new mongoose.Types.ObjectId(ownerId);
  const externalId = generateCloudExternalId();

  try {
    const created = await CloudConnectionModel.create({
      ownerId: ownerObjectId,
      provider: input.provider,
      displayName: input.displayName,
      ...(derivedAccountId ? { accountId: derivedAccountId } : {}),
      ...(input.roleArn ? { roleArn: input.roleArn } : {}),
      externalId,
      regions: input.regions,
      status: "PENDING",
    });

    return {
      connection: toCloudConnectionDto(created, 0),
      setupTemplate: buildAwsSetupTemplate(created.externalId),
    };
  } catch (err: unknown) {
    if (isMongoDuplicateKeyError(err)) {
      throw new AppError(
        "An AWS connection already exists for this AWS account in your workspace",
        409,
        "DUPLICATE_CLOUD_CONNECTION",
      );
    }
    throw err;
  }
}

export async function updateCloudConnection(
  ownerId: string,
  connectionId: string,
  input: UpdateCloudConnectionInput,
): Promise<{
  connection: CloudConnectionDto;
  setupTemplate: AwsSetupTemplate;
}> {
  const filter = buildOwnedResourceFilter(connectionId, ownerId);
  const runtimeConfig = getAwsRuntimeConfig();
  assertAwsIntegrationEnabled(runtimeConfig);

  if (input.regions) {
    assertRegionsAllowed(input.regions, runtimeConfig);
  }

  const existing = await CloudConnectionModel.findOne(filter);
  if (!existing) {
    throw new AppError("Cloud connection not found", 404, "CLOUD_CONNECTION_NOT_FOUND");
  }

  const regionsChanged =
    input.regions !== undefined &&
    (input.regions.length !== existing.regions.length ||
      input.regions.some((r, idx) => r !== existing.regions[idx]));
  const roleChanged = input.roleArn !== undefined && input.roleArn !== existing.roleArn;
  const accountChanged =
    input.accountId !== undefined && input.accountId !== existing.accountId;

  if (input.displayName !== undefined) {
    existing.displayName = input.displayName;
  }

  if (input.regions !== undefined) {
    existing.regions = input.regions;
  }

  if (input.roleArn !== undefined) {
    const roleAccountId = assertApprovedRoleTarget(
      input.roleArn,
      input.accountId ?? existing.accountId,
      runtimeConfig,
    );
    existing.roleArn = input.roleArn;
    existing.accountId = roleAccountId;
  } else if (input.accountId !== undefined) {
    if (
      runtimeConfig.allowedAccountIds.length > 0 &&
      !runtimeConfig.allowedAccountIds.includes(input.accountId)
    ) {
      throw new AppError(
        "The target AWS account ID is not on the server allowlist",
        403,
        "AWS_ROLE_NOT_ALLOWED",
      );
    }
    if (existing.roleArn) {
      const arnAccount = extractAccountIdFromRoleArn(existing.roleArn);
      if (arnAccount && arnAccount !== input.accountId) {
        throw new AppError(
          "accountId does not match the configured IAM Role ARN",
          400,
          "AWS_ACCOUNT_MISMATCH",
        );
      }
    }
    existing.accountId = input.accountId;
  }

  if (roleChanged || accountChanged) {
    // Re-verification is required whenever the target IAM role or AWS account changes.
    existing.status = "PENDING";
    existing.lastVerifiedAt = undefined;
    existing.lastErrorCode = undefined;
    existing.lastErrorMessage = undefined;
  }

  try {
    await existing.save();
  } catch (err: unknown) {
    if (isMongoDuplicateKeyError(err)) {
      throw new AppError(
        "An AWS connection already exists for this AWS account in your workspace",
        409,
        "DUPLICATE_CLOUD_CONNECTION",
      );
    }
    throw err;
  }

  if (regionsChanged || roleChanged || accountChanged) {
    await clearConnectionPreviews(filter.ownerId, existing._id.toString());
  }

  const importedResourceCount = await ResourceModel.countDocuments({
    ownerId: new mongoose.Types.ObjectId(filter.ownerId),
    source: "CLOUD_IMPORT",
    cloudConnectionId: existing._id,
  });

  return {
    connection: toCloudConnectionDto(existing, importedResourceCount),
    setupTemplate: buildAwsSetupTemplate(existing.externalId),
  };
}

export async function verifyCloudConnection(
  ownerId: string,
  connectionId: string,
  input: VerifyCloudConnectionInput,
) {
  const filter = buildOwnedResourceFilter(connectionId, ownerId);
  const runtimeConfig = getAwsRuntimeConfig();
  assertAwsIntegrationEnabled(runtimeConfig);

  const connection = await CloudConnectionModel.findOne(filter);
  if (!connection) {
    throw new AppError("Cloud connection not found", 404, "CLOUD_CONNECTION_NOT_FOUND");
  }

  const candidateRoleArn = input.roleArn ?? connection.roleArn;
  if (!candidateRoleArn) {
    throw new AppError(
      "Provide an IAM Role ARN before verifying this AWS connection",
      400,
      "VALIDATION_ERROR",
    );
  }

  const candidateAccountId = assertApprovedRoleTarget(
    candidateRoleArn,
    input.accountId ?? connection.accountId,
    runtimeConfig,
  );

  // Persist roleArn/accountId onto the connection cleanly before probing if supplied here.
  const roleChanged = Boolean(input.roleArn && input.roleArn !== connection.roleArn);
  if (input.roleArn) {
    connection.roleArn = input.roleArn;
    connection.accountId = candidateAccountId;
    if (roleChanged) {
      connection.lastVerifiedAt = undefined;
      connection.status = "PENDING";
    }
    try {
      await connection.save();
    } catch (err: unknown) {
      if (isMongoDuplicateKeyError(err)) {
        throw new AppError(
          "An AWS connection already exists for this AWS account in your workspace",
          409,
          "DUPLICATE_CLOUD_CONNECTION",
        );
      }
      throw err;
    }
    if (roleChanged) {
      await clearConnectionPreviews(
        connection.ownerId.toString(),
        connection._id.toString(),
      );
    }
  }

  const adapter = getActiveCloudProviderAdapter();

  try {
    const verification = await adapter.testConnection({
      connectionId: connection._id.toString(),
      ownerId: connection.ownerId.toString(),
      provider: connection.provider,
      accountId: candidateAccountId,
      roleArn: candidateRoleArn,
      externalId: connection.externalId,
      regions: [...connection.regions],
    });

    connection.accountId = verification.verifiedAccountId;
    connection.status = "CONNECTED";
    connection.lastVerifiedAt = new Date(verification.verifiedAt);
    connection.lastErrorCode = undefined;
    connection.lastErrorMessage = undefined;
    await connection.save();

    const importedResourceCount = await ResourceModel.countDocuments({
      ownerId: connection.ownerId,
      source: "CLOUD_IMPORT",
      cloudConnectionId: connection._id,
    });

    return {
      connection: toCloudConnectionDto(connection, importedResourceCount),
      verification,
    };
  } catch (err: unknown) {
    const appError =
      err instanceof AppError
        ? err
        : new AppError(
            "AWS connection verification failed",
            502,
            "AWS_CONNECTION_FAILED",
          );

    connection.status = "ERROR";
    connection.lastVerifiedAt = undefined;
    connection.lastErrorCode = appError.code;
    connection.lastErrorMessage = appError.message.slice(0, 300);
    await connection.save();

    throw appError;
  }
}

export async function loadVerifiedConnectionForOperation(
  ownerId: string,
  connectionId: string,
  options: { requireConnected?: boolean } = {},
) {
  const filter = buildOwnedResourceFilter(connectionId, ownerId);
  const connection = await CloudConnectionModel.findOne(filter);
  if (!connection) {
    throw new AppError("Cloud connection not found", 404, "CLOUD_CONNECTION_NOT_FOUND");
  }

  if (connection.status === "DISCONNECTED") {
    throw new AppError(
      "Cloud connection is disconnected. Reconfigure and verify access before running cloud operations.",
      400,
      "VALIDATION_ERROR",
    );
  }

  if (!connection.roleArn) {
    throw new AppError(
      "IAM Role ARN is not configured for this connection",
      400,
      "VALIDATION_ERROR",
    );
  }

  if (!connection.lastVerifiedAt || connection.status === "PENDING") {
    throw new AppError(
      "Verify this AWS IAM Role and External ID before discovering, importing, or synchronizing resources.",
      400,
      "CLOUD_CONNECTION_NOT_VERIFIED",
    );
  }

  if (options.requireConnected && connection.status !== "CONNECTED") {
    throw new AppError(
      "Cloud connection must be in CONNECTED state before performing this operation. Verify the connection first.",
      400,
      "CLOUD_CONNECTION_NOT_VERIFIED",
    );
  }

  return connection;
}

export async function clearConnectionPreviews(
  ownerId: string,
  connectionId: string,
): Promise<void> {
  await DiscoveryPreviewModel.deleteMany({
    ownerId: new mongoose.Types.ObjectId(ownerId),
    cloudConnectionId: new mongoose.Types.ObjectId(connectionId),
  });
}
