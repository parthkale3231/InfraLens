import { ListBucketsCommand } from "@aws-sdk/client-s3";
import type { AwsClientFactory, AwsTemporaryCredentials } from "./awsClientFactory.js";
import { formatSafeServiceFailureMessage, isAwsAccessDeniedError } from "./awsErrors.js";
import type { RawDiscoveredAwsAsset } from "./awsNormalizer.js";
import type { ServiceDiscoveryOutcome } from "./ec2Discovery.js";

const MAX_S3_PAGES_PER_REGION = 10;
const S3_PAGE_SIZE = 100;

export async function discoverS3BucketsInRegion(params: {
  accountId: string;
  region: string;
  credentials: AwsTemporaryCredentials;
  clientFactory: AwsClientFactory;
  timeoutMs: number;
  maxBuckets?: number;
  maxPages?: number;
}): Promise<ServiceDiscoveryOutcome> {
  const {
    accountId,
    region,
    credentials,
    clientFactory,
    timeoutMs,
    maxBuckets = S3_PAGE_SIZE,
    maxPages = MAX_S3_PAGES_PER_REGION,
  } = params;

  const client = clientFactory.createS3Client(region, credentials);
  const assets: RawDiscoveredAwsAsset[] = [];
  const seenNames = new Set<string>();

  let continuationToken: string | undefined;
  let pages = 0;

  try {
    do {
      pages += 1;
      const response = await client.send(
        new ListBucketsCommand({
          BucketRegion: region,
          MaxBuckets: maxBuckets,
          ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
        }),
        { abortSignal: AbortSignal.timeout(timeoutMs) },
      );

      for (const bucket of response.Buckets ?? []) {
        const bucketName = bucket.Name?.trim();
        if (!bucketName || seenNames.has(bucketName)) {
          continue;
        }
        const resolvedRegion = bucket.BucketRegion?.trim() || region;
        if (resolvedRegion !== region) {
          continue;
        }
        seenNames.add(bucketName);

        assets.push({
          kind: "S3",
          accountId,
          region: resolvedRegion,
          bucketName,
          ...(bucket.BucketArn ? { bucketArn: bucket.BucketArn } : {}),
          ...(bucket.CreationDate
            ? { creationDateIso: bucket.CreationDate.toISOString() }
            : {}),
        });
      }

      continuationToken = response.ContinuationToken;
    } while (continuationToken && pages < maxPages);

    if (continuationToken) {
      return {
        assets,
        complete: false,
        check: {
          service: "S3",
          region,
          status: "PARTIAL",
          discoveredCount: assets.length,
          message: `S3 bucket listing stopped at safety cap (${maxPages} pages); additional buckets may exist.`,
        },
      };
    }

    return {
      assets,
      complete: true,
      check: {
        service: "S3",
        region,
        status: "SUCCEEDED",
        discoveredCount: assets.length,
        message: `Discovered ${assets.length} S3 bucket(s) in ${region}.`,
      },
    };
  } catch (err: unknown) {
    return {
      assets: [],
      complete: false,
      check: {
        service: "S3",
        region,
        status: isAwsAccessDeniedError(err) ? "ACCESS_DENIED" : "FAILED",
        discoveredCount: 0,
        message: formatSafeServiceFailureMessage("S3", err),
      },
    };
  }
}
