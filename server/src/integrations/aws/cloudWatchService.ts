import {
  GetMetricDataCommand,
  type MetricDataQuery,
  type MetricDataResult,
} from "@aws-sdk/client-cloudwatch";
import { AppError } from "../../errors/AppError.js";
import type {
  ICloudMetricSeries,
  IMetricDatapoint,
} from "../../models/cloudMetricSnapshot.model.js";
import type { CloudConnectionTarget } from "../cloudProvider.js";
import {
  getActiveAwsClientFactory,
  type AwsClientFactory,
  type AwsIntegrationRuntimeConfig,
} from "./awsClientFactory.js";
import {
  assertAwsIntegrationEnabled,
  assertRegionsAllowed,
  assumeCustomerReadOnlyRole,
} from "./awsCredentials.js";
import { mapCloudWatchError } from "./awsErrors.js";

const MAX_QUERIES_PER_GET_METRIC_DATA = 100;
const MAX_CW_PAGES_PER_BATCH = 5;
const EC2_RDS_LOOKBACK_HOURS = 3;
const S3_LOOKBACK_DAYS = 7;
const MAX_DATAPOINTS_PER_SERIES = 72;

export interface CloudWatchTargetResource {
  resourceId: string;
  resourceName: string;
  type: "EC2" | "RDS" | "S3";
  region: string;
  externalResourceId: string;
}

interface MetricQuerySpec {
  queryId: string;
  resourceId: string;
  namespace: "AWS/EC2" | "AWS/RDS" | "AWS/S3";
  metricName: string;
  label: string;
  stat: "Average" | "Sum" | "Maximum";
  displayUnit: string;
  multiplier: number;
  note?: string;
  query: MetricDataQuery;
}

function buildResourceMetricSpecs(
  resource: CloudWatchTargetResource,
  resourceIndex: number,
): MetricQuerySpec[] {
  const prefix = `r${resourceIndex}_`;

  if (resource.type === "EC2") {
    const dims = [{ Name: "InstanceId", Value: resource.externalResourceId }];
    const defs: Array<{
      suffix: string;
      metricName: string;
      label: string;
      stat: "Average" | "Sum" | "Maximum";
      displayUnit: string;
      note?: string;
    }> = [
      {
        suffix: "cpu",
        metricName: "CPUUtilization",
        label: "CPU Utilization",
        stat: "Average",
        displayUnit: "%",
      },
      {
        suffix: "netin",
        metricName: "NetworkIn",
        label: "Network In",
        stat: "Sum",
        displayUnit: "Bytes",
      },
      {
        suffix: "netout",
        metricName: "NetworkOut",
        label: "Network Out",
        stat: "Sum",
        displayUnit: "Bytes",
      },
      {
        suffix: "status",
        metricName: "StatusCheckFailed",
        label: "Status Check Failed",
        stat: "Maximum",
        displayUnit: "Count",
      },
      {
        suffix: "diskr",
        metricName: "DiskReadBytes",
        label: "Disk Read Bytes",
        stat: "Sum",
        displayUnit: "Bytes",
        note: "Instance-store I/O only on instance-store backed EC2; EBS volumes report 0 or omit.",
      },
      {
        suffix: "diskw",
        metricName: "DiskWriteBytes",
        label: "Disk Write Bytes",
        stat: "Sum",
        displayUnit: "Bytes",
        note: "Instance-store I/O only on instance-store backed EC2; EBS volumes report 0 or omit.",
      },
    ];

    return defs.map((def) => {
      const queryId = `${prefix}${def.suffix}`;
      return {
        queryId,
        resourceId: resource.resourceId,
        namespace: "AWS/EC2",
        metricName: def.metricName,
        label: def.label,
        stat: def.stat,
        displayUnit: def.displayUnit,
        multiplier: 1,
        ...(def.note ? { note: def.note } : {}),
        query: {
          Id: queryId,
          MetricStat: {
            Metric: {
              Namespace: "AWS/EC2",
              MetricName: def.metricName,
              Dimensions: dims,
            },
            Period: 300,
            Stat: def.stat,
          },
          ReturnData: true,
        },
      };
    });
  }

  if (resource.type === "RDS") {
    const dims = [{ Name: "DBInstanceIdentifier", Value: resource.externalResourceId }];
    const defs: Array<{
      suffix: string;
      metricName: string;
      label: string;
      stat: "Average" | "Sum" | "Maximum";
      displayUnit: string;
      multiplier: number;
    }> = [
      {
        suffix: "cpu",
        metricName: "CPUUtilization",
        label: "CPU Utilization",
        stat: "Average",
        displayUnit: "%",
        multiplier: 1,
      },
      {
        suffix: "conns",
        metricName: "DatabaseConnections",
        label: "Database Connections",
        stat: "Average",
        displayUnit: "Count",
        multiplier: 1,
      },
      {
        suffix: "freestorage",
        metricName: "FreeStorageSpace",
        label: "Free Storage Space",
        stat: "Average",
        displayUnit: "Bytes",
        multiplier: 1,
      },
      {
        suffix: "freemem",
        metricName: "FreeableMemory",
        label: "Freeable Memory",
        stat: "Average",
        displayUnit: "Bytes",
        multiplier: 1,
      },
      {
        suffix: "rlat",
        metricName: "ReadLatency",
        label: "Read Latency",
        stat: "Average",
        displayUnit: "ms",
        multiplier: 1000,
      },
      {
        suffix: "wlat",
        metricName: "WriteLatency",
        label: "Write Latency",
        stat: "Average",
        displayUnit: "ms",
        multiplier: 1000,
      },
    ];

    return defs.map((def) => {
      const queryId = `${prefix}${def.suffix}`;
      return {
        queryId,
        resourceId: resource.resourceId,
        namespace: "AWS/RDS",
        metricName: def.metricName,
        label: def.label,
        stat: def.stat,
        displayUnit: def.displayUnit,
        multiplier: def.multiplier,
        query: {
          Id: queryId,
          MetricStat: {
            Metric: {
              Namespace: "AWS/RDS",
              MetricName: def.metricName,
              Dimensions: dims,
            },
            Period: 300,
            Stat: def.stat,
          },
          ReturnData: true,
        },
      };
    });
  }

  // S3 daily storage metrics (Period=86400, delayed daily updates)
  const bucketSizeId = `${prefix}s3size`;
  const bucketCountId = `${prefix}s3count`;

  return [
    {
      queryId: bucketSizeId,
      resourceId: resource.resourceId,
      namespace: "AWS/S3",
      metricName: "BucketSizeBytes",
      label: "Bucket Size (StandardStorage)",
      stat: "Average",
      displayUnit: "Bytes",
      multiplier: 1,
      note: "StandardStorage class only (partial class coverage to prevent overlapping totals).",
      query: {
        Id: bucketSizeId,
        MetricStat: {
          Metric: {
            Namespace: "AWS/S3",
            MetricName: "BucketSizeBytes",
            Dimensions: [
              { Name: "BucketName", Value: resource.externalResourceId },
              { Name: "StorageType", Value: "StandardStorage" },
            ],
          },
          Period: 86400,
          Stat: "Average",
        },
        ReturnData: true,
      },
    },
    {
      queryId: bucketCountId,
      resourceId: resource.resourceId,
      namespace: "AWS/S3",
      metricName: "NumberOfObjects",
      label: "Object Count (AllStorageTypes)",
      stat: "Average",
      displayUnit: "Count",
      multiplier: 1,
      note: "Total objects across AllStorageTypes (daily CloudWatch S3 storage metric).",
      query: {
        Id: bucketCountId,
        MetricStat: {
          Metric: {
            Namespace: "AWS/S3",
            MetricName: "NumberOfObjects",
            Dimensions: [
              { Name: "BucketName", Value: resource.externalResourceId },
              { Name: "StorageType", Value: "AllStorageTypes" },
            ],
          },
          Period: 86400,
          Stat: "Average",
        },
        ReturnData: true,
      },
    },
  ];
}

function normalizeSeriesFromResults(
  spec: MetricQuerySpec,
  rawResults: readonly MetricDataResult[],
): ICloudMetricSeries {
  const pointMap = new Map<number, number>();
  let partialData = false;

  for (const res of rawResults) {
    if (res.StatusCode === "PartialData") {
      partialData = true;
    }
    const timestamps = res.Timestamps ?? [];
    const values = res.Values ?? [];
    const len = Math.min(timestamps.length, values.length);
    for (let i = 0; i < len; i += 1) {
      const ts = timestamps[i];
      const val = values[i];
      if (!ts || typeof val !== "number" || !Number.isFinite(val)) {
        continue;
      }
      const ms = ts.getTime();
      const converted = Math.round(val * spec.multiplier * 10000) / 10000;
      pointMap.set(ms, converted);
    }
  }

  const sortedPoints: IMetricDatapoint[] = Array.from(pointMap.entries())
    .sort(([a], [b]) => a - b)
    .slice(-MAX_DATAPOINTS_PER_SERIES)
    .map(([ms, value]) => ({
      timestamp: new Date(ms).toISOString(),
      value,
    }));

  const hasData = sortedPoints.length > 0;
  const latestPoint = sortedPoints[sortedPoints.length - 1];
  const averageValue = hasData
    ? Math.round(
        (sortedPoints.reduce((acc, p) => acc + p.value, 0) / sortedPoints.length) * 10000,
      ) / 10000
    : null;
  const maxValue = hasData ? Math.max(...sortedPoints.map((p) => p.value)) : null;

  return {
    id: spec.metricName,
    metricName: spec.metricName,
    label: spec.label,
    namespace: spec.namespace,
    stat: spec.stat,
    unit: spec.displayUnit,
    hasData,
    latestValue: latestPoint ? latestPoint.value : null,
    ...(latestPoint ? { latestTimestamp: latestPoint.timestamp } : {}),
    averageValue,
    maxValue,
    partialData,
    ...(spec.note ? { note: spec.note } : {}),
    datapoints: sortedPoints,
  };
}

export interface ResourceCloudWatchFetchResult {
  resourceId: string;
  region: string;
  partialData: boolean;
  metrics: ICloudMetricSeries[];
}

export interface FetchCloudWatchBatchResult {
  verifiedAccountId: string;
  fetchedAt: string;
  requestsConsumed: number;
  metricQueriesConsumed: number;
  resources: ResourceCloudWatchFetchResult[];
}

/**
 * Fetches CloudWatch GetMetricData batches for imported EC2, RDS, and S3 resources grouped
 * strictly by their authorized AWS region and query cadence (5m EC2/RDS vs daily S3).
 */
export async function fetchCloudWatchMetricsForResources(params: {
  target: CloudConnectionTarget;
  resources: readonly CloudWatchTargetResource[];
  config: AwsIntegrationRuntimeConfig;
  clientFactory?: AwsClientFactory;
  now?: Date;
  onBeforeApiRequest: (metricQueryCount: number) => Promise<void>;
}): Promise<FetchCloudWatchBatchResult> {
  const {
    target,
    resources,
    config,
    clientFactory = getActiveAwsClientFactory(),
    now = new Date(),
    onBeforeApiRequest,
  } = params;

  assertAwsIntegrationEnabled(config);
  if (!config.cloudWatchEnabled) {
    throw new AppError(
      "AWS CloudWatch monitoring is disabled in this environment configuration.",
      503,
      "AWS_CLOUDWATCH_DISABLED",
    );
  }

  if (resources.length === 0) {
    return {
      verifiedAccountId: target.accountId ?? "",
      fetchedAt: now.toISOString(),
      requestsConsumed: 0,
      metricQueriesConsumed: 0,
      resources: [],
    };
  }

  const regionsUsed = Array.from(new Set(resources.map((r) => r.region)));
  assertRegionsAllowed(regionsUsed, config);

  const session = await assumeCustomerReadOnlyRole(target, clientFactory, config);
  if (!clientFactory.createCloudWatchClient) {
    throw new AppError(
      "AWS CloudWatch client factory is unavailable",
      500,
      "INTERNAL_ERROR",
    );
  }

  let requestsConsumed = 0;
  let metricQueriesConsumed = 0;
  const resultByResourceId = new Map<string, ResourceCloudWatchFetchResult>();

  // Partition into (region, cadenceWindow) buckets because EC2/RDS use 3h 5m resolution
  // while S3 daily storage metrics require 7-day daily resolution.
  const bucketMap = new Map<
    string,
    {
      region: string;
      startTime: Date;
      endTime: Date;
      items: CloudWatchTargetResource[];
    }
  >();

  for (const res of resources) {
    const isS3 = res.type === "S3";
    const bucketKey = `${res.region}:${isS3 ? "S3_DAILY" : "COMPUTE_5M"}`;
    const existing = bucketMap.get(bucketKey);
    if (existing) {
      existing.items.push(res);
    } else {
      const startTime = isS3
        ? new Date(now.getTime() - S3_LOOKBACK_DAYS * 24 * 60 * 60 * 1000)
        : new Date(now.getTime() - EC2_RDS_LOOKBACK_HOURS * 60 * 60 * 1000);
      bucketMap.set(bucketKey, {
        region: res.region,
        startTime,
        endTime: now,
        items: [res],
      });
    }
  }

  for (const bucket of bucketMap.values()) {
    const cwClient = clientFactory.createCloudWatchClient(
      bucket.region,
      session.credentials,
    );
    const specs: MetricQuerySpec[] = [];
    bucket.items.forEach((res, idx) => {
      specs.push(...buildResourceMetricSpecs(res, idx));
    });

    const rawByQueryId = new Map<string, MetricDataResult[]>();

    for (
      let offset = 0;
      offset < specs.length;
      offset += MAX_QUERIES_PER_GET_METRIC_DATA
    ) {
      const chunk = specs.slice(offset, offset + MAX_QUERIES_PER_GET_METRIC_DATA);
      const queries = chunk.map((s) => s.query);
      let nextToken: string | undefined;
      let pages = 0;

      try {
        do {
          pages += 1;
          await onBeforeApiRequest(queries.length);
          requestsConsumed += 1;
          metricQueriesConsumed += queries.length;

          const resp = await cwClient.send(
            new GetMetricDataCommand({
              MetricDataQueries: queries,
              StartTime: bucket.startTime,
              EndTime: bucket.endTime,
              ScanBy: "TimestampAscending",
              ...(nextToken ? { NextToken: nextToken } : {}),
            }),
            { abortSignal: AbortSignal.timeout(config.requestTimeoutMs) },
          );

          for (const metricResult of resp.MetricDataResults ?? []) {
            if (!metricResult.Id) {
              continue;
            }
            const arr = rawByQueryId.get(metricResult.Id) ?? [];
            arr.push(metricResult);
            rawByQueryId.set(metricResult.Id, arr);
          }

          nextToken = resp.NextToken;
        } while (nextToken && pages < MAX_CW_PAGES_PER_BATCH);
      } catch (err: unknown) {
        throw mapCloudWatchError(err);
      }
    }

    for (const res of bucket.items) {
      const resSpecs = specs.filter((s) => s.resourceId === res.resourceId);
      const normalizedSeries = resSpecs.map((spec) =>
        normalizeSeriesFromResults(spec, rawByQueryId.get(spec.queryId) ?? []),
      );
      const partialData = normalizedSeries.some((s) => s.partialData);

      resultByResourceId.set(res.resourceId, {
        resourceId: res.resourceId,
        region: res.region,
        partialData,
        metrics: normalizedSeries,
      });
    }
  }

  return {
    verifiedAccountId: session.verifiedAccountId,
    fetchedAt: now.toISOString(),
    requestsConsumed,
    metricQueriesConsumed,
    resources: resources
      .map((r) => resultByResourceId.get(r.resourceId))
      .filter((r): r is ResourceCloudWatchFetchResult => r !== undefined),
  };
}
