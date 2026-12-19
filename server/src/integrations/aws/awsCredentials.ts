import { AssumeRoleCommand, GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import {
  AWS_IAM_PARTITION_PATTERN,
  extractAccountIdFromRoleArn,
} from "@infralens/shared";
import crypto from "node:crypto";
import { AppError } from "../../errors/AppError.js";
import type { CloudConnectionTarget } from "../cloudProvider.js";
import type {
  AwsClientFactory,
  AwsIntegrationRuntimeConfig,
  AwsTemporaryCredentials,
} from "./awsClientFactory.js";
import { isAwsAccessDeniedError, mapStsAssumptionError } from "./awsErrors.js";

export interface AssumedAwsSession {
  credentials: AwsTemporaryCredentials;
  verifiedAccountId: string;
  assumedRoleArn: string;
}

const ROLE_SESSION_DURATION_SECONDS = 900;

export const AWS_DISCOVERY_READ_ONLY_ACTIONS = [
  "ec2:DescribeInstances",
  "rds:DescribeDBInstances",
  "s3:ListAllMyBuckets",
] as const;

export const AWS_READ_ONLY_SESSION_POLICY = JSON.stringify({
  Version: "2012-10-17",
  Statement: [
    {
      Sid: "InfraLensReadOnlyInventorySessionPolicy",
      Effect: "Allow",
      Action: [...AWS_DISCOVERY_READ_ONLY_ACTIONS],
      Resource: "*",
    },
  ],
});

/**
 * Builds the restrictive STS AssumeRole inline session policy scoped dynamically to enabled
 * read-only capabilities so disabled optional features are never permitted on assumed sessions.
 */
export function buildAwsReadOnlySessionPolicy(
  config: Pick<AwsIntegrationRuntimeConfig, "costExplorerEnabled" | "cloudWatchEnabled">,
): string {
  const actions: string[] = [...AWS_DISCOVERY_READ_ONLY_ACTIONS];
  if (config.costExplorerEnabled) {
    actions.push("ce:GetCostAndUsage");
  }
  if (config.cloudWatchEnabled) {
    actions.push("cloudwatch:GetMetricData");
  }

  return JSON.stringify({
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "InfraLensReadOnlyInventorySessionPolicy",
        Effect: "Allow",
        Action: actions,
        Resource: "*",
      },
    ],
  });
}

export function assertAwsIntegrationEnabled(config: AwsIntegrationRuntimeConfig): void {
  if (!config.enabled) {
    throw new AppError(
      "AWS cloud integration is disabled in this environment configuration",
      503,
      "AWS_INTEGRATION_DISABLED",
    );
  }

  if (config.mode !== "assume_role") {
    throw new AppError(
      "Delegated STS AssumeRole mode is required for AWS cloud integration",
      403,
      "AWS_INTEGRATION_MODE_UNSAFE",
    );
  }
}

export function assertRegionsAllowed(
  regions: readonly string[],
  config: AwsIntegrationRuntimeConfig,
): void {
  for (const region of regions) {
    if (!config.allowedRegions.includes(region)) {
      throw new AppError(
        `AWS region "${region}" is not permitted by server configuration`,
        400,
        "VALIDATION_ERROR",
      );
    }
  }
}

/**
 * Validates role ARN partition/format, account consistency, and explicit server-side allowlists
 * BEFORE invoking AWS STS. Never falls back or permits arbitrary IAM role assumption.
 */
export function assertApprovedRoleTarget(
  roleArn: string,
  expectedAccountId: string | undefined,
  config: AwsIntegrationRuntimeConfig,
): string {
  const partitionMatch = AWS_IAM_PARTITION_PATTERN.exec(roleArn.trim());
  if (partitionMatch && partitionMatch[1] !== "aws") {
    throw new AppError(
      `Unsupported AWS ARN partition "${partitionMatch[1]}". Only the commercial "aws" partition is supported.`,
      400,
      "VALIDATION_ERROR",
    );
  }

  const roleAccountId = extractAccountIdFromRoleArn(roleArn);
  if (!roleAccountId) {
    throw new AppError("Invalid AWS IAM Role ARN format", 400, "VALIDATION_ERROR");
  }

  if (expectedAccountId && expectedAccountId !== roleAccountId) {
    throw new AppError(
      "Target AWS account ID does not match the account embedded in the IAM Role ARN",
      400,
      "AWS_ACCOUNT_MISMATCH",
    );
  }

  if (config.allowedRoleArns.length === 0 && config.allowedAccountIds.length === 0) {
    throw new AppError(
      "No approved AWS target role ARNs or account IDs are configured on this server",
      403,
      "AWS_ROLE_NOT_ALLOWED",
    );
  }

  if (config.allowedRoleArns.length > 0 && !config.allowedRoleArns.includes(roleArn)) {
    throw new AppError(
      "The specified IAM Role ARN is not on the server allowlist",
      403,
      "AWS_ROLE_NOT_ALLOWED",
    );
  }

  if (
    config.allowedAccountIds.length > 0 &&
    !config.allowedAccountIds.includes(roleAccountId)
  ) {
    throw new AppError(
      "The target AWS account ID is not on the server allowlist",
      403,
      "AWS_ROLE_NOT_ALLOWED",
    );
  }

  return roleAccountId;
}

function buildRoleSessionName(connectionId: string): string {
  const safeId = connectionId.replace(/[^a-zA-Z0-9_=,.@-]/g, "").slice(-16);
  return `infralens-ro-${safeId || "session"}`;
}

/**
 * Performs STS AssumeRole with server-generated ExternalId and restrictive session policy,
 * verifying the resulting temporary session via GetCallerIdentity without backend fallback.
 */
export async function assumeCustomerReadOnlyRole(
  target: CloudConnectionTarget,
  clientFactory: AwsClientFactory,
  config: AwsIntegrationRuntimeConfig,
): Promise<AssumedAwsSession> {
  assertAwsIntegrationEnabled(config);
  const expectedAccountId = assertApprovedRoleTarget(
    target.roleArn,
    target.accountId,
    config,
  );

  if (!target.externalId || target.externalId.trim().length < 24) {
    throw new AppError(
      "Cloud connection lacks a valid server-generated external ID",
      400,
      "VALIDATION_ERROR",
    );
  }

  const baseStsClient = clientFactory.createStsClient(config.defaultRegion);

  let credentials: AwsTemporaryCredentials;
  let assumedArn: string;

  try {
    const sessionPolicy = buildAwsReadOnlySessionPolicy(config);
    const assumeResp = await baseStsClient.send(
      new AssumeRoleCommand({
        RoleArn: target.roleArn,
        RoleSessionName: buildRoleSessionName(target.connectionId),
        ExternalId: target.externalId,
        DurationSeconds: ROLE_SESSION_DURATION_SECONDS,
        Policy: sessionPolicy,
      }),
      { abortSignal: AbortSignal.timeout(config.requestTimeoutMs) },
    );

    const creds = assumeResp.Credentials;
    if (!creds?.AccessKeyId || !creds.SecretAccessKey || !creds.SessionToken) {
      throw new AppError(
        "AWS STS AssumeRole did not return complete temporary credentials",
        502,
        "AWS_CONNECTION_FAILED",
      );
    }

    credentials = {
      accessKeyId: creds.AccessKeyId,
      secretAccessKey: creds.SecretAccessKey,
      sessionToken: creds.SessionToken,
      ...(creds.Expiration ? { expiration: creds.Expiration } : {}),
    };
    assumedArn = assumeResp.AssumedRoleUser?.Arn ?? target.roleArn;
  } catch (err: unknown) {
    throw mapStsAssumptionError(err);
  }

  // Strictly verify identity using only the assumed customer temporary credentials.
  const scopedStsClient = clientFactory.createStsClient(
    config.defaultRegion,
    credentials,
  );
  let verifiedAccountId: string;

  try {
    const identityResp = await scopedStsClient.send(new GetCallerIdentityCommand({}), {
      abortSignal: AbortSignal.timeout(config.requestTimeoutMs),
    });
    if (!identityResp.Account) {
      throw new AppError(
        "AWS STS GetCallerIdentity returned no account identifier",
        502,
        "AWS_CONNECTION_FAILED",
      );
    }
    verifiedAccountId = identityResp.Account;
  } catch (err: unknown) {
    throw mapStsAssumptionError(err);
  }

  if (verifiedAccountId !== expectedAccountId) {
    throw new AppError(
      "Assumed AWS session account ID does not match the configured IAM role account",
      403,
      "AWS_ACCOUNT_MISMATCH",
    );
  }

  return {
    credentials,
    verifiedAccountId,
    assumedRoleArn: assumedArn,
  };
}

/**
 * Verifies AWS delegated-role trust enforcement per AWS third-party ExternalId guidance:
 * 1. Correct connection-specific ExternalId succeeds & passes GetCallerIdentity.
 * 2. Missing ExternalId is rejected by AWS IAM trust policy (AccessDenied).
 * 3. Incorrect ExternalId is rejected by AWS IAM trust policy (AccessDenied).
 * Throttling/network/config failures on negative probes fail verification explicitly rather
 * than masquerading as authorization rejection. Credentials from failed/negative checks are
 * never retained or used.
 */
export async function verifyCustomerRoleExternalIdPolicy(
  target: CloudConnectionTarget,
  clientFactory: AwsClientFactory,
  config: AwsIntegrationRuntimeConfig,
): Promise<AssumedAwsSession> {
  const validSession = await assumeCustomerReadOnlyRole(target, clientFactory, config);
  const baseStsClient = clientFactory.createStsClient(config.defaultRegion);
  const sessionName = buildRoleSessionName(target.connectionId);
  const sessionPolicy = buildAwsReadOnlySessionPolicy(config);

  const probeCases: Array<{
    label: string;
    externalId?: string;
    failureMessage: string;
  }> = [
    {
      label: "missing ExternalId",
      failureMessage:
        "Target IAM role allowed STS AssumeRole without the required sts:ExternalId condition. Update the trust policy StringEquals condition and retry verification.",
    },
    {
      label: "incorrect ExternalId",
      externalId: `infralens-wrong-${crypto.randomBytes(16).toString("hex")}`,
      failureMessage:
        "Target IAM role allowed STS AssumeRole with an incorrect ExternalId. Restrict the trust policy StringEquals sts:ExternalId condition to the exact connection ExternalId.",
    },
  ];

  for (const probe of probeCases) {
    try {
      await baseStsClient.send(
        new AssumeRoleCommand({
          RoleArn: target.roleArn,
          RoleSessionName: sessionName,
          ...(probe.externalId ? { ExternalId: probe.externalId } : {}),
          DurationSeconds: ROLE_SESSION_DURATION_SECONDS,
          Policy: sessionPolicy,
        }),
        { abortSignal: AbortSignal.timeout(config.requestTimeoutMs) },
      );

      // Role accepted an unauthorized AssumeRole attempt: immediately discard result and reject onboarding.
      throw new AppError(probe.failureMessage, 403, "AWS_EXTERNAL_ID_NOT_ENFORCED");
    } catch (err: unknown) {
      if (err instanceof AppError) {
        throw err;
      }

      if (isAwsAccessDeniedError(err)) {
        // Expected authorization rejection confirming ExternalId trust condition is enforced.
        continue;
      }

      // Network timeouts, throttling, or configuration failures cannot prove ExternalId enforcement.
      throw mapStsAssumptionError(err);
    }
  }

  return validSession;
}
