import { GetMetricDataCommand } from "@aws-sdk/client-cloudwatch";
import { GetCostAndUsageCommand } from "@aws-sdk/client-cost-explorer";
import { DescribeInstancesCommand } from "@aws-sdk/client-ec2";
import { DescribeDBInstancesCommand } from "@aws-sdk/client-rds";
import { ListBucketsCommand } from "@aws-sdk/client-s3";
import { AssumeRoleCommand, GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import {
  createCloudConnectionSchema,
  updateCloudConnectionSchema,
} from "@infralens/shared";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { parseEnvConfig } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { AppError } from "../../src/errors/AppError.js";
import type {
  AwsClientFactory,
  AwsIntegrationRuntimeConfig,
} from "../../src/integrations/aws/awsClientFactory.js";
import {
  AWS_READ_ONLY_SESSION_POLICY,
  assumeCustomerReadOnlyRole,
  buildAwsReadOnlySessionPolicy,
  verifyCustomerRoleExternalIdPolicy,
} from "../../src/integrations/aws/awsCredentials.js";
import { AwsCloudProviderAdapter } from "../../src/integrations/aws/awsDiscovery.js";
import { fetchCloudWatchMetricsForResources } from "../../src/integrations/aws/cloudWatchService.js";
import {
  aggregateCostExplorerResults,
  computeCostExplorerWindows,
  fetchAwsCostExplorerSummary,
} from "../../src/integrations/aws/costExplorerService.js";
import { evaluateCloudWatchResourceHealth } from "../../src/integrations/aws/monitoringHealthEvaluator.js";
import {
  computeComparableDeltaPercent,
  computeSharePercent,
  formatScaledBigIntToDecimalString,
  parseDecimalToScaledBigInt,
} from "../../src/utils/decimalAmount.js";
import { generateCloudExternalId } from "../../src/models/cloudConnection.model.js";

const TEST_ACCOUNT_ID = "123456789012";
const ALLOWED_ROLE_ARN = `arn:aws:iam::${TEST_ACCOUNT_ID}:role/InfraLensReadOnlyRole`;

function buildRuntimeConfig(
  overrides: Partial<AwsIntegrationRuntimeConfig> = {},
): AwsIntegrationRuntimeConfig {
  return {
    enabled: true,
    mode: "assume_role",
    allowedRoleArns: [ALLOWED_ROLE_ARN],
    allowedAccountIds: [TEST_ACCOUNT_ID],
    defaultRegion: "ap-south-1",
    allowedRegions: ["ap-south-1", "us-east-1"],
    requestTimeoutMs: 5000,
    previewTtlMinutes: 15,
    costExplorerEnabled: false,
    cloudWatchEnabled: false,
    costExplorerRegion: "us-east-1",
    costCacheTtlMinutes: 360,
    metricsCacheTtlMinutes: 15,
    costMaxRequestsPerDay: 10,
    metricsMaxRequestsPerDay: 50,
    cpuWarningThresholdPercent: 70,
    cpuCriticalThresholdPercent: 90,
    ...overrides,
  };
}

describe("AWS Cloud Provider Adapter & Security Controls (mocked SDK)", () => {
  it("generates unique high-entropy external IDs per connection", () => {
    const first = generateCloudExternalId();
    const second = generateCloudExternalId();
    expect(first).toMatch(/^infralens-[0-9a-f]{40}$/);
    expect(second).toMatch(/^infralens-[0-9a-f]{40}$/);
    expect(first).not.toBe(second);
  });

  it("rejects AWS integration operations when disabled in config without calling STS", async () => {
    const stsSend = vi.fn();
    const factory: AwsClientFactory = {
      createStsClient: () => ({ send: stsSend }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
    };

    await expect(
      assumeCustomerReadOnlyRole(
        {
          connectionId: "65f1a2b3c4d5e6f7a8b9c001",
          ownerId: "65f1a2b3c4d5e6f7a8b9c999",
          provider: "AWS",
          accountId: TEST_ACCOUNT_ID,
          roleArn: ALLOWED_ROLE_ARN,
          externalId: generateCloudExternalId(),
          regions: ["ap-south-1"],
        },
        factory,
        buildRuntimeConfig({ enabled: false }),
      ),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: "AWS_INTEGRATION_DISABLED",
    });

    expect(stsSend).not.toHaveBeenCalled();
  });

  it("validates schemas and blocks unapproved role ARNs and account mismatches before calling STS", async () => {
    expect(
      createCloudConnectionSchema.safeParse({
        provider: "AWS",
        displayName: "Bad Role",
        regions: ["ap-south-1"],
        roleArn: "not-a-valid-arn",
      }).success,
    ).toBe(false);

    expect(
      updateCloudConnectionSchema.safeParse({
        roleArn: ALLOWED_ROLE_ARN,
        accountId: "999999999999",
      }).success,
    ).toBe(false);

    const stsSend = vi.fn();
    const factory: AwsClientFactory = {
      createStsClient: () => ({ send: stsSend }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
    };

    // Unapproved Role ARN rejected pre-STS
    await expect(
      assumeCustomerReadOnlyRole(
        {
          connectionId: "65f1a2b3c4d5e6f7a8b9c001",
          ownerId: "65f1a2b3c4d5e6f7a8b9c999",
          provider: "AWS",
          roleArn: `arn:aws:iam::${TEST_ACCOUNT_ID}:role/OtherUnapprovedRole`,
          externalId: generateCloudExternalId(),
          regions: ["ap-south-1"],
        },
        factory,
        buildRuntimeConfig(),
      ),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "AWS_ROLE_NOT_ALLOWED",
    });

    // Account mismatch detected before STS
    await expect(
      assumeCustomerReadOnlyRole(
        {
          connectionId: "65f1a2b3c4d5e6f7a8b9c001",
          ownerId: "65f1a2b3c4d5e6f7a8b9c999",
          provider: "AWS",
          accountId: "210987654321",
          roleArn: ALLOWED_ROLE_ARN,
          externalId: generateCloudExternalId(),
          regions: ["ap-south-1"],
        },
        factory,
        buildRuntimeConfig(),
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "AWS_ACCOUNT_MISMATCH",
    });

    expect(stsSend).not.toHaveBeenCalled();
  });

  it("maps STS AccessDenied without falling back to source identity and verifies mismatched assumed identity", async () => {
    const externalId = generateCloudExternalId();
    const baseStsSend = vi.fn().mockRejectedValue(
      Object.assign(new Error("AccessDenied"), {
        name: "AccessDeniedException",
        $metadata: { httpStatusCode: 403 },
      }),
    );
    const scopedStsSend = vi.fn();

    const factory: AwsClientFactory = {
      createStsClient: (_region, creds) =>
        ({ send: creds ? scopedStsSend : baseStsSend }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
    };

    await expect(
      assumeCustomerReadOnlyRole(
        {
          connectionId: "65f1a2b3c4d5e6f7a8b9c001",
          ownerId: "65f1a2b3c4d5e6f7a8b9c999",
          provider: "AWS",
          roleArn: ALLOWED_ROLE_ARN,
          externalId,
          regions: ["ap-south-1"],
        },
        factory,
        buildRuntimeConfig(),
      ),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "AWS_ACCESS_DENIED",
    });

    // No silent fallback to source identity GetCallerIdentity when AssumeRole fails
    expect(baseStsSend).toHaveBeenCalledTimes(1);
    expect(scopedStsSend).not.toHaveBeenCalled();

    // Verify account mismatch returned by GetCallerIdentity triggers explicit error
    const assumeOkSend = vi.fn().mockResolvedValue({
      Credentials: {
        AccessKeyId: "ASIAIOSFODNN7EXAMPLE",
        SecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        SessionToken: "IQoJb3JpZ2luX2VjECa...",
      },
      AssumedRoleUser: { Arn: ALLOWED_ROLE_ARN },
    });
    const wrongAccountIdentitySend = vi.fn().mockResolvedValue({
      Account: "999988887777",
    });

    const mismatchFactory: AwsClientFactory = {
      createStsClient: (_region, creds) =>
        ({ send: creds ? wrongAccountIdentitySend : assumeOkSend }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
    };

    await expect(
      assumeCustomerReadOnlyRole(
        {
          connectionId: "65f1a2b3c4d5e6f7a8b9c001",
          ownerId: "65f1a2b3c4d5e6f7a8b9c999",
          provider: "AWS",
          roleArn: ALLOWED_ROLE_ARN,
          externalId,
          regions: ["ap-south-1"],
        },
        mismatchFactory,
        buildRuntimeConfig(),
      ),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "AWS_ACCOUNT_MISMATCH",
    });
  });

  it("handles EC2/RDS/S3 pagination, excludes terminated EC2 instances, handles partial AccessDenied, and initializes UNKNOWN status", async () => {
    const externalId = generateCloudExternalId();

    const stsBaseSend = vi.fn().mockImplementation(async (cmd: unknown) => {
      expect(cmd).toBeInstanceOf(AssumeRoleCommand);
      return {
        Credentials: {
          AccessKeyId: "ASIAIOSFODNN7EXAMPLE",
          SecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
          SessionToken: "mock-session-token",
        },
      };
    });

    const stsScopedSend = vi.fn().mockImplementation(async (cmd: unknown) => {
      expect(cmd).toBeInstanceOf(GetCallerIdentityCommand);
      return { Account: TEST_ACCOUNT_ID };
    });

    const ec2Send = vi.fn().mockImplementation(async (cmd: DescribeInstancesCommand) => {
      if (!cmd.input.NextToken) {
        return {
          NextToken: "ec2-page-2",
          Reservations: [
            {
              Instances: [
                {
                  InstanceId: "i-01111111111111111",
                  InstanceType: "t3.small",
                  State: { Name: "running" },
                  Placement: { AvailabilityZone: "ap-south-1a" },
                  Tags: [{ Key: "Name", Value: "checkout-api-ec2" }],
                },
                {
                  InstanceId: "i-09999999999999999",
                  InstanceType: "t3.micro",
                  State: { Name: "terminated" },
                  Placement: { AvailabilityZone: "ap-south-1b" },
                },
              ],
            },
          ],
        };
      }
      return {
        Reservations: [
          {
            Instances: [
              {
                InstanceId: "i-02222222222222222",
                InstanceType: "t3.medium",
                State: { Name: "stopped" },
                Placement: { AvailabilityZone: "ap-south-1b" },
              },
            ],
          },
        ],
      };
    });

    const rdsSend = vi
      .fn()
      .mockImplementation(async (cmd: DescribeDBInstancesCommand) => {
        if (!cmd.input.Marker) {
          return {
            Marker: "rds-page-2",
            DBInstances: [
              {
                DBInstanceIdentifier: "orders-db-1",
                DBInstanceArn: `arn:aws:rds:ap-south-1:${TEST_ACCOUNT_ID}:db:orders-db-1`,
                Engine: "postgres",
                DBInstanceClass: "db.t4g.medium",
                DBInstanceStatus: "available",
                AvailabilityZone: "ap-south-1a",
                MultiAZ: true,
              },
            ],
          };
        }
        throw Object.assign(new Error("AccessDeniedException"), {
          name: "AccessDeniedException",
          $metadata: { httpStatusCode: 403 },
        });
      });

    const s3Send = vi.fn().mockImplementation(async (cmd: ListBucketsCommand) => {
      if (!cmd.input.ContinuationToken) {
        return {
          ContinuationToken: "s3-page-2",
          Buckets: [
            {
              Name: "infralens-audit-bucket",
              BucketRegion: "ap-south-1",
              CreationDate: new Date("2025-05-01T00:00:00.000Z"),
            },
            {
              Name: "us-east-only-bucket",
              BucketRegion: "us-east-1",
            },
          ],
        };
      }
      return {
        Buckets: [
          {
            Name: "infralens-artifacts-ap",
            BucketRegion: "ap-south-1",
          },
        ],
      };
    });

    const factory: AwsClientFactory = {
      createStsClient: (_region, creds) =>
        ({ send: creds ? stsScopedSend : stsBaseSend }) as never,
      createEc2Client: () => ({ send: ec2Send }) as never,
      createRdsClient: () => ({ send: rdsSend }) as never,
      createS3Client: () => ({ send: s3Send }) as never,
    };

    const adapter = new AwsCloudProviderAdapter(factory, () => buildRuntimeConfig());
    const result = await adapter.discoverResources(
      {
        connectionId: "65f1a2b3c4d5e6f7a8b9c001",
        ownerId: "65f1a2b3c4d5e6f7a8b9c999",
        provider: "AWS",
        roleArn: ALLOWED_ROLE_ARN,
        externalId,
        regions: ["ap-south-1"],
      },
      ["ap-south-1"],
    );

    expect(result.verifiedAccountId).toBe(TEST_ACCOUNT_ID);
    expect(result.partialFailure).toBe(true);
    expect(result.complete).toBe(false);

    // 2 EC2 (terminated excluded) + 2 S3 in ap-south-1 (us-east-1 bucket filtered out)
    const names = result.resources.map((r) => r.name);
    expect(names).toContain("checkout-api-ec2");
    expect(names).toContain("i-02222222222222222");
    expect(names).not.toContain("i-09999999999999999");
    expect(names).toContain("infralens-audit-bucket");
    expect(names).toContain("infralens-artifacts-ap");
    expect(names).not.toContain("us-east-only-bucket");

    for (const item of result.resources) {
      expect(item.status).toBe("UNKNOWN");
      expect(item.costEstimateSet).toBe(false);
      expect(item.monthlyCostUsd).toBe("0.00");
    }

    const rdsCheck = result.serviceChecks.find((c) => c.service === "RDS");
    expect(rdsCheck?.status).toBe("ACCESS_DENIED");
    expect(ec2Send).toHaveBeenCalledTimes(2);
    expect(s3Send).toHaveBeenCalledTimes(2);
  });

  it("redacts temporary AWS credentials and session tokens from Pino structured logs", () => {
    const stream = new PassThrough();
    const chunks: string[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk.toString("utf8")));

    const testLogger = createLogger(stream);
    testLogger.level = "info";

    testLogger.info(
      {
        accessKeyId: "ASIAIOSFODNN7EXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        sessionToken: "AQoDYXdzEJr...",
        Credentials: {
          SecretAccessKey: "should-never-appear",
          SessionToken: "should-never-appear",
        },
      },
      "Test credential redaction",
    );

    const output = chunks.join("");
    expect(output).toContain("[REDACTED]");
    expect(output).not.toContain("ASIAIOSFODNN7EXAMPLE");
    expect(output).not.toContain("wJalrXUtnFEMI");
    expect(output).not.toContain("AQoDYXdzEJr");
    expect(output).not.toContain("should-never-appear");
    expect(new AppError("safe", 400, "VALIDATION_ERROR").code).toBe("VALIDATION_ERROR");
  });

  it("enforces startup and runtime authentication mode boundaries, commercial partition, and least-privilege session policies", async () => {
    const baseRawEnv = {
      MONGODB_URI: "mongodb://127.0.0.1:27017/infralens_test",
      MONGODB_DB_NAME: "infralens_test",
      JWT_SECRET: "a".repeat(32),
      AWS_INTEGRATION_ALLOWED_ROLE_ARNS: ALLOWED_ROLE_ARN,
      AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS: TEST_ACCOUNT_ID,
    };

    // Unsafe configurations fail startup validation cleanly
    expect(() =>
      parseEnvConfig({
        ...baseRawEnv,
        NODE_ENV: "production",
        AWS_INTEGRATION_ENABLED: "true",
        AWS_INTEGRATION_MODE: "default_chain",
      }),
    ).toThrow("Environment validation failed");

    expect(() =>
      parseEnvConfig({
        ...baseRawEnv,
        NODE_ENV: "production",
        AWS_INTEGRATION_ENABLED: "true",
        AWS_INTEGRATION_MODE: "assume_role",
        AWS_PROFILE: "local-dev",
      }),
    ).toThrow("Environment validation failed");

    expect(() =>
      parseEnvConfig({
        ...baseRawEnv,
        NODE_ENV: "development",
        AWS_INTEGRATION_ENABLED: "true",
        AWS_INTEGRATION_MODE: "assume_role",
        AWS_INTEGRATION_ALLOWED_ROLE_ARNS: "",
        AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS: "",
      }),
    ).toThrow("Environment validation failed");

    const parsedProd = parseEnvConfig({
      ...baseRawEnv,
      NODE_ENV: "production",
      AWS_INTEGRATION_ENABLED: "true",
      AWS_INTEGRATION_MODE: "assume_role",
    });
    expect(parsedProd.AWS_INTEGRATION_MODE).toBe("assume_role");

    // Non-commercial partitions (aws-us-gov / aws-cn) are rejected pre-STS
    expect(
      createCloudConnectionSchema.safeParse({
        provider: "AWS",
        displayName: "GovCloud Role",
        regions: ["ap-south-1"],
        roleArn: `arn:aws-us-gov:iam::${TEST_ACCOUNT_ID}:role/GovRole`,
      }).success,
    ).toBe(false);

    const stsSend = vi.fn();
    const factory: AwsClientFactory = {
      createStsClient: () => ({ send: stsSend }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
    };

    await expect(
      assumeCustomerReadOnlyRole(
        {
          connectionId: "65f1a2b3c4d5e6f7a8b9c001",
          ownerId: "65f1a2b3c4d5e6f7a8b9c999",
          provider: "AWS",
          roleArn: `arn:aws-cn:iam::${TEST_ACCOUNT_ID}:role/ChinaRole`,
          externalId: generateCloudExternalId(),
          regions: ["ap-south-1"],
        },
        factory,
        buildRuntimeConfig(),
      ),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });

    // Runtime rejects default_chain mode even if config object was mutated
    await expect(
      assumeCustomerReadOnlyRole(
        {
          connectionId: "65f1a2b3c4d5e6f7a8b9c001",
          ownerId: "65f1a2b3c4d5e6f7a8b9c999",
          provider: "AWS",
          roleArn: ALLOWED_ROLE_ARN,
          externalId: generateCloudExternalId(),
          regions: ["ap-south-1"],
        },
        factory,
        buildRuntimeConfig({ mode: "default_chain" }),
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "AWS_INTEGRATION_MODE_UNSAFE" });

    expect(stsSend).not.toHaveBeenCalled();
  });

  it("verifies ExternalId trust policy on onboarding (accepts valid, rejects missing & wrong without Tags, distinguishes throttling/network)", async () => {
    const externalId = generateCloudExternalId();
    const capturedInputs: AssumeRoleCommand["input"][] = [];

    const makeAssumeResponse = () => ({
      Credentials: {
        AccessKeyId: "ASIAIOSFODNN7EXAMPLE",
        SecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        SessionToken: "mock-session-token",
      },
      AssumedRoleUser: { Arn: ALLOWED_ROLE_ARN },
    });

    // Case 1: Well-configured role accepts ONLY exact ExternalId and rejects missing/wrong with AccessDenied
    const secureBaseSts = vi.fn().mockImplementation(async (cmd: AssumeRoleCommand) => {
      capturedInputs.push(cmd.input);
      if (cmd.input.ExternalId === externalId) {
        return makeAssumeResponse();
      }
      throw Object.assign(new Error("AccessDenied"), {
        name: "AccessDenied",
        $metadata: { httpStatusCode: 403 },
      });
    });
    const scopedIdentity = vi.fn().mockResolvedValue({ Account: TEST_ACCOUNT_ID });
    const secureFactory: AwsClientFactory = {
      createStsClient: (_region, creds) =>
        ({ send: creds ? scopedIdentity : secureBaseSts }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
    };

    const session = await verifyCustomerRoleExternalIdPolicy(
      {
        connectionId: "65f1a2b3c4d5e6f7a8b9c001",
        ownerId: "65f1a2b3c4d5e6f7a8b9c999",
        provider: "AWS",
        roleArn: ALLOWED_ROLE_ARN,
        externalId,
        regions: ["ap-south-1"],
      },
      secureFactory,
      buildRuntimeConfig(),
    );

    expect(session.verifiedAccountId).toBe(TEST_ACCOUNT_ID);
    expect(secureBaseSts).toHaveBeenCalledTimes(3);
    expect(capturedInputs[0]?.Policy).toBe(AWS_READ_ONLY_SESSION_POLICY);
    expect(capturedInputs[0]?.Tags).toBeUndefined();
    expect(capturedInputs[0]?.TransitiveTagKeys).toBeUndefined();
    expect(capturedInputs[1]?.ExternalId).toBeUndefined();
    expect(capturedInputs[2]?.ExternalId).toBeTruthy();
    expect(capturedInputs[2]?.ExternalId).not.toBe(externalId);

    // Case 2: Misconfigured role accepts AssumeRole WITHOUT ExternalId -> reject onboarding & discard creds
    const leakyBaseSts = vi.fn().mockResolvedValue(makeAssumeResponse());
    const leakyFactory: AwsClientFactory = {
      createStsClient: (_region, creds) =>
        ({ send: creds ? scopedIdentity : leakyBaseSts }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
    };

    await expect(
      verifyCustomerRoleExternalIdPolicy(
        {
          connectionId: "65f1a2b3c4d5e6f7a8b9c001",
          ownerId: "65f1a2b3c4d5e6f7a8b9c999",
          provider: "AWS",
          roleArn: ALLOWED_ROLE_ARN,
          externalId,
          regions: ["ap-south-1"],
        },
        leakyFactory,
        buildRuntimeConfig(),
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "AWS_EXTERNAL_ID_NOT_ENFORCED" });

    // Case 3: Throttling during negative ExternalId probe fails verification explicitly as throttling (NOT auth pass!)
    const throttledBaseSts = vi
      .fn()
      .mockImplementation(async (cmd: AssumeRoleCommand) => {
        if (cmd.input.ExternalId === externalId) {
          return makeAssumeResponse();
        }
        throw Object.assign(new Error("Rate exceeded"), {
          name: "ThrottlingException",
          $metadata: { httpStatusCode: 429 },
        });
      });
    const throttledFactory: AwsClientFactory = {
      createStsClient: (_region, creds) =>
        ({ send: creds ? scopedIdentity : throttledBaseSts }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
    };

    await expect(
      verifyCustomerRoleExternalIdPolicy(
        {
          connectionId: "65f1a2b3c4d5e6f7a8b9c001",
          ownerId: "65f1a2b3c4d5e6f7a8b9c999",
          provider: "AWS",
          roleArn: ALLOWED_ROLE_ARN,
          externalId,
          regions: ["ap-south-1"],
        },
        throttledFactory,
        buildRuntimeConfig(),
      ),
    ).rejects.toMatchObject({ statusCode: 429, code: "AWS_THROTTLED" });
  });

  it("never marks imported resources STALE when their region is removed from config or their service check failed", async () => {
    const externalId = generateCloudExternalId();
    const stsBase = vi.fn().mockResolvedValue({
      Credentials: {
        AccessKeyId: "ASIAIOSFODNN7EXAMPLE",
        SecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        SessionToken: "mock-token",
      },
    });
    const stsScoped = vi.fn().mockResolvedValue({ Account: TEST_ACCOUNT_ID });
    const ec2Send = vi.fn().mockResolvedValue({ Reservations: [] });
    const rdsSend = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("TimeoutError"), { name: "TimeoutError" }),
      );
    const s3Send = vi.fn().mockResolvedValue({ Buckets: [] });

    const factory: AwsClientFactory = {
      createStsClient: (_r, c) => ({ send: c ? stsScoped : stsBase }) as never,
      createEc2Client: () => ({ send: ec2Send }) as never,
      createRdsClient: () => ({ send: rdsSend }) as never,
      createS3Client: () => ({ send: s3Send }) as never,
    };

    const adapter = new AwsCloudProviderAdapter(factory, () => buildRuntimeConfig());
    const diff = await adapter.synchronizeResources(
      {
        connectionId: "65f1a2b3c4d5e6f7a8b9c001",
        ownerId: "65f1a2b3c4d5e6f7a8b9c999",
        provider: "AWS",
        roleArn: ALLOWED_ROLE_ARN,
        externalId,
        // Note: us-east-1 was removed from configured regions!
        regions: ["ap-south-1"],
      },
      [
        {
          id: "res-ap-ec2-missing",
          type: "EC2",
          region: "ap-south-1",
          cloudAccountId: TEST_ACCOUNT_ID,
          cloudScope: "ap-south-1",
          externalResourceId: "i-missing-ap",
        },
        {
          id: "res-ap-rds-timedout",
          type: "RDS",
          region: "ap-south-1",
          cloudAccountId: TEST_ACCOUNT_ID,
          cloudScope: "ap-south-1",
          externalResourceId: "db-timedout-ap",
        },
        {
          id: "res-us-ec2-removed-region",
          type: "EC2",
          region: "us-east-1",
          cloudAccountId: TEST_ACCOUNT_ID,
          cloudScope: "us-east-1",
          externalResourceId: "i-removed-us",
        },
      ],
    );

    // Overall sync had partial failure (RDS timed out), and us-east-1 was not checked
    expect(diff.discovery.complete).toBe(false);
    // res-us-ec2-removed-region is NEVER included in missingResourceIds!
    expect(diff.missingResourceIds).not.toContain("res-us-ec2-removed-region");
    // res-ap-rds-timedout failed its check so NEVER marked missing!
    expect(diff.missingResourceIds).not.toContain("res-ap-rds-timedout");
  });

  it("scopes STS session policies dynamically and handles Cost Explorer UTC windows, decimal precision, credits, currencies, and pagination", async () => {
    const basePolicy = JSON.parse(
      buildAwsReadOnlySessionPolicy({
        costExplorerEnabled: false,
        cloudWatchEnabled: false,
      }),
    ) as { Statement: Array<{ Action: string[] }> };
    expect(basePolicy.Statement[0]?.Action).toEqual([
      "ec2:DescribeInstances",
      "rds:DescribeDBInstances",
      "s3:ListAllMyBuckets",
    ]);

    const fullPolicy = JSON.parse(
      buildAwsReadOnlySessionPolicy({
        costExplorerEnabled: true,
        cloudWatchEnabled: true,
      }),
    ) as { Statement: Array<{ Action: string[] }> };
    expect(fullPolicy.Statement[0]?.Action).toEqual([
      "ec2:DescribeInstances",
      "rds:DescribeDBInstances",
      "s3:ListAllMyBuckets",
      "ce:GetCostAndUsage",
      "cloudwatch:GetMetricData",
    ]);

    // UTC boundaries: Jan 1 year transition, leap-year Feb 29, non-leap Feb 28
    expect(computeCostExplorerWindows(new Date("2026-01-01T08:00:00Z"))).toMatchObject({
      currentMonthStart: "2026-01-01",
      currentMonthEndExclusive: "2026-01-02",
      previousMonthStart: "2025-12-01",
      previousMonthEndExclusive: "2026-01-01",
      comparablePeriodEndExclusive: "2025-12-02",
    });
    expect(computeCostExplorerWindows(new Date("2024-03-31T10:00:00Z"))).toMatchObject({
      previousMonthStart: "2024-02-01",
      comparablePeriodEndExclusive: "2024-03-01", // 29 days in 2024 leap Feb
    });
    expect(computeCostExplorerWindows(new Date("2025-03-31T10:00:00Z"))).toMatchObject({
      previousMonthStart: "2025-02-01",
      comparablePeriodEndExclusive: "2025-03-01", // 28 days in 2025 non-leap Feb
    });

    const windows = computeCostExplorerWindows(new Date("2026-03-10T12:00:00Z"));

    // Decimal precision, negative credit, zero prev comparable denominator => null %, and pagination
    const stsBase = vi.fn().mockResolvedValue({
      Credentials: {
        AccessKeyId: "ASIAIOSFODNN7EXAMPLE",
        SecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        SessionToken: "mock-token",
      },
    });
    const stsScoped = vi.fn().mockResolvedValue({ Account: TEST_ACCOUNT_ID });
    let capturedCeRegion = "";
    const ceSend = vi.fn().mockImplementation(async (cmd: GetCostAndUsageCommand) => {
      expect(cmd.input.Filter).toEqual({
        Dimensions: { Key: "LINKED_ACCOUNT", Values: [TEST_ACCOUNT_ID] },
      });
      if (!cmd.input.NextPageToken) {
        return {
          NextPageToken: "page-2",
          ResultsByTime: [
            {
              TimePeriod: { Start: "2026-03-01", End: "2026-03-02" },
              Estimated: true,
              Groups: [
                {
                  Keys: ["Amazon Simple Storage Service"],
                  Metrics: { UnblendedCost: { Amount: "1.2345", Unit: "USD" } },
                },
                {
                  Keys: ["Amazon EC2"],
                  Metrics: { UnblendedCost: { Amount: "0.0000", Unit: "USD" } },
                },
              ],
            },
          ],
        };
      }
      return {
        ResultsByTime: [
          {
            TimePeriod: { Start: "2026-03-02", End: "2026-03-03" },
            Estimated: false,
            Groups: [
              {
                Keys: ["Amazon Simple Storage Service"],
                Metrics: { UnblendedCost: { Amount: "-0.2345", Unit: "USD" } },
              },
            ],
          },
          {
            TimePeriod: { Start: "2026-02-20", End: "2026-02-21" },
            Estimated: false,
            Total: { UnblendedCost: { Amount: "5.00", Unit: "USD" } },
          },
        ],
      };
    });

    const factory: AwsClientFactory = {
      createStsClient: (_r, c) => ({ send: c ? stsScoped : stsBase }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
      createCostExplorerClient: (region) => {
        capturedCeRegion = region;
        return { send: ceSend } as never;
      },
    };

    const onReq = vi.fn().mockResolvedValue(undefined);
    const ceResult = await fetchAwsCostExplorerSummary({
      target: {
        connectionId: "65f1a2b3c4d5e6f7a8b9c001",
        ownerId: "65f1a2b3c4d5e6f7a8b9c999",
        provider: "AWS",
        roleArn: ALLOWED_ROLE_ARN,
        externalId: generateCloudExternalId(),
        regions: ["ap-south-1"],
      },
      config: buildRuntimeConfig({ costExplorerEnabled: true }),
      clientFactory: factory,
      now: new Date("2026-03-10T12:00:00Z"),
      onBeforeApiRequest: onReq,
    });

    expect(capturedCeRegion).toBe("us-east-1");
    expect(onReq).toHaveBeenCalledTimes(2); // Both paginated pages billed/counted!
    expect(ceResult.awsRequestsConsumed).toBe(2);
    expect(ceResult.currentMonthToDateAmount).toBe("1.00");
    expect(ceResult.previousMonthTotalAmount).toBe("5.00");
    expect(ceResult.previousComparableAmount).toBeNull(); // Only 2026-02-20 existed (after comparable window 02-01..02-11)
    expect(ceResult.comparableDeltaAmount).toBeNull();
    expect(ceResult.comparableDeltaPercent).toBeNull(); // Missing comparable period never yields -100% or Infinity!
    expect(ceResult.estimated).toBe(true);
    expect(ceResult.multiCurrencyDetected).toBe(false);

    // Mixed currencies never summed silently
    const mixed = aggregateCostExplorerResults({
      windows,
      metric: "UnblendedCost",
      region: "us-east-1",
      cacheKey: "test-mixed",
      awsRequestsConsumed: 1,
      resultsByTime: [
        {
          TimePeriod: { Start: "2026-03-01", End: "2026-03-02" },
          Groups: [
            {
              Keys: ["Service A"],
              Metrics: { UnblendedCost: { Amount: "10.00", Unit: "USD" } },
            },
            {
              Keys: ["Service B"],
              Metrics: { UnblendedCost: { Amount: "5.00", Unit: "EUR" } },
            },
          ],
        },
      ],
    });
    expect(mixed.multiCurrencyDetected).toBe(true);
    expect(mixed.currentMonthToDateAmount).toBeNull();
    expect(mixed.currenciesFound).toEqual(["EUR", "USD"]);
  });

  it("normalizes rounded negative zero to 0.00, omits percentage spikes below $0.01/negative baselines, preserves credits, and counts billed services accurately", () => {
    // Tiny negative scientific/sub-threshold residuals never format as "-0.00" or "-0.0000"
    expect(
      formatScaledBigIntToDecimalString(parseDecimalToScaledBigInt("-0.00000038")),
    ).toBe("0.00");
    expect(formatScaledBigIntToDecimalString(parseDecimalToScaledBigInt("-1.2e-7"))).toBe(
      "0.00",
    );
    expect(formatScaledBigIntToDecimalString(0n)).toBe("0.00");

    // Legitimate negative costs and sub-cent credits preserve negative sign & precision
    expect(formatScaledBigIntToDecimalString(parseDecimalToScaledBigInt("-12.45"))).toBe(
      "-12.45",
    );
    expect(formatScaledBigIntToDecimalString(parseDecimalToScaledBigInt("-0.0025"))).toBe(
      "-0.0025",
    );

    // Zero, negative, or sub-$0.01 baselines return null (no -86.8%, Infinity, or NaN)
    expect(computeComparableDeltaPercent(-5n, -38n)).toBeNull();
    expect(computeComparableDeltaPercent(5_000_000n, 0n)).toBeNull();
    expect(computeComparableDeltaPercent(5_000_000n, -1_000_000_000n)).toBeNull();
    expect(computeComparableDeltaPercent(50_000_000n, 999_999n)).toBeNull();
    expect(computeComparableDeltaPercent(150_000_000n, 100_000_000n)).toBe(50);

    // Share % returns null when total < $0.01 or part is a negative credit
    expect(computeSharePercent(-500_000_000n, 1_000_000_000n)).toBeNull();
    expect(computeSharePercent(50n, 100n)).toBeNull();

    const windows = computeCostExplorerWindows(new Date("2026-12-19T11:00:00Z"));

    // Real sandbox scenario: AWS returns sub-cent negative residuals across both months + $0.00 services
    const freeTierResidualSummary = aggregateCostExplorerResults({
      windows,
      metric: "UnblendedCost",
      region: "us-east-1",
      cacheKey: "sandbox-zero",
      awsRequestsConsumed: 1,
      resultsByTime: [
        {
          TimePeriod: { Start: "2026-11-05", End: "2026-11-06" },
          Estimated: false,
          Groups: [
            {
              Keys: ["Amazon Simple Storage Service"],
              Metrics: { UnblendedCost: { Amount: "-0.00000038", Unit: "USD" } },
            },
          ],
        },
        {
          TimePeriod: { Start: "2026-12-15", End: "2026-12-16" },
          Estimated: true,
          Groups: [
            {
              Keys: ["Amazon Simple Storage Service"],
              Metrics: { UnblendedCost: { Amount: "-0.00000005", Unit: "USD" } },
            },
            {
              Keys: ["AWS Key Management Service"],
              Metrics: { UnblendedCost: { Amount: "0.00000000", Unit: "USD" } },
            },
          ],
        },
      ],
    });

    expect(freeTierResidualSummary.currentMonthToDateAmount).toBe("0.00");
    expect(freeTierResidualSummary.previousMonthTotalAmount).toBe("0.00");
    expect(freeTierResidualSummary.previousComparableAmount).toBe("0.00");
    expect(freeTierResidualSummary.comparableDeltaAmount).toBe("0.00");
    expect(freeTierResidualSummary.comparableDeltaPercent).toBeNull();
    expect(freeTierResidualSummary.billedServicesCount).toBe(0);
    expect(freeTierResidualSummary.serviceBreakdown).toHaveLength(2);
    expect(freeTierResidualSummary.emptyData).toBe(false);
    expect(freeTierResidualSummary.dailyTrend[0]?.amount).toBe("0.00");

    // Legitimate negative credit + positive charge preserves both services & exact net
    const creditSummary = aggregateCostExplorerResults({
      windows,
      metric: "UnblendedCost",
      region: "us-east-1",
      cacheKey: "credits-test",
      awsRequestsConsumed: 1,
      resultsByTime: [
        {
          TimePeriod: { Start: "2026-12-18", End: "2026-12-19" },
          Estimated: false,
          Groups: [
            {
              Keys: ["Amazon RDS"],
              Metrics: { UnblendedCost: { Amount: "15.00", Unit: "USD" } },
            },
            {
              Keys: ["AWS Promotional Credit"],
              Metrics: { UnblendedCost: { Amount: "-5.00", Unit: "USD" } },
            },
          ],
        },
      ],
    });

    expect(creditSummary.currentMonthToDateAmount).toBe("10.00");
    expect(creditSummary.billedServicesCount).toBe(2);
    const creditRow = creditSummary.serviceBreakdown.find(
      (s) => s.service === "AWS Promotional Credit",
    );
    expect(creditRow).toMatchObject({
      amount: "-5.00",
      sharePercent: null,
    });
  });

  it("tracks current, previous month, and comparable period metric availability independently without false $0.00 or -100%", () => {
    const windows = computeCostExplorerWindows(new Date("2026-12-19T11:00:00Z"));

    // 1. Previous month ONLY (even inside comparable days) with missing current month -> NEVER $0.00 MTD or -100%!
    const prevOnly = aggregateCostExplorerResults({
      windows,
      metric: "UnblendedCost",
      region: "us-east-1",
      cacheKey: "prev-only",
      awsRequestsConsumed: 1,
      resultsByTime: [
        {
          TimePeriod: { Start: "2026-11-10", End: "2026-11-11" },
          Estimated: false,
          Groups: [
            {
              Keys: ["Amazon EC2"],
              Metrics: { UnblendedCost: { Amount: "18.50", Unit: "USD" } },
            },
          ],
        },
      ],
    });
    expect(prevOnly.emptyData).toBe(false);
    expect(prevOnly.currentMonthToDateAmount).toBeNull();
    expect(prevOnly.previousMonthTotalAmount).toBe("18.50");
    expect(prevOnly.previousComparableAmount).toBe("18.50");
    expect(prevOnly.comparableDeltaAmount).toBeNull();
    expect(prevOnly.comparableDeltaPercent).toBeNull();

    // 2. Current month ONLY with missing previous month -> previous fields remain null
    const currOnly = aggregateCostExplorerResults({
      windows,
      metric: "UnblendedCost",
      region: "us-east-1",
      cacheKey: "curr-only",
      awsRequestsConsumed: 1,
      resultsByTime: [
        {
          TimePeriod: { Start: "2026-12-10", End: "2026-12-11" },
          Estimated: true,
          Groups: [
            {
              Keys: ["Amazon RDS"],
              Metrics: { UnblendedCost: { Amount: "24.60", Unit: "USD" } },
            },
          ],
        },
      ],
    });
    expect(currOnly.emptyData).toBe(false);
    expect(currOnly.currentMonthToDateAmount).toBe("24.60");
    expect(currOnly.previousMonthTotalAmount).toBeNull();
    expect(currOnly.previousComparableAmount).toBeNull();
    expect(currOnly.comparableDeltaAmount).toBeNull();
    expect(currOnly.comparableDeltaPercent).toBeNull();

    // 3. Completely empty AWS response -> all amounts null & emptyData true
    const emptyResp = aggregateCostExplorerResults({
      windows,
      metric: "UnblendedCost",
      region: "us-east-1",
      cacheKey: "empty-ce",
      awsRequestsConsumed: 1,
      resultsByTime: [],
    });
    expect(emptyResp.emptyData).toBe(true);
    expect(emptyResp.currentMonthToDateAmount).toBeNull();
    expect(emptyResp.previousMonthTotalAmount).toBeNull();
    expect(emptyResp.previousComparableAmount).toBeNull();
    expect(emptyResp.comparableDeltaAmount).toBeNull();
    expect(emptyResp.comparableDeltaPercent).toBeNull();

    // 4. Genuine explicit zero expenditure across both periods -> preserves "0.00" amounts while omitting %
    const explicitZero = aggregateCostExplorerResults({
      windows,
      metric: "UnblendedCost",
      region: "us-east-1",
      cacheKey: "explicit-zero",
      awsRequestsConsumed: 1,
      resultsByTime: [
        {
          TimePeriod: { Start: "2026-11-05", End: "2026-11-06" },
          Total: { UnblendedCost: { Amount: "0.00", Unit: "USD" } },
        },
        {
          TimePeriod: { Start: "2026-12-05", End: "2026-12-06" },
          Total: { UnblendedCost: { Amount: "0.00", Unit: "USD" } },
        },
      ],
    });
    expect(explicitZero.emptyData).toBe(false);
    expect(explicitZero.currentMonthToDateAmount).toBe("0.00");
    expect(explicitZero.previousMonthTotalAmount).toBe("0.00");
    expect(explicitZero.previousComparableAmount).toBe("0.00");
    expect(explicitZero.comparableDeltaAmount).toBe("0.00");
    expect(explicitZero.comparableDeltaPercent).toBeNull();

    // 5. Missing comparable period (prev month data only after day 19) -> prevMonth present, comparable null
    const missingComparable = aggregateCostExplorerResults({
      windows,
      metric: "UnblendedCost",
      region: "us-east-1",
      cacheKey: "missing-comp",
      awsRequestsConsumed: 1,
      resultsByTime: [
        {
          TimePeriod: { Start: "2026-11-25", End: "2026-11-26" },
          Total: { UnblendedCost: { Amount: "14.00", Unit: "USD" } },
        },
        {
          TimePeriod: { Start: "2026-12-10", End: "2026-12-11" },
          Total: { UnblendedCost: { Amount: "7.00", Unit: "USD" } },
        },
      ],
    });
    expect(missingComparable.currentMonthToDateAmount).toBe("7.00");
    expect(missingComparable.previousMonthTotalAmount).toBe("14.00");
    expect(missingComparable.previousComparableAmount).toBeNull();
    expect(missingComparable.comparableDeltaAmount).toBeNull();
    expect(missingComparable.comparableDeltaPercent).toBeNull();

    // 6. Existing valid comparisons work cleanly
    const validComparison = aggregateCostExplorerResults({
      windows,
      metric: "UnblendedCost",
      region: "us-east-1",
      cacheKey: "valid-comp",
      awsRequestsConsumed: 1,
      resultsByTime: [
        {
          TimePeriod: { Start: "2026-11-10", End: "2026-11-11" },
          Total: { UnblendedCost: { Amount: "10.00", Unit: "USD" } },
        },
        {
          TimePeriod: { Start: "2026-12-10", End: "2026-12-11" },
          Total: { UnblendedCost: { Amount: "15.00", Unit: "USD" } },
        },
      ],
    });
    expect(validComparison.currentMonthToDateAmount).toBe("15.00");
    expect(validComparison.previousComparableAmount).toBe("10.00");
    expect(validComparison.comparableDeltaAmount).toBe("5.00");
    expect(validComparison.comparableDeltaPercent).toBe(50);
  });

  it("handles CloudWatch EC2/RDS/S3 metric retrieval, unit conversions, missing vs zero distinction, and sustained health thresholds", async () => {
    const stsBase = vi.fn().mockResolvedValue({
      Credentials: {
        AccessKeyId: "ASIAIOSFODNN7EXAMPLE",
        SecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        SessionToken: "mock-token",
      },
    });
    const stsScoped = vi.fn().mockResolvedValue({ Account: TEST_ACCOUNT_ID });
    const regionsCalled: string[] = [];

    const cwSend = vi.fn().mockImplementation(async (cmd: GetMetricDataCommand) => {
      const results = (cmd.input.MetricDataQueries ?? []).map((q) => {
        const mName = q.MetricStat?.Metric?.MetricName;
        if (mName === "CPUUtilization") {
          return {
            Id: q.Id,
            Timestamps: [
              new Date("2026-03-10T11:50:00Z"),
              new Date("2026-03-10T11:55:00Z"),
            ],
            Values: [92.5, 94.0],
          };
        }
        if (mName === "ReadLatency") {
          return {
            Id: q.Id,
            Timestamps: [new Date("2026-03-10T11:55:00Z")],
            Values: [0.0045], // 4.5 ms in seconds!
          };
        }
        if (mName === "BucketSizeBytes") {
          return {
            Id: q.Id,
            Timestamps: [new Date("2026-03-09T00:00:00Z")],
            Values: [0], // Valid measured 0 byte bucket!
          };
        }
        return { Id: q.Id, Timestamps: [], Values: [] }; // Missing data
      });
      return { MetricDataResults: results };
    });

    const factory: AwsClientFactory = {
      createStsClient: (_r, c) => ({ send: c ? stsScoped : stsBase }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
      createCloudWatchClient: (region) => {
        regionsCalled.push(region);
        return { send: cwSend } as never;
      },
    };

    const budgetCalls: number[] = [];
    const batch = await fetchCloudWatchMetricsForResources({
      target: {
        connectionId: "65f1a2b3c4d5e6f7a8b9c001",
        ownerId: "65f1a2b3c4d5e6f7a8b9c999",
        provider: "AWS",
        roleArn: ALLOWED_ROLE_ARN,
        externalId: generateCloudExternalId(),
        regions: ["ap-south-1", "us-east-1"],
      },
      resources: [
        {
          resourceId: "res-rds-1",
          resourceName: "orders-db",
          type: "RDS",
          region: "us-east-1",
          externalResourceId: "orders-db",
        },
        {
          resourceId: "res-s3-1",
          resourceName: "logs-bucket",
          type: "S3",
          region: "ap-south-1",
          externalResourceId: "logs-bucket",
        },
      ],
      config: buildRuntimeConfig({ cloudWatchEnabled: true }),
      clientFactory: factory,
      now: new Date("2026-03-10T12:00:00Z"),
      onBeforeApiRequest: async (queryCount) => {
        budgetCalls.push(queryCount);
      },
    });

    expect(regionsCalled).toEqual(["us-east-1", "ap-south-1"]);
    expect(budgetCalls).toEqual([6, 2]); // Exact GetMetricData query counts recorded!
    expect(batch.metricQueriesConsumed).toBe(8);

    const rdsRes = batch.resources.find((r) => r.resourceId === "res-rds-1")!;
    const readLat = rdsRes.metrics.find((m) => m.metricName === "ReadLatency")!;
    expect(readLat.unit).toBe("ms");
    expect(readLat.latestValue).toBe(4.5);
    const writeLat = rdsRes.metrics.find((m) => m.metricName === "WriteLatency")!;
    expect(writeLat.hasData).toBe(false);
    expect(writeLat.latestValue).toBeNull();

    const s3Res = batch.resources.find((r) => r.resourceId === "res-s3-1")!;
    const s3Size = s3Res.metrics.find((m) => m.metricName === "BucketSizeBytes")!;
    expect(s3Size.hasData).toBe(true);
    expect(s3Size.latestValue).toBe(0); // Valid zero distinguished cleanly from missing data!

    const rdsHealth = evaluateCloudWatchResourceHealth({
      resourceType: "RDS",
      metrics: rdsRes.metrics,
      thresholds: { cpuWarningPercent: 70, cpuCriticalPercent: 90 },
      partialData: false,
    });
    expect(rdsHealth.status).toBe("CRITICAL");

    const s3Health = evaluateCloudWatchResourceHealth({
      resourceType: "S3",
      metrics: s3Res.metrics,
      thresholds: { cpuWarningPercent: 70, cpuCriticalPercent: 90 },
      partialData: false,
    });
    expect(s3Health.status).toBe("UNKNOWN");
    expect(s3Health.coverageStatus).toBe("CAPACITY_METRICS_ONLY");

    // Transient single CPU spike [20%, 95%] or single sample [95%] does not false-alert sustained CPU
    const transientEval = evaluateCloudWatchResourceHealth({
      resourceType: "EC2",
      metrics: [
        {
          id: "CPUUtilization",
          metricName: "CPUUtilization",
          label: "CPU",
          namespace: "AWS/EC2",
          stat: "Average",
          unit: "%",
          hasData: true,
          latestValue: 95,
          latestTimestamp: "2026-03-10T11:55:00Z",
          averageValue: 57.5,
          maxValue: 95,
          partialData: false,
          datapoints: [
            { timestamp: "2026-03-10T11:50:00Z", value: 20 },
            { timestamp: "2026-03-10T11:55:00Z", value: 95 },
          ],
        },
      ],
      thresholds: { cpuWarningPercent: 70, cpuCriticalPercent: 90 },
      partialData: false,
    });
    expect(transientEval.status).toBe("HEALTHY");
  });
});
