import { CloudWatchClient } from "@aws-sdk/client-cloudwatch";
import { CostExplorerClient } from "@aws-sdk/client-cost-explorer";
import { EC2Client } from "@aws-sdk/client-ec2";
import { RDSClient } from "@aws-sdk/client-rds";
import { S3Client } from "@aws-sdk/client-s3";
import { STSClient } from "@aws-sdk/client-sts";
import { env } from "../../config/env.js";

export interface AwsTemporaryCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  expiration?: Date;
}

export interface AwsIntegrationRuntimeConfig {
  enabled: boolean;
  mode: "assume_role" | "default_chain";
  profile?: string;
  allowedRoleArns: readonly string[];
  allowedAccountIds: readonly string[];
  defaultRegion: string;
  allowedRegions: readonly string[];
  sourcePrincipalArn?: string;
  requestTimeoutMs: number;
  previewTtlMinutes: number;
  costExplorerEnabled: boolean;
  cloudWatchEnabled: boolean;
  costExplorerRegion: string;
  costCacheTtlMinutes: number;
  metricsCacheTtlMinutes: number;
  costMaxRequestsPerDay: number;
  metricsMaxRequestsPerDay: number;
  cpuWarningThresholdPercent: number;
  cpuCriticalThresholdPercent: number;
}

export function getAwsRuntimeConfig(): AwsIntegrationRuntimeConfig {
  return {
    enabled: env.AWS_INTEGRATION_ENABLED,
    mode: env.AWS_INTEGRATION_MODE,
    ...(env.AWS_PROFILE ? { profile: env.AWS_PROFILE } : {}),
    allowedRoleArns: env.AWS_INTEGRATION_ALLOWED_ROLE_ARNS,
    allowedAccountIds: env.AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS,
    defaultRegion: env.AWS_INTEGRATION_DEFAULT_REGION,
    allowedRegions: env.AWS_INTEGRATION_ALLOWED_REGIONS,
    ...(env.AWS_INTEGRATION_SOURCE_PRINCIPAL_ARN
      ? { sourcePrincipalArn: env.AWS_INTEGRATION_SOURCE_PRINCIPAL_ARN }
      : {}),
    requestTimeoutMs: env.AWS_REQUEST_TIMEOUT_MS,
    previewTtlMinutes: env.DISCOVERY_PREVIEW_TTL_MINUTES,
    costExplorerEnabled: env.AWS_COST_EXPLORER_ENABLED,
    cloudWatchEnabled: env.AWS_CLOUDWATCH_ENABLED,
    costExplorerRegion: env.AWS_COST_EXPLORER_REGION,
    costCacheTtlMinutes: env.AWS_COST_CACHE_TTL_MINUTES,
    metricsCacheTtlMinutes: env.AWS_METRICS_CACHE_TTL_MINUTES,
    costMaxRequestsPerDay: env.AWS_COST_MAX_REQUESTS_PER_DAY,
    metricsMaxRequestsPerDay: env.AWS_METRICS_MAX_REQUESTS_PER_DAY,
    cpuWarningThresholdPercent: env.AWS_MONITORING_CPU_WARNING_PERCENT,
    cpuCriticalThresholdPercent: env.AWS_MONITORING_CPU_CRITICAL_PERCENT,
  };
}

export interface AwsClientFactory {
  createStsClient(
    region: string,
    credentials?: AwsTemporaryCredentials,
  ): Pick<STSClient, "send">;
  createEc2Client(
    region: string,
    credentials: AwsTemporaryCredentials,
  ): Pick<EC2Client, "send">;
  createRdsClient(
    region: string,
    credentials: AwsTemporaryCredentials,
  ): Pick<RDSClient, "send">;
  createS3Client(
    region: string,
    credentials: AwsTemporaryCredentials,
  ): Pick<S3Client, "send">;
  createCostExplorerClient?(
    region: string,
    credentials: AwsTemporaryCredentials,
  ): Pick<CostExplorerClient, "send">;
  createCloudWatchClient?(
    region: string,
    credentials: AwsTemporaryCredentials,
  ): Pick<CloudWatchClient, "send">;
}

const MAX_AWS_SDK_ATTEMPTS = 2;

export function createDefaultAwsClientFactory(
  getConfig: () => AwsIntegrationRuntimeConfig = getAwsRuntimeConfig,
): AwsClientFactory {
  return {
    createStsClient(region, credentials) {
      const cfg = getConfig();
      const useLocalProfile = env.NODE_ENV !== "production" && Boolean(cfg.profile);
      return new STSClient({
        region,
        maxAttempts: MAX_AWS_SDK_ATTEMPTS,
        ...(credentials
          ? { credentials }
          : useLocalProfile
            ? { profile: cfg.profile }
            : {}),
      });
    },
    createEc2Client(region, credentials) {
      return new EC2Client({
        region,
        credentials,
        maxAttempts: MAX_AWS_SDK_ATTEMPTS,
      });
    },
    createRdsClient(region, credentials) {
      return new RDSClient({
        region,
        credentials,
        maxAttempts: MAX_AWS_SDK_ATTEMPTS,
      });
    },
    createS3Client(region, credentials) {
      return new S3Client({
        region,
        credentials,
        maxAttempts: MAX_AWS_SDK_ATTEMPTS,
      });
    },
    createCostExplorerClient(region, credentials) {
      return new CostExplorerClient({
        region,
        credentials,
        maxAttempts: MAX_AWS_SDK_ATTEMPTS,
      });
    },
    createCloudWatchClient(region, credentials) {
      return new CloudWatchClient({
        region,
        credentials,
        maxAttempts: MAX_AWS_SDK_ATTEMPTS,
      });
    },
  };
}

let activeClientFactoryOverride: AwsClientFactory | null = null;

/**
 * Test-only hook for injecting a mocked AwsClientFactory in NODE_ENV=test.
 */
export function setAwsClientFactoryForTesting(factory: AwsClientFactory): void {
  if (env.NODE_ENV !== "test") {
    throw new Error("Mock AWS client factory can only be configured in test mode");
  }
  activeClientFactoryOverride = factory;
}

export function resetAwsClientFactoryForTesting(): void {
  activeClientFactoryOverride = null;
}

export function getActiveAwsClientFactory(): AwsClientFactory {
  return activeClientFactoryOverride ?? createDefaultAwsClientFactory();
}
