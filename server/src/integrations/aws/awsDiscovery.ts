import type {
  CloudConnectionTarget,
  CloudConnectionVerificationResult,
  CloudDiscoveryResult,
  CloudProviderAdapter,
  CloudServiceCheckResult,
  CloudSyncDiff,
  ExistingCloudResourceSnapshot,
  NormalizedCloudResource,
} from "../cloudProvider.js";
import {
  createDefaultAwsClientFactory,
  getAwsRuntimeConfig,
  type AwsClientFactory,
  type AwsIntegrationRuntimeConfig,
} from "./awsClientFactory.js";
import {
  assertAwsIntegrationEnabled,
  assertRegionsAllowed,
  assumeCustomerReadOnlyRole,
  verifyCustomerRoleExternalIdPolicy,
} from "./awsCredentials.js";
import {
  buildCloudDiscoveryKey,
  normalizeAwsAsset,
  type RawDiscoveredAwsAsset,
} from "./awsNormalizer.js";
import { discoverEc2InstancesInRegion } from "./ec2Discovery.js";
import { discoverRdsInstancesInRegion } from "./rdsDiscovery.js";
import { discoverS3BucketsInRegion } from "./s3Discovery.js";

const REGION_DISCOVERY_CONCURRENCY = 2;

async function runWithBoundedConcurrency<TInput, TOutput>(
  items: readonly TInput[],
  concurrency: number,
  worker: (item: TInput) => Promise<TOutput>,
): Promise<TOutput[]> {
  const results: TOutput[] = new Array<TOutput>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      const item = items[idx];
      if (item !== undefined) {
        results[idx] = await worker(item);
      }
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => next()));
  return results;
}

export class AwsCloudProviderAdapter implements CloudProviderAdapter {
  readonly provider = "AWS" as const;
  private readonly clientFactory: AwsClientFactory;
  private readonly getConfig: () => AwsIntegrationRuntimeConfig;

  constructor(
    clientFactory: AwsClientFactory = createDefaultAwsClientFactory(),
    getConfig: () => AwsIntegrationRuntimeConfig = getAwsRuntimeConfig,
  ) {
    this.clientFactory = clientFactory;
    this.getConfig = getConfig;
  }

  normalizeResource(raw: unknown): NormalizedCloudResource {
    return normalizeAwsAsset(raw as RawDiscoveredAwsAsset);
  }

  async testConnection(
    target: CloudConnectionTarget,
  ): Promise<CloudConnectionVerificationResult> {
    const config = this.getConfig();
    assertAwsIntegrationEnabled(config);
    assertRegionsAllowed(target.regions, config);

    const session = await verifyCustomerRoleExternalIdPolicy(
      target,
      this.clientFactory,
      config,
    );
    const probeRegion = target.regions[0] ?? config.defaultRegion;

    // Minimal read-only probes verifying per-service IAM permissions cleanly.
    const [ec2Check, rdsCheck, s3Check] = await Promise.all([
      discoverEc2InstancesInRegion({
        accountId: session.verifiedAccountId,
        region: probeRegion,
        credentials: session.credentials,
        clientFactory: this.clientFactory,
        timeoutMs: config.requestTimeoutMs,
        maxResults: 5,
        maxPages: 1,
      }),
      discoverRdsInstancesInRegion({
        accountId: session.verifiedAccountId,
        region: probeRegion,
        credentials: session.credentials,
        clientFactory: this.clientFactory,
        timeoutMs: config.requestTimeoutMs,
        maxRecords: 20,
        maxPages: 1,
      }),
      discoverS3BucketsInRegion({
        accountId: session.verifiedAccountId,
        region: probeRegion,
        credentials: session.credentials,
        clientFactory: this.clientFactory,
        timeoutMs: config.requestTimeoutMs,
        maxBuckets: 10,
        maxPages: 1,
      }),
    ]);

    return {
      verifiedAccountId: session.verifiedAccountId,
      verifiedAt: new Date().toISOString(),
      serviceChecks: [ec2Check.check, rdsCheck.check, s3Check.check],
    };
  }

  async discoverResources(
    target: CloudConnectionTarget,
    regionsOverride?: readonly string[],
  ): Promise<CloudDiscoveryResult> {
    const config = this.getConfig();
    assertAwsIntegrationEnabled(config);

    const targetRegions =
      regionsOverride && regionsOverride.length > 0 ? regionsOverride : target.regions;
    assertRegionsAllowed(targetRegions, config);

    const session = await assumeCustomerReadOnlyRole(target, this.clientFactory, config);

    const regionOutcomes = await runWithBoundedConcurrency(
      targetRegions,
      REGION_DISCOVERY_CONCURRENCY,
      async (region) => {
        const [ec2Outcome, rdsOutcome, s3Outcome] = await Promise.all([
          discoverEc2InstancesInRegion({
            accountId: session.verifiedAccountId,
            region,
            credentials: session.credentials,
            clientFactory: this.clientFactory,
            timeoutMs: config.requestTimeoutMs,
          }),
          discoverRdsInstancesInRegion({
            accountId: session.verifiedAccountId,
            region,
            credentials: session.credentials,
            clientFactory: this.clientFactory,
            timeoutMs: config.requestTimeoutMs,
          }),
          discoverS3BucketsInRegion({
            accountId: session.verifiedAccountId,
            region,
            credentials: session.credentials,
            clientFactory: this.clientFactory,
            timeoutMs: config.requestTimeoutMs,
          }),
        ]);

        return {
          complete: ec2Outcome.complete && rdsOutcome.complete && s3Outcome.complete,
          assets: [...ec2Outcome.assets, ...rdsOutcome.assets, ...s3Outcome.assets],
          checks: [ec2Outcome.check, rdsOutcome.check, s3Outcome.check],
        };
      },
    );

    const normalizedByKey = new Map<string, NormalizedCloudResource>();
    const serviceChecks: CloudServiceCheckResult[] = [];
    let allComplete = true;

    for (const outcome of regionOutcomes) {
      if (!outcome.complete) {
        allComplete = false;
      }
      serviceChecks.push(...outcome.checks);
      for (const rawAsset of outcome.assets) {
        const normalized = normalizeAwsAsset(rawAsset);
        if (!normalizedByKey.has(normalized.discoveryKey)) {
          normalizedByKey.set(normalized.discoveryKey, normalized);
        }
      }
    }

    return {
      verifiedAccountId: session.verifiedAccountId,
      discoveredAt: new Date().toISOString(),
      complete: allComplete,
      partialFailure: !allComplete,
      regionsChecked: [...targetRegions],
      resources: Array.from(normalizedByKey.values()),
      serviceChecks,
    };
  }

  async synchronizeResources(
    target: CloudConnectionTarget,
    existingImported: readonly ExistingCloudResourceSnapshot[],
  ): Promise<CloudSyncDiff> {
    const discovery = await this.discoverResources(target, target.regions);
    const byKey = new Map<string, NormalizedCloudResource>();

    for (const item of discovery.resources) {
      byKey.set(item.discoveryKey, item);
    }

    const matchedResourceIds = new Map<string, NormalizedCloudResource>();
    const matchedKeys = new Set<string>();
    const missingResourceIds: string[] = [];

    const checkedRegions = new Set(discovery.regionsChecked);
    const succeededServiceRegions = new Set(
      discovery.serviceChecks
        .filter((check) => check.status === "SUCCEEDED")
        .map((check) => `${check.service}:${check.region}`),
    );

    for (const existing of existingImported) {
      if (existing.type !== "EC2" && existing.type !== "RDS" && existing.type !== "S3") {
        continue;
      }
      const key = buildCloudDiscoveryKey({
        accountId: existing.cloudAccountId,
        cloudScope: existing.cloudScope,
        type: existing.type,
        externalResourceId: existing.externalResourceId,
      });

      const liveMatch = byKey.get(key);
      if (liveMatch) {
        matchedResourceIds.set(existing.id, liveMatch);
        matchedKeys.add(key);
      } else if (
        existing.cloudAccountId === discovery.verifiedAccountId &&
        checkedRegions.has(existing.region) &&
        succeededServiceRegions.has(`${existing.type}:${existing.region}`)
      ) {
        // Mark STALE only after a complete, error-free discovery of the matching
        // provider, verified account, resource type (service), and region.
        missingResourceIds.push(existing.id);
      }
    }

    const newlyDiscovered = discovery.resources.filter(
      (item) => !matchedKeys.has(item.discoveryKey),
    );

    return {
      discovery,
      matchedResourceIds,
      newlyDiscovered,
      missingResourceIds,
    };
  }
}
