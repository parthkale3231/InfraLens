import { awsAccountIdSchema, awsRegionSchema, awsRoleArnSchema } from "@infralens/shared";
import dotenv from "dotenv";
import { z } from "zod";

if (process.env.NODE_ENV !== "test" && process.env.VITEST !== "true") {
  dotenv.config();
}

const TRUST_PROXY_PRESETS = new Set(["loopback", "linklocal", "uniquelocal"]);

/**
 * Parses narrow Express reverse-proxy trust configuration, rejecting
 * unrestricted values such as "true" or wildcards.
 */
function parseTrustProxyValue(
  raw: string | undefined,
): boolean | number | string | undefined {
  if (raw === undefined) {
    return false;
  }

  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === "false" || trimmed === "0") {
    return false;
  }

  if (/^[1-5]$/.test(trimmed)) {
    return Number(trimmed);
  }

  const tokens = trimmed
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (tokens.length > 0 && tokens.every((token) => TRUST_PROXY_PRESETS.has(token))) {
    return tokens.join(",");
  }

  return undefined;
}

function parseBooleanFlag(defaultValue: boolean) {
  return z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((value) => {
      if (value === undefined) {
        return defaultValue;
      }
      return value === true || value === "true";
    });
}

function parseCsvWithSchema(
  itemSchema: z.ZodType<string>,
  label: string,
  defaultCsv = "",
) {
  return z
    .string()
    .optional()
    .default(defaultCsv)
    .transform((raw, ctx) => {
      const entries = raw
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item.length > 0);

      const unique: string[] = [];
      for (const entry of entries) {
        const parsed = itemSchema.safeParse(entry);
        if (!parsed.success) {
          ctx.addIssue({
            code: "custom",
            message: `Invalid ${label} entry "${entry}": ${parsed.error.issues[0]?.message ?? "invalid format"}`,
          });
          return z.NEVER;
        }
        if (!unique.includes(parsed.data)) {
          unique.push(parsed.data);
        }
      }

      return unique;
    });
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  PORT: z.coerce.number().int().min(1).max(65535).default(5000),

  CLIENT_URL: z.url().default("http://localhost:5173"),

  TRUST_PROXY: z
    .string()
    .optional()
    .transform((value) => parseTrustProxyValue(value))
    .refine(
      (value): value is boolean | number | string => value !== undefined,
      "TRUST_PROXY must be false, a hop count (1-5), or loopback/linklocal/uniquelocal",
    ),

  MONGODB_URI: z
    .string()
    .trim()
    .regex(/^mongodb(\+srv)?:\/\/.+/, "Invalid MongoDB connection string"),

  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  MONGODB_DB_NAME: z.string().trim().min(1, "Database name is required"),

  DNS_SERVERS: z.string().optional(),

  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(10000),

  JWT_SECRET: z.string().trim().min(32, "JWT_SECRET must be at least 32 characters"),

  JWT_EXPIRES_IN_SECONDS: z.coerce.number().int().min(60).max(604800).default(28800),

  JWT_ISSUER: z.string().trim().min(1).default("infralens-api"),

  JWT_AUDIENCE: z.string().trim().min(1).default("infralens-client"),

  AUTH_COOKIE_NAME: z
    .string()
    .trim()
    .min(1)
    .regex(/^[a-zA-Z0-9_-]+$/, "Invalid authentication cookie name")
    .default("infralens_session"),

  AUTH_COOKIE_SECURE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z
      .enum(["true", "false"])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === "true")),
  ),

  AWS_INTEGRATION_ENABLED: parseBooleanFlag(false),

  AWS_INTEGRATION_MODE: z.enum(["assume_role", "default_chain"]).default("assume_role"),

  AWS_PROFILE: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value && value.length > 0 ? value : undefined)),

  AWS_INTEGRATION_ALLOWED_ROLE_ARNS: parseCsvWithSchema(
    awsRoleArnSchema,
    "AWS_INTEGRATION_ALLOWED_ROLE_ARNS",
  ),

  AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS: parseCsvWithSchema(
    awsAccountIdSchema,
    "AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS",
  ),

  AWS_INTEGRATION_DEFAULT_REGION: awsRegionSchema.default("ap-south-1"),

  AWS_INTEGRATION_ALLOWED_REGIONS: parseCsvWithSchema(
    awsRegionSchema,
    "AWS_INTEGRATION_ALLOWED_REGIONS",
    "ap-south-1,us-east-1",
  ),

  AWS_INTEGRATION_SOURCE_PRINCIPAL_ARN: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value && value.length > 0 ? value : undefined)),

  AWS_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),

  DISCOVERY_PREVIEW_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(15),

  AWS_COST_EXPLORER_ENABLED: parseBooleanFlag(false),

  AWS_CLOUDWATCH_ENABLED: parseBooleanFlag(false),

  AWS_COST_EXPLORER_REGION: awsRegionSchema.default("us-east-1"),

  AWS_COST_CACHE_TTL_MINUTES: z.coerce.number().int().min(5).max(10080).default(360),

  AWS_METRICS_CACHE_TTL_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),

  AWS_COST_MAX_REQUESTS_PER_DAY: z.coerce.number().int().min(1).max(500).default(10),

  AWS_METRICS_MAX_REQUESTS_PER_DAY: z.coerce.number().int().min(1).max(2000).default(50),

  AWS_MONITORING_CPU_WARNING_PERCENT: z.coerce.number().min(1).max(99).default(70),

  AWS_MONITORING_CPU_CRITICAL_PERCENT: z.coerce.number().min(2).max(100).default(90),
});

const envValidatedSchema = envSchema.superRefine((data, ctx) => {
  if (
    data.AWS_MONITORING_CPU_WARNING_PERCENT >= data.AWS_MONITORING_CPU_CRITICAL_PERCENT
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["AWS_MONITORING_CPU_WARNING_PERCENT"],
      message:
        "AWS_MONITORING_CPU_WARNING_PERCENT must be less than AWS_MONITORING_CPU_CRITICAL_PERCENT",
    });
  }
  if (data.NODE_ENV === "production" && data.AWS_INTEGRATION_MODE !== "assume_role") {
    ctx.addIssue({
      code: "custom",
      path: ["AWS_INTEGRATION_MODE"],
      message: 'AWS_INTEGRATION_MODE must be "assume_role" in production environments',
    });
  }

  if (data.NODE_ENV === "production" && data.AWS_PROFILE) {
    ctx.addIssue({
      code: "custom",
      path: ["AWS_PROFILE"],
      message:
        "AWS_PROFILE local CLI profiles must not be configured in production environments",
    });
  }

  if (data.AWS_INTEGRATION_ENABLED) {
    if (data.AWS_INTEGRATION_MODE !== "assume_role") {
      ctx.addIssue({
        code: "custom",
        path: ["AWS_INTEGRATION_MODE"],
        message:
          'AWS_INTEGRATION_MODE must be "assume_role" when AWS integration is enabled (direct default_chain discovery is disabled)',
      });
    }

    if (
      data.AWS_INTEGRATION_ALLOWED_ROLE_ARNS.length === 0 &&
      data.AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS.length === 0
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["AWS_INTEGRATION_ALLOWED_ROLE_ARNS"],
        message:
          "Configure AWS_INTEGRATION_ALLOWED_ROLE_ARNS or AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS when AWS_INTEGRATION_ENABLED=true",
      });
    }

    if (
      !data.AWS_INTEGRATION_ALLOWED_REGIONS.includes(data.AWS_INTEGRATION_DEFAULT_REGION)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["AWS_INTEGRATION_DEFAULT_REGION"],
        message:
          "AWS_INTEGRATION_DEFAULT_REGION must be included in AWS_INTEGRATION_ALLOWED_REGIONS",
      });
    }
  }
});

export type Env = z.infer<typeof envValidatedSchema>;

export function parseEnvConfig(rawEnv: Record<string, string | undefined>): Env {
  const parsed = envValidatedSchema.safeParse(rawEnv);

  if (!parsed.success) {
    console.error("Invalid environment configuration");

    for (const issue of parsed.error.issues) {
      console.error(`${issue.path.join(".")} - ${issue.message}`);
    }

    throw new Error("Environment validation failed");
  }

  return parsed.data;
}

export const env = parseEnvConfig(process.env);
