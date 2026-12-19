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
  verifyCustomerRoleExternalIdPolicy,
} from "../../src/integrations/aws/awsCredentials.js";
import { AwsCloudProviderAdapter } from "../../src/integrations/aws/awsDiscovery.js";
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
    const throttledBaseSts = vi.fn().mockImplementation(async (cmd: AssumeRoleCommand) => {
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
    const rdsSend = vi.fn().mockRejectedValue(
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
});
