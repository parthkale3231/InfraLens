import type { CloudMonitoringStatus } from "@infralens/shared";
import type {
  ICloudMetricSeries,
  IMonitoringHealthEvaluation,
  MonitoringCoverageStatus,
} from "../../models/cloudMetricSnapshot.model.js";

export interface MonitoringThresholdConfig {
  cpuWarningPercent: number;
  cpuCriticalPercent: number;
  allocatedStorageBytes?: number;
}

export interface MonitoringEvaluationResult {
  status: CloudMonitoringStatus;
  coverageStatus: MonitoringCoverageStatus;
  observedAt?: Date;
  evaluations: IMonitoringHealthEvaluation[];
  s3StorageClassCoverageNote?: string;
}

const SUSTAINED_WINDOW_SAMPLES = 2;

function getLatestObservedTimestamp(
  metrics: readonly ICloudMetricSeries[],
): Date | undefined {
  let latestMs = -1;
  for (const series of metrics) {
    if (series.latestTimestamp) {
      const ms = Date.parse(series.latestTimestamp);
      if (Number.isFinite(ms) && ms > latestMs) {
        latestMs = ms;
      }
    }
  }
  return latestMs >= 0 ? new Date(latestMs) : undefined;
}

/**
 * Evaluates CloudWatch monitoring signals independently from manually recorded Resource health,
 * provider state, sync status, and failure simulation overlays.
 */
export function evaluateCloudWatchResourceHealth(params: {
  resourceType: "EC2" | "RDS" | "S3";
  metrics: readonly ICloudMetricSeries[];
  thresholds: MonitoringThresholdConfig;
  partialData: boolean;
}): MonitoringEvaluationResult {
  const { resourceType, metrics, thresholds, partialData } = params;
  const observedAt = getLatestObservedTimestamp(metrics);

  // S3 daily BucketSizeBytes and NumberOfObjects are capacity metrics only — never classify
  // an S3 bucket as operationally healthy or unhealthy based on size or object count.
  if (resourceType === "S3") {
    const anyData = metrics.some((m) => m.hasData);
    return {
      status: "UNKNOWN",
      coverageStatus: anyData ? "CAPACITY_METRICS_ONLY" : "INSUFFICIENT_SIGNALS",
      ...(observedAt ? { observedAt } : {}),
      evaluations: [],
      s3StorageClassCoverageNote:
        "BucketSizeBytes queries StandardStorage only to avoid overlapping storage-class totals; NumberOfObjects queries AllStorageTypes. Daily S3 storage metrics update once per day and measure capacity rather than operational health.",
    };
  }

  const anyData = metrics.some((m) => m.hasData);
  if (!anyData) {
    return {
      status: "UNKNOWN",
      coverageStatus: "INSUFFICIENT_SIGNALS",
      evaluations: [],
    };
  }

  const evaluations: IMonitoringHealthEvaluation[] = [];
  let worstStatus: CloudMonitoringStatus = "HEALTHY";

  const promoteStatus = (next: "WARNING" | "CRITICAL"): void => {
    if (next === "CRITICAL") {
      worstStatus = "CRITICAL";
    } else if (next === "WARNING" && worstStatus !== "CRITICAL") {
      worstStatus = "WARNING";
    }
  };

  if (resourceType === "EC2") {
    const statusCheck = metrics.find((m) => m.metricName === "StatusCheckFailed");
    if (statusCheck?.hasData && statusCheck.latestValue !== null) {
      const failed = statusCheck.latestValue >= 1;
      if (failed) {
        promoteStatus("CRITICAL");
      }
      evaluations.push({
        metric: "StatusCheckFailed",
        observedValue: statusCheck.latestValue,
        unit: "Count",
        threshold: 1,
        thresholdOperator: ">=",
        windowDescription: "Latest 5-minute Maximum check",
        severity: failed ? "CRITICAL" : "HEALTHY",
        observedAt: statusCheck.latestTimestamp ?? observedAt?.toISOString() ?? "",
        summary: failed
          ? `EC2 status check failed (value ${statusCheck.latestValue} >= 1).`
          : "EC2 status checks passing (0 failed).",
      });
    }
  }

  // Sustained CPU utilization across the most recent 2 consecutive intervals avoids
  // classifying a single transient 5-minute spike as a sustained incident.
  const cpu = metrics.find((m) => m.metricName === "CPUUtilization");
  if (cpu?.hasData && cpu.latestValue !== null) {
    const tail = cpu.datapoints.slice(-SUSTAINED_WINDOW_SAMPLES);
    const hasSustainedWindow = tail.length >= SUSTAINED_WINDOW_SAMPLES;
    const allCritical =
      hasSustainedWindow &&
      tail.every((point) => point.value >= thresholds.cpuCriticalPercent);
    const allWarning =
      hasSustainedWindow &&
      tail.every((point) => point.value >= thresholds.cpuWarningPercent);

    if (allCritical) {
      promoteStatus("CRITICAL");
      evaluations.push({
        metric: "CPUUtilization",
        observedValue: cpu.latestValue,
        unit: "%",
        threshold: thresholds.cpuCriticalPercent,
        thresholdOperator: ">=",
        windowDescription: "2 consecutive 5-minute intervals (10m sustained)",
        severity: "CRITICAL",
        observedAt: cpu.latestTimestamp ?? observedAt?.toISOString() ?? "",
        summary: `Sustained CPU utilization at ${cpu.latestValue.toFixed(1)}% across last ${tail.length} samples (>= ${thresholds.cpuCriticalPercent}% critical threshold).`,
      });
    } else if (allWarning) {
      promoteStatus("WARNING");
      evaluations.push({
        metric: "CPUUtilization",
        observedValue: cpu.latestValue,
        unit: "%",
        threshold: thresholds.cpuWarningPercent,
        thresholdOperator: ">=",
        windowDescription: "2 consecutive 5-minute intervals (10m sustained)",
        severity: "WARNING",
        observedAt: cpu.latestTimestamp ?? observedAt?.toISOString() ?? "",
        summary: `Sustained CPU utilization at ${cpu.latestValue.toFixed(1)}% across last ${tail.length} samples (>= ${thresholds.cpuWarningPercent}% warning threshold).`,
      });
    } else {
      const transientSpike =
        cpu.latestValue >= thresholds.cpuWarningPercent && !hasSustainedWindow;
      evaluations.push({
        metric: "CPUUtilization",
        observedValue: cpu.latestValue,
        unit: "%",
        threshold: thresholds.cpuWarningPercent,
        thresholdOperator: ">=",
        windowDescription: "2 consecutive 5-minute intervals (10m sustained)",
        severity: "HEALTHY",
        observedAt: cpu.latestTimestamp ?? observedAt?.toISOString() ?? "",
        summary: transientSpike
          ? `Single CPU sample at ${cpu.latestValue.toFixed(1)}%; sustained multi-interval window not yet reached.`
          : `CPU utilization at ${cpu.latestValue.toFixed(1)}% (below sustained ${thresholds.cpuWarningPercent}% warning threshold).`,
      });
    }
  }

  // RDS remaining storage percentage ONLY when allocated storage capacity denominator is known.
  if (resourceType === "RDS") {
    const freeStorage = metrics.find((m) => m.metricName === "FreeStorageSpace");
    if (freeStorage?.hasData && freeStorage.latestValue !== null) {
      const allocated = thresholds.allocatedStorageBytes;
      if (typeof allocated === "number" && allocated > 0) {
        const remainingPct = Math.max(
          0,
          Math.min(100, (freeStorage.latestValue / allocated) * 100),
        );
        const roundedPct = Math.round(remainingPct * 10) / 10;
        const severity =
          roundedPct <= 10 ? "CRITICAL" : roundedPct <= 20 ? "WARNING" : "HEALTHY";
        if (severity === "CRITICAL" || severity === "WARNING") {
          promoteStatus(severity);
        }
        evaluations.push({
          metric: "FreeStorageSpace",
          observedValue: roundedPct,
          unit: "%",
          threshold: severity === "CRITICAL" ? 10 : 20,
          thresholdOperator: "<=",
          windowDescription: "Latest 5-minute Average vs allocated RDS capacity",
          severity,
          observedAt: freeStorage.latestTimestamp ?? observedAt?.toISOString() ?? "",
          summary: `RDS free storage remaining: ${roundedPct}% (${(freeStorage.latestValue / (1024 * 1024 * 1024)).toFixed(2)} GiB free).`,
        });
      } else {
        evaluations.push({
          metric: "FreeStorageSpace",
          observedValue: freeStorage.latestValue,
          unit: "Bytes",
          threshold: 0,
          thresholdOperator: ">=",
          windowDescription:
            "Latest 5-minute Average (percentage omitted: allocated capacity unavailable)",
          severity: "INFO",
          observedAt: freeStorage.latestTimestamp ?? observedAt?.toISOString() ?? "",
          summary: `RDS free storage is ${(freeStorage.latestValue / (1024 * 1024 * 1024)).toFixed(2)} GiB (percentage not computed because allocated storage capacity is unavailable).`,
        });
      }
    }
  }

  // If NO health-evaluable metrics reported any datapoints (only non-threshold metrics present), keep UNKNOWN
  const hasEvaluatedSignal = evaluations.some((e) => e.severity !== "INFO");
  const finalStatus: CloudMonitoringStatus = hasEvaluatedSignal ? worstStatus : "UNKNOWN";

  return {
    status: finalStatus,
    coverageStatus: partialData
      ? "PARTIAL"
      : hasEvaluatedSignal
        ? "MONITORING_AVAILABLE"
        : "INSUFFICIENT_SIGNALS",
    ...(observedAt ? { observedAt } : {}),
    evaluations,
  };
}
