import { z } from "zod";
import { resourceEnvironmentSchema } from "./resource.schema.js";

export const CLOUD_PROVIDERS = ["AWS", "AZURE", "GCP"] as const;
export const ACTIVE_CLOUD_PROVIDERS = ["AWS"] as const;
export const CLOUD_CONNECTION_STATUSES = [
  "PENDING",
  "CONNECTED",
  "ERROR",
  "DISCONNECTED",
] as const;
export const AWS_DISCOVERY_SERVICES = ["EC2", "RDS", "S3"] as const;
export const CLOUD_SERVICE_CHECK_STATUSES = [
  "SUCCEEDED",
  "PARTIAL",
  "ACCESS_DENIED",
  "FAILED",
  "SKIPPED",
] as const;

export const SUGGESTED_AWS_REGIONS = [
  "ap-south-1",
  "us-east-1",
  "us-east-2",
  "us-west-2",
  "eu-west-1",
  "eu-central-1",
  "ap-southeast-1",
] as const;

export const AWS_ACCOUNT_ID_PATTERN = /^\d{12}$/;
export const AWS_IAM_PARTITION_PATTERN = /^arn:([^:]+):iam::/;
export const AWS_IAM_ROLE_ARN_PATTERN =
  /^arn:aws:iam::(\d{12}):role\/(?:[\w+=,.@-]+\/)*[\w+=,.@-]{1,64}$/;
export const AWS_REGION_PATTERN = /^[a-z]{2}(?:-[a-z]+)+-\d+$/;
export const MAX_CLOUD_REGIONS_PER_CONNECTION = 10;
export const MAX_IMPORT_SELECTION = 100;

export const cloudProviderSchema = z.enum(CLOUD_PROVIDERS);
export const activeCloudProviderSchema = z.enum(ACTIVE_CLOUD_PROVIDERS);
export const cloudConnectionStatusSchema = z.enum(CLOUD_CONNECTION_STATUSES);
export const awsDiscoveryServiceSchema = z.enum(AWS_DISCOVERY_SERVICES);
export const cloudServiceCheckStatusSchema = z.enum(CLOUD_SERVICE_CHECK_STATUSES);

export type CloudProvider = z.infer<typeof cloudProviderSchema>;
export type ActiveCloudProvider = z.infer<typeof activeCloudProviderSchema>;
export type CloudConnectionStatus = z.infer<typeof cloudConnectionStatusSchema>;
export type AwsDiscoveryService = z.infer<typeof awsDiscoveryServiceSchema>;
export type CloudServiceCheckStatus = z.infer<typeof cloudServiceCheckStatusSchema>;

export const cloudConnectionIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, "Invalid cloud connection identifier")
  .transform((value) => value.toLowerCase());

export const awsAccountIdSchema = z
  .string()
  .trim()
  .regex(AWS_ACCOUNT_ID_PATTERN, "AWS account ID must be a 12-digit number");

export const awsRoleArnSchema = z
  .string()
  .trim()
  .min(20, "IAM Role ARN is too short")
  .max(512, "IAM Role ARN must not exceed 512 characters")
  .regex(
    AWS_IAM_ROLE_ARN_PATTERN,
    "Invalid AWS IAM Role ARN format (expected arn:aws:iam::<12-digit-account-id>:role/<role-name>)",
  );

export const awsRegionSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(AWS_REGION_PATTERN, "Invalid AWS region identifier");

const uniqueRegionsSchema = z
  .array(awsRegionSchema)
  .min(1, "Select at least one AWS region")
  .max(
    MAX_CLOUD_REGIONS_PER_CONNECTION,
    `Select at most ${MAX_CLOUD_REGIONS_PER_CONNECTION} AWS regions`,
  )
  .refine(
    (regions) => new Set(regions).size === regions.length,
    "Regions list must not contain duplicates",
  );

/**
 * Extracts the 12-digit AWS account ID embedded inside a valid IAM Role ARN.
 */
export function extractAccountIdFromRoleArn(roleArn: string): string | null {
  const match = AWS_IAM_ROLE_ARN_PATTERN.exec(roleArn.trim());
  return match?.[1] ?? null;
}

export const createCloudConnectionSchema = z
  .strictObject({
    provider: activeCloudProviderSchema.default("AWS"),
    displayName: z
      .string()
      .trim()
      .min(2, "Connection display name must be at least 2 characters")
      .max(80, "Connection display name must not exceed 80 characters"),
    regions: uniqueRegionsSchema,
    roleArn: awsRoleArnSchema.optional(),
    accountId: awsAccountIdSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.roleArn && data.accountId) {
      const arnAccount = extractAccountIdFromRoleArn(data.roleArn);
      if (arnAccount && arnAccount !== data.accountId) {
        ctx.addIssue({
          code: "custom",
          path: ["accountId"],
          message: "accountId does not match the account ID encoded in roleArn",
        });
      }
    }
  });

export const updateCloudConnectionSchema = z
  .strictObject({
    displayName: z
      .string()
      .trim()
      .min(2, "Connection display name must be at least 2 characters")
      .max(80, "Connection display name must not exceed 80 characters")
      .optional(),
    regions: uniqueRegionsSchema.optional(),
    roleArn: awsRoleArnSchema.optional(),
    accountId: awsAccountIdSchema.optional(),
  })
  .refine(
    (payload) => Object.keys(payload).length > 0,
    "At least one field must be provided to update the connection",
  )
  .superRefine((data, ctx) => {
    if (data.roleArn && data.accountId) {
      const arnAccount = extractAccountIdFromRoleArn(data.roleArn);
      if (arnAccount && arnAccount !== data.accountId) {
        ctx.addIssue({
          code: "custom",
          path: ["accountId"],
          message: "accountId does not match the account ID encoded in roleArn",
        });
      }
    }
  });

export const verifyCloudConnectionSchema = z.strictObject({
  roleArn: awsRoleArnSchema.optional(),
  accountId: awsAccountIdSchema.optional(),
});

export const discoverCloudResourcesSchema = z.strictObject({
  regions: uniqueRegionsSchema.optional(),
});

export const importCloudResourcesSchema = z.strictObject({
  previewToken: z
    .string()
    .trim()
    .min(16, "Discovery preview token is invalid")
    .max(128, "Discovery preview token is invalid"),
  selectedResourceKeys: z
    .array(z.string().trim().min(3).max(256))
    .min(1, "Select at least one discovered resource to import")
    .max(
      MAX_IMPORT_SELECTION,
      `You can import at most ${MAX_IMPORT_SELECTION} resources per request`,
    )
    .refine(
      (keys) => new Set(keys).size === keys.length,
      "Selected resource keys must be unique",
    ),
  environment: resourceEnvironmentSchema,
});

export const CLOUD_COST_METRICS = ["UnblendedCost"] as const;
export const CLOUD_MONITORING_STATUSES = [
  "HEALTHY",
  "WARNING",
  "CRITICAL",
  "UNKNOWN",
  "STALE",
] as const;

export const cloudCostMetricSchema = z.enum(CLOUD_COST_METRICS);
export const cloudMonitoringStatusSchema = z.enum(CLOUD_MONITORING_STATUSES);

export type CloudCostMetric = z.infer<typeof cloudCostMetricSchema>;
export type CloudMonitoringStatus = z.infer<typeof cloudMonitoringStatusSchema>;

export const refreshCloudCostsSchema = z.strictObject({
  confirmBillableRequest: z.literal(true, {
    error: "Explicit confirmation is required before querying AWS Cost Explorer.",
  }),
});

export const refreshCloudMonitoringSchema = z.strictObject({
  confirmBillableRequest: z.literal(true, {
    error: "Explicit confirmation is required before querying AWS CloudWatch.",
  }),
  regions: uniqueRegionsSchema.optional(),
});

export const cloudMonitoringQuerySchema = z.strictObject({
  region: awsRegionSchema.optional(),
  type: z.enum(["EC2", "RDS", "S3"]).optional(),
  status: cloudMonitoringStatusSchema.optional(),
  search: z
    .string()
    .trim()
    .max(100, "Search query must not exceed 100 characters")
    .transform((value) => (value.length > 0 ? value : undefined))
    .optional(),
});

export type CreateCloudConnectionInput = z.infer<typeof createCloudConnectionSchema>;
export type UpdateCloudConnectionInput = z.infer<typeof updateCloudConnectionSchema>;
export type VerifyCloudConnectionInput = z.infer<typeof verifyCloudConnectionSchema>;
export type DiscoverCloudResourcesInput = z.infer<typeof discoverCloudResourcesSchema>;
export type ImportCloudResourcesInput = z.infer<typeof importCloudResourcesSchema>;
export type RefreshCloudCostsInput = z.infer<typeof refreshCloudCostsSchema>;
export type RefreshCloudMonitoringInput = z.infer<typeof refreshCloudMonitoringSchema>;
export type CloudMonitoringQueryInput = z.infer<typeof cloudMonitoringQuerySchema>;
