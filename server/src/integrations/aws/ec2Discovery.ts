import { DescribeInstancesCommand } from "@aws-sdk/client-ec2";
import type { CloudServiceCheckResult } from "../cloudProvider.js";
import type { AwsClientFactory, AwsTemporaryCredentials } from "./awsClientFactory.js";
import { formatSafeServiceFailureMessage, isAwsAccessDeniedError } from "./awsErrors.js";
import type { RawDiscoveredAwsAsset } from "./awsNormalizer.js";

const MAX_EC2_PAGES_PER_REGION = 10;
const EC2_PAGE_SIZE = 100;

export interface ServiceDiscoveryOutcome {
  assets: RawDiscoveredAwsAsset[];
  check: CloudServiceCheckResult;
  complete: boolean;
}

export async function discoverEc2InstancesInRegion(params: {
  accountId: string;
  region: string;
  credentials: AwsTemporaryCredentials;
  clientFactory: AwsClientFactory;
  timeoutMs: number;
  maxResults?: number;
  maxPages?: number;
}): Promise<ServiceDiscoveryOutcome> {
  const {
    accountId,
    region,
    credentials,
    clientFactory,
    timeoutMs,
    maxResults = EC2_PAGE_SIZE,
    maxPages = MAX_EC2_PAGES_PER_REGION,
  } = params;

  const client = clientFactory.createEc2Client(region, credentials);
  const assets: RawDiscoveredAwsAsset[] = [];
  const seenIds = new Set<string>();

  let nextToken: string | undefined;
  let pages = 0;

  try {
    do {
      pages += 1;
      const response = await client.send(
        new DescribeInstancesCommand({
          MaxResults: maxResults,
          ...(nextToken ? { NextToken: nextToken } : {}),
        }),
        { abortSignal: AbortSignal.timeout(timeoutMs) },
      );

      for (const reservation of response.Reservations ?? []) {
        for (const instance of reservation.Instances ?? []) {
          const instanceId = instance.InstanceId?.trim();
          const stateName = instance.State?.Name?.trim().toLowerCase();

          // Exclude terminated instances from discovery/imports cleanly.
          if (!instanceId || stateName === "terminated" || seenIds.has(instanceId)) {
            continue;
          }
          seenIds.add(instanceId);

          const nameTag = instance.Tags?.find((tag) => tag.Key === "Name")?.Value;

          assets.push({
            kind: "EC2",
            accountId,
            region,
            instanceId,
            ...(nameTag ? { nameTag } : {}),
            ...(instance.InstanceType ? { instanceType: instance.InstanceType } : {}),
            ...(stateName ? { stateName } : {}),
            ...(instance.Placement?.AvailabilityZone
              ? { availabilityZone: instance.Placement.AvailabilityZone }
              : {}),
            ...(instance.LaunchTime
              ? { launchTimeIso: instance.LaunchTime.toISOString() }
              : {}),
          });
        }
      }

      nextToken = response.NextToken;
    } while (nextToken && pages < maxPages);

    if (nextToken) {
      return {
        assets,
        complete: false,
        check: {
          service: "EC2",
          region,
          status: "PARTIAL",
          discoveredCount: assets.length,
          message: `EC2 pagination stopped at safety cap (${maxPages} pages); additional instances may exist.`,
        },
      };
    }

    return {
      assets,
      complete: true,
      check: {
        service: "EC2",
        region,
        status: "SUCCEEDED",
        discoveredCount: assets.length,
        message: `Discovered ${assets.length} non-terminated EC2 instance(s).`,
      },
    };
  } catch (err: unknown) {
    return {
      assets: [],
      complete: false,
      check: {
        service: "EC2",
        region,
        status: isAwsAccessDeniedError(err) ? "ACCESS_DENIED" : "FAILED",
        discoveredCount: 0,
        message: formatSafeServiceFailureMessage("EC2", err),
      },
    };
  }
}
