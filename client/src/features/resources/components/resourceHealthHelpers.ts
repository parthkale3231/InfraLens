import type { BadgeProps } from "@/components/ui/Badge.tsx";
import type { ResourceMonitoringSummaryDto } from "../types/resource.ts";

export const S3_UNVERIFIED_TOOLTIP =
  "Operational health cannot be verified from S3 bucket listing or daily storage capacity metrics alone. InfraLens does not enable paid S3 request monitoring automatically and never classifies a bucket healthy solely because it exists or contains objects.";

export function resolveProviderStateDescriptor(
  providerState: string,
  resourceType?: string,
): { label: string; variant: NonNullable<BadgeProps["variant"]>; tooltip?: string } {
  const normalized = providerState.trim().toLowerCase();

  if (
    normalized === "bucket-present" ||
    normalized === "present" ||
    (resourceType === "S3" && normalized === "available")
  ) {
    return {
      label: "Present",
      variant: "success",
      tooltip:
        "AWS S3 discovery confirmed this bucket exists in the account. Existence does not verify operational health.",
    };
  }

  if (
    normalized === "running" ||
    normalized === "available" ||
    normalized === "active" ||
    normalized === "in-service"
  ) {
    return {
      label: normalized.charAt(0).toUpperCase() + normalized.slice(1),
      variant: "success",
    };
  }

  if (
    normalized === "stopped" ||
    normalized === "stopping" ||
    normalized === "pending" ||
    normalized === "modifying" ||
    normalized === "backing-up" ||
    normalized === "maintenance"
  ) {
    return {
      label: normalized.charAt(0).toUpperCase() + normalized.slice(1),
      variant: "warning",
    };
  }

  if (
    normalized === "terminated" ||
    normalized === "shutting-down" ||
    normalized === "deleting" ||
    normalized === "deleted" ||
    normalized === "failed"
  ) {
    return {
      label: normalized.charAt(0).toUpperCase() + normalized.slice(1),
      variant: "danger",
    };
  }

  return {
    label: providerState,
    variant: "neutral",
  };
}

export function getMonitoringCoverageLabel(
  resourceType: string,
  monitoring?: ResourceMonitoringSummaryDto,
): { label: string; variant: NonNullable<BadgeProps["variant"]>; tooltip: string } {
  if (resourceType === "S3") {
    if (
      monitoring?.hasSnapshot &&
      monitoring.coverageStatus === "CAPACITY_METRICS_ONLY"
    ) {
      return {
        label: "Capacity Metrics Available",
        variant: monitoring.stale ? "warning" : "primary",
        tooltip:
          "Daily CloudWatch BucketSizeBytes (StandardStorage) and NumberOfObjects (AllStorageTypes) are cached. Paid S3 request metrics remain disabled.",
      };
    }
    return {
      label: "Capacity Not Refreshed",
      variant: "neutral",
      tooltip:
        "Daily S3 capacity metrics have not been refreshed yet. Paid S3 request monitoring is not enabled automatically.",
    };
  }

  if (
    !monitoring ||
    !monitoring.hasSnapshot ||
    monitoring.coverageStatus === "NOT_MONITORED"
  ) {
    return {
      label: "Not Monitored",
      variant: "neutral",
      tooltip:
        "No cached CloudWatch metrics snapshot has been refreshed for this resource yet.",
    };
  }

  if (monitoring.stale) {
    return {
      label: "Stale Snapshot",
      variant: "warning",
      tooltip: "The cached CloudWatch monitoring snapshot has passed its cache TTL.",
    };
  }

  switch (monitoring.coverageStatus) {
    case "MONITORING_AVAILABLE":
      return {
        label: "Health Metrics Available",
        variant: "primary",
        tooltip:
          "CloudWatch metric datapoints were evaluated against configured thresholds.",
      };
    case "PARTIAL":
      return {
        label: "Partial Metrics",
        variant: "warning",
        tooltip:
          "Only partial CloudWatch datapoints were returned in the last refresh window.",
      };
    case "INSUFFICIENT_SIGNALS":
      return {
        label: "Insufficient Signals",
        variant: "warning",
        tooltip:
          "CloudWatch returned too few datapoints to evaluate operational thresholds.",
      };
    case "ACCESS_DENIED":
      return {
        label: "Access Denied",
        variant: "danger",
        tooltip:
          "IAM role denied cloudwatch:GetMetricData during the last refresh attempt.",
      };
    default:
      return {
        label: "Capacity Metrics Available",
        variant: "primary",
        tooltip:
          "Daily capacity metrics cached without operational health classification.",
      };
  }
}
