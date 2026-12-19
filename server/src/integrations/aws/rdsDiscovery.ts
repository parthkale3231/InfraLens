import { DescribeDBInstancesCommand } from "@aws-sdk/client-rds";
import type { AwsClientFactory, AwsTemporaryCredentials } from "./awsClientFactory.js";
import { formatSafeServiceFailureMessage, isAwsAccessDeniedError } from "./awsErrors.js";
import type { RawDiscoveredAwsAsset } from "./awsNormalizer.js";
import type { ServiceDiscoveryOutcome } from "./ec2Discovery.js";

const MAX_RDS_PAGES_PER_REGION = 10;
const RDS_PAGE_SIZE = 100;

export async function discoverRdsInstancesInRegion(params: {
  accountId: string;
  region: string;
  credentials: AwsTemporaryCredentials;
  clientFactory: AwsClientFactory;
  timeoutMs: number;
  maxRecords?: number;
  maxPages?: number;
}): Promise<ServiceDiscoveryOutcome> {
  const {
    accountId,
    region,
    credentials,
    clientFactory,
    timeoutMs,
    maxRecords = RDS_PAGE_SIZE,
    maxPages = MAX_RDS_PAGES_PER_REGION,
  } = params;

  const client = clientFactory.createRdsClient(region, credentials);
  const assets: RawDiscoveredAwsAsset[] = [];
  const seenIds = new Set<string>();

  let marker: string | undefined;
  let pages = 0;

  try {
    do {
      pages += 1;
      const response = await client.send(
        new DescribeDBInstancesCommand({
          MaxRecords: maxRecords,
          ...(marker ? { Marker: marker } : {}),
        }),
        { abortSignal: AbortSignal.timeout(timeoutMs) },
      );

      for (const db of response.DBInstances ?? []) {
        const dbId = db.DBInstanceIdentifier?.trim();
        if (!dbId || seenIds.has(dbId)) {
          continue;
        }
        seenIds.add(dbId);

        assets.push({
          kind: "RDS",
          accountId,
          region,
          dbInstanceIdentifier: dbId,
          ...(db.DBInstanceArn ? { dbInstanceArn: db.DBInstanceArn } : {}),
          ...(db.Engine ? { engine: db.Engine } : {}),
          ...(db.DBInstanceClass ? { instanceClass: db.DBInstanceClass } : {}),
          ...(db.DBInstanceStatus ? { dbInstanceStatus: db.DBInstanceStatus } : {}),
          ...(db.AvailabilityZone ? { availabilityZone: db.AvailabilityZone } : {}),
          ...(typeof db.MultiAZ === "boolean" ? { multiAz: db.MultiAZ } : {}),
        });
      }

      marker = response.Marker;
    } while (marker && pages < maxPages);

    if (marker) {
      return {
        assets,
        complete: false,
        check: {
          service: "RDS",
          region,
          status: "PARTIAL",
          discoveredCount: assets.length,
          message: `RDS pagination stopped at safety cap (${maxPages} pages); additional DB instances may exist.`,
        },
      };
    }

    return {
      assets,
      complete: true,
      check: {
        service: "RDS",
        region,
        status: "SUCCEEDED",
        discoveredCount: assets.length,
        message: `Discovered ${assets.length} RDS DB instance(s).`,
      },
    };
  } catch (err: unknown) {
    return {
      assets: [],
      complete: false,
      check: {
        service: "RDS",
        region,
        status: isAwsAccessDeniedError(err) ? "ACCESS_DENIED" : "FAILED",
        discoveredCount: 0,
        message: formatSafeServiceFailureMessage("RDS", err),
      },
    };
  }
}
