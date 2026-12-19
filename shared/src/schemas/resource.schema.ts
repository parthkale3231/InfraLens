import { z } from "zod";

export const RESOURCE_PROVIDERS = [
  "AWS",
  "AZURE",
  "GCP",
  "ON_PREMISES",
  "OTHER",
] as const;

export const RESOURCE_TYPES = [
  "EC2",
  "RDS",
  "S3",
  "LAMBDA",
  "EKS",
  "LOAD_BALANCER",
  "VIRTUAL_MACHINE",
  "DATABASE",
  "REDIS",
  "KUBERNETES",
  "DOCKER_CONTAINER",
  "API_SERVICE",
  "STORAGE",
  "NETWORK",
  "OTHER",
] as const;

export const RESOURCE_ENVIRONMENTS = [
  "DEVELOPMENT",
  "TESTING",
  "STAGING",
  "PRODUCTION",
] as const;

export const RESOURCE_STATUSES = ["HEALTHY", "WARNING", "CRITICAL", "UNKNOWN"] as const;

export const RESOURCE_SORT_FIELDS = [
  "createdAt",
  "updatedAt",
  "name",
  "monthlyCostUsd",
  "status",
  "environment",
  "provider",
] as const;

export const RESOURCE_SOURCES = ["MANUAL", "CLOUD_IMPORT"] as const;
export const RESOURCE_SYNC_STATUSES = ["SYNCED", "STALE", "DISCONNECTED"] as const;

export const MAX_MONTHLY_COST_CENTS = 10_000_000_000;
export const MAX_RESOURCE_TAGS = 10;
export const MAX_RESOURCE_METADATA_KEYS = 20;

export const resourceProviderSchema = z.enum(RESOURCE_PROVIDERS);
export const resourceTypeSchema = z.enum(RESOURCE_TYPES);
export const resourceEnvironmentSchema = z.enum(RESOURCE_ENVIRONMENTS);
export const resourceStatusSchema = z.enum(RESOURCE_STATUSES);
export const resourceSortFieldSchema = z.enum(RESOURCE_SORT_FIELDS);
export const resourceSourceSchema = z.enum(RESOURCE_SOURCES);
export const resourceSyncStatusSchema = z.enum(RESOURCE_SYNC_STATUSES);

export type ResourceProvider = z.infer<typeof resourceProviderSchema>;
export type ResourceType = z.infer<typeof resourceTypeSchema>;
export type ResourceEnvironment = z.infer<typeof resourceEnvironmentSchema>;
export type ResourceStatus = z.infer<typeof resourceStatusSchema>;
export type ResourceSortField = z.infer<typeof resourceSortFieldSchema>;
export type ResourceSource = z.infer<typeof resourceSourceSchema>;
export type ResourceSyncStatus = z.infer<typeof resourceSyncStatusSchema>;

export type ResourceMetadataValue = string | number | boolean;

const USD_STRING_PATTERN = /^\d+(?:\.\d{1,2})?$/;
const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const SAFE_METADATA_KEY_PATTERN = /^[a-zA-Z0-9_:-]{1,50}$/;
const PROHIBITED_METADATA_KEY_PATTERN =
  /password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|credential|auth|jwt|cookie|session/i;
const FORBIDDEN_PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Deterministically converts a validated USD decimal string (up to 2 decimal places)
 * into integer USD cents without floating-point rounding drift.
 */
export function parseUsdToCents(usdValue: string): number {
  const trimmed = usdValue.trim();
  if (!USD_STRING_PATTERN.test(trimmed)) {
    throw new Error("Invalid USD monetary amount");
  }

  const [wholePart = "0", fracPart = ""] = trimmed.split(".");
  const normalizedWhole = wholePart.replace(/^0+(?=\d)/, "");
  const paddedFraction = fracPart.padEnd(2, "0");
  const cents = Number(normalizedWhole) * 100 + Number(paddedFraction);

  if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_MONTHLY_COST_CENTS) {
    throw new Error("USD monetary amount exceeds allowed range");
  }

  return cents;
}

/**
 * Formats integer USD cents into a fixed two-decimal USD string.
 */
export function formatCentsToUsd(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new Error("Invalid cents value");
  }

  const whole = Math.floor(cents / 100);
  const fraction = String(cents % 100).padStart(2, "0");
  return `${whole}.${fraction}`;
}

const monthlyCostUsdSchema = z
  .string()
  .trim()
  .regex(
    USD_STRING_PATTERN,
    "monthlyCostUsd must be a non-negative decimal string with at most 2 decimal places",
  )
  .refine((value) => {
    try {
      parseUsdToCents(value);
      return true;
    } catch {
      return false;
    }
  }, "monthlyCostUsd exceeds the maximum allowed amount")
  .transform((value) => formatCentsToUsd(parseUsdToCents(value)));

const tagsSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1, "Tag must not be empty")
      .max(30, "Tag must not exceed 30 characters"),
  )
  .max(MAX_RESOURCE_TAGS, `At most ${MAX_RESOURCE_TAGS} tags are allowed`)
  .refine((tags) => {
    const normalized = new Set(tags.map((tag) => tag.toLowerCase()));
    return normalized.size === tags.length;
  }, "Tags must not contain duplicate values");

const metadataKeySchema = z
  .string()
  .refine(
    (key) =>
      !FORBIDDEN_PROTOTYPE_KEYS.has(key) &&
      !key.startsWith("$") &&
      !key.includes(".") &&
      SAFE_METADATA_KEY_PATTERN.test(key),
    "Metadata key is not allowed",
  )
  .refine(
    (key) => !PROHIBITED_METADATA_KEY_PATTERN.test(key),
    "Metadata must not store credential-like keys",
  );

const metadataValueSchema = z.union([
  z.string().max(200, "Metadata string values must not exceed 200 characters"),
  z.number().refine(Number.isFinite, "Metadata numeric values must be finite"),
  z.boolean(),
]);

const metadataRecordSchema = z
  .record(metadataKeySchema, metadataValueSchema)
  .refine(
    (record) => Object.getOwnPropertyNames(record).length <= MAX_RESOURCE_METADATA_KEYS,
    `Metadata must not contain more than ${MAX_RESOURCE_METADATA_KEYS} entries`,
  );

const metadataSchema = z
  .unknown()
  .superRefine((value, ctx) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return;
    }

    for (const key of Object.getOwnPropertyNames(value)) {
      if (FORBIDDEN_PROTOTYPE_KEYS.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `Metadata key "${key}" is not allowed`,
        });
      }
    }
  })
  .pipe(metadataRecordSchema);

export const resourceIdSchema = z
  .string()
  .trim()
  .regex(OBJECT_ID_PATTERN, "Invalid resource identifier")
  .transform((id) => id.toLowerCase());

export const createResourceSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(2, "Resource name must be at least 2 characters")
    .max(80, "Resource name must not exceed 80 characters"),
  provider: resourceProviderSchema,
  type: resourceTypeSchema,
  environment: resourceEnvironmentSchema,
  region: z
    .string()
    .trim()
    .min(1, "Region is required")
    .max(50, "Region must not exceed 50 characters"),
  status: resourceStatusSchema.default("UNKNOWN"),
  monthlyCostUsd: monthlyCostUsdSchema.default("0.00"),
  costEstimateSet: z.boolean().optional(),
  description: z
    .string()
    .trim()
    .max(500, "Description must not exceed 500 characters")
    .optional(),
  tags: tagsSchema.default([]),
  metadata: metadataSchema.default({}),
});

export const updateResourceSchema = z
  .strictObject({
    name: z
      .string()
      .trim()
      .min(2, "Resource name must be at least 2 characters")
      .max(80, "Resource name must not exceed 80 characters")
      .optional(),
    provider: resourceProviderSchema.optional(),
    type: resourceTypeSchema.optional(),
    environment: resourceEnvironmentSchema.optional(),
    region: z
      .string()
      .trim()
      .min(1, "Region is required")
      .max(50, "Region must not exceed 50 characters")
      .optional(),
    status: resourceStatusSchema.optional(),
    monthlyCostUsd: monthlyCostUsdSchema.optional(),
    costEstimateSet: z.boolean().optional(),
    description: z
      .string()
      .trim()
      .max(500, "Description must not exceed 500 characters")
      .optional(),
    tags: tagsSchema.optional(),
    metadata: metadataSchema.optional(),
  })
  .refine(
    (payload) => Object.keys(payload).length > 0,
    "At least one field must be provided for update",
  );

export const resourceQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  search: z
    .string()
    .trim()
    .max(100, "Search query must not exceed 100 characters")
    .transform((value) => (value.length > 0 ? value : undefined))
    .optional(),
  provider: resourceProviderSchema.optional(),
  type: resourceTypeSchema.optional(),
  environment: resourceEnvironmentSchema.optional(),
  status: resourceStatusSchema.optional(),
  source: resourceSourceSchema.optional(),
  sortBy: resourceSortFieldSchema.default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

export type CreateResourceInput = z.infer<typeof createResourceSchema>;
export type UpdateResourceInput = z.infer<typeof updateResourceSchema>;
export type ResourceQueryInput = z.infer<typeof resourceQuerySchema>;
