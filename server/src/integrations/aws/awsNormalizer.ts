import type { ResourceMetadataValue } from "@infralens/shared";
import { AppError } from "../../errors/AppError.js";
import type { NormalizedCloudResource } from "../cloudProvider.js";

export type RawDiscoveredAwsAsset =
  | {
      kind: "EC2";
      accountId: string;
      region: string;
      instanceId: string;
      nameTag?: string;
      instanceType?: string;
      stateName?: string;
      availabilityZone?: string;
      launchTimeIso?: string;
    }
  | {
      kind: "RDS";
      accountId: string;
      region: string;
      dbInstanceIdentifier: string;
      dbInstanceArn?: string;
      engine?: string;
      instanceClass?: string;
      dbInstanceStatus?: string;
      availabilityZone?: string;
      multiAz?: boolean;
    }
  | {
      kind: "S3";
      accountId: string;
      region: string;
      bucketName: string;
      bucketArn?: string;
      creationDateIso?: string;
    };

function fitResourceDisplayName(primary: string | undefined, fallbackId: string): string {
  const candidate = (primary ?? "").trim();
  const base = candidate.length >= 2 ? candidate : fallbackId.trim();
  if (base.length <= 80) {
    return base.length >= 2 ? base : `aws-${base || "resource"}`;
  }
  return base.slice(0, 80);
}

function buildAllowlistedMetadata(
  entries: Array<[string, ResourceMetadataValue | undefined]>,
): Record<string, ResourceMetadataValue> {
  const metadata: Record<string, ResourceMetadataValue> = {};
  for (const [key, val] of entries) {
    if (val === undefined) {
      continue;
    }
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed.length === 0) {
        continue;
      }
      metadata[key] = trimmed.slice(0, 200);
    } else if (typeof val === "number") {
      if (Number.isFinite(val)) {
        metadata[key] = val;
      }
    } else {
      metadata[key] = val;
    }
  }
  return metadata;
}

export function buildCloudDiscoveryKey(params: {
  accountId: string;
  cloudScope: string;
  type: "EC2" | "RDS" | "S3";
  externalResourceId: string;
}): string {
  return `AWS:${params.accountId}:${params.cloudScope}:${params.type}:${params.externalResourceId}`;
}

export function normalizeAwsAsset(raw: RawDiscoveredAwsAsset): NormalizedCloudResource {
  if (raw.kind === "EC2") {
    const cloudScope = raw.region;
    return {
      discoveryKey: buildCloudDiscoveryKey({
        accountId: raw.accountId,
        cloudScope,
        type: "EC2",
        externalResourceId: raw.instanceId,
      }),
      name: fitResourceDisplayName(raw.nameTag, raw.instanceId),
      provider: "AWS",
      type: "EC2",
      region: raw.region,
      cloudAccountId: raw.accountId,
      cloudScope,
      externalResourceId: raw.instanceId,
      externalResourceArn: `arn:aws:ec2:${raw.region}:${raw.accountId}:instance/${raw.instanceId}`,
      providerState: (raw.stateName ?? "unknown").trim().toLowerCase(),
      status: "UNKNOWN",
      monthlyCostUsd: "0.00",
      costEstimateSet: false,
      tags: [],
      metadata: buildAllowlistedMetadata([
        ["awsResourceId", raw.instanceId],
        ["instanceType", raw.instanceType],
        ["availabilityZone", raw.availabilityZone],
        ["launchTime", raw.launchTimeIso],
      ]),
    };
  }

  if (raw.kind === "RDS") {
    const cloudScope = raw.region;
    return {
      discoveryKey: buildCloudDiscoveryKey({
        accountId: raw.accountId,
        cloudScope,
        type: "RDS",
        externalResourceId: raw.dbInstanceIdentifier,
      }),
      name: fitResourceDisplayName(raw.dbInstanceIdentifier, raw.dbInstanceIdentifier),
      provider: "AWS",
      type: "RDS",
      region: raw.region,
      cloudAccountId: raw.accountId,
      cloudScope,
      externalResourceId: raw.dbInstanceIdentifier,
      ...(raw.dbInstanceArn ? { externalResourceArn: raw.dbInstanceArn } : {}),
      providerState: (raw.dbInstanceStatus ?? "unknown").trim().toLowerCase(),
      status: "UNKNOWN",
      monthlyCostUsd: "0.00",
      costEstimateSet: false,
      tags: [],
      metadata: buildAllowlistedMetadata([
        ["awsResourceId", raw.dbInstanceIdentifier],
        ["engine", raw.engine],
        ["instanceClass", raw.instanceClass],
        ["availabilityZone", raw.availabilityZone],
        ["multiAz", raw.multiAz],
      ]),
    };
  }

  if (raw.kind === "S3") {
    const cloudScope = "global";
    return {
      discoveryKey: buildCloudDiscoveryKey({
        accountId: raw.accountId,
        cloudScope,
        type: "S3",
        externalResourceId: raw.bucketName,
      }),
      name: fitResourceDisplayName(raw.bucketName, raw.bucketName),
      provider: "AWS",
      type: "S3",
      region: raw.region,
      cloudAccountId: raw.accountId,
      cloudScope,
      externalResourceId: raw.bucketName,
      externalResourceArn: raw.bucketArn ?? `arn:aws:s3:::${raw.bucketName}`,
      providerState: "bucket-present",
      status: "UNKNOWN",
      monthlyCostUsd: "0.00",
      costEstimateSet: false,
      tags: [],
      metadata: buildAllowlistedMetadata([
        ["awsResourceId", raw.bucketName],
        ["bucketRegion", raw.region],
        ["createdAtAws", raw.creationDateIso],
      ]),
    };
  }

  throw new AppError("Unsupported AWS asset kind", 400, "VALIDATION_ERROR");
}
