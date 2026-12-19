import { ApiClientError } from "@/lib/api/client.ts";

const FRIENDLY_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  UNAUTHORIZED: "Your session has expired. Please sign in again to continue.",
  INVALID_ID: "The requested identifier is not a valid resource or record ID.",
  VALIDATION_ERROR:
    "Some submitted values could not be validated. Check the fields and try again.",
  RESOURCE_NOT_FOUND: "The infrastructure resource no longer exists or is unavailable.",
  DUPLICATE_RESOURCE:
    "A resource with this name already exists in the selected environment.",
  RESOURCE_HAS_DEPENDENCIES:
    "Remove connected dependency edges before deleting this resource.",
  RESOURCE_IN_ACTIVE_SIMULATION:
    "This resource is the target of an active failure simulation. Recover the simulation first.",
  ENVIRONMENT_CHANGE_BLOCKED:
    "Cannot change environment while this resource participates in dependencies.",
  SELF_DEPENDENCY: "A resource cannot depend on itself.",
  CROSS_ENVIRONMENT_DEPENDENCY:
    "Dependencies are restricted to resources within the same environment.",
  DUPLICATE_DEPENDENCY: "This dependency relationship already exists.",
  CIRCULAR_DEPENDENCY:
    "Adding this dependency would introduce a cycle in the directed graph.",
  DEPENDENCY_NOT_FOUND: "That dependency relationship was already removed.",
  INCIDENT_NOT_FOUND: "The requested incident no longer exists or is unavailable.",
  IMPACT_SNAPSHOT_LIMIT_EXCEEDED:
    "This resource's blast radius exceeds the maximum incident snapshot limit of 500 resources.",
  INVALID_STATUS_TRANSITION:
    "This incident transition is not valid for the current incident status.",
  CONCURRENT_STATUS_TRANSITION:
    "Incident status changed in another request. The latest state has been refreshed.",
  REOPEN_REASON_REQUIRED: "Provide a reason before reopening a resolved incident.",
  RESOLUTION_SUMMARY_REQUIRED:
    "Provide a resolution summary before resolving this incident.",
  TIMELINE_LIMIT_REACHED:
    "This incident has reached the timeline capacity limit for additional notes or reopens.",
  SIMULATION_NOT_FOUND: "The requested failure simulation could not be found.",
  ACTIVE_SIMULATION_EXISTS:
    "An active failure simulation is already running. Recover it before starting another.",
  SIMULATION_ALREADY_RECOVERED: "This failure simulation has already been recovered.",
  SIMULATION_NOT_ACTIVE:
    "Simulated root cause analysis is only available while a simulation is active.",
  AWS_INTEGRATION_DISABLED:
    "AWS cloud integration is currently disabled by server configuration.",
  AWS_COST_EXPLORER_DISABLED:
    "AWS Cost Explorer analytics is disabled by server configuration.",
  AWS_CLOUDWATCH_DISABLED:
    "AWS CloudWatch monitoring is disabled by server configuration.",
  AWS_COST_EXPLORER_NOT_ENABLED:
    "AWS Cost Explorer is not activated in AWS Billing & Cost Management for this account.",
  AWS_BILLING_UNAVAILABLE:
    "AWS billing records are not yet available for this period (new accounts can take up to 24 hours).",
  CLOUD_API_BUDGET_EXCEEDED:
    "Daily application request limit reached for this AWS API. Showing cached data if available.",
  UNSUPPORTED_MONITORING_RESOURCE:
    "CloudWatch monitoring refresh is only available for AWS-imported EC2, RDS, and S3 resources.",
  AWS_INTEGRATION_MODE_UNSAFE:
    "Server AWS authentication mode must be set to delegated STS AssumeRole.",
  AWS_ROLE_NOT_ALLOWED:
    "This IAM Role ARN or AWS account is not permitted by the server allowlist.",
  AWS_EXTERNAL_ID_NOT_ENFORCED:
    "Target IAM role allowed STS AssumeRole without the required connection External ID. Restrict your IAM trust policy StringEquals condition and retry.",
  AWS_ACCESS_DENIED:
    "AWS denied AssumeRole or read-only access. Check the trust policy External ID and IAM permissions.",
  AWS_ACCOUNT_MISMATCH:
    "The verified AWS account ID does not match the IAM Role ARN target account.",
  AWS_THROTTLED: "AWS STS rate-limited verification requests. Wait a moment and retry.",
  AWS_CONFIGURATION_ERROR:
    "Backend AWS STS credentials or region configuration cannot verify this role.",
  AWS_CONNECTION_FAILED:
    "Unable to establish temporary AWS STS credentials. Verify role configuration and network connectivity.",
  AWS_DISCOVERY_PARTIAL:
    "Some AWS services or regions returned partial results. Existing synced resources were left intact.",
  CLOUD_CONNECTION_NOT_FOUND:
    "The requested cloud connection no longer exists or is unavailable.",
  CLOUD_CONNECTION_NOT_VERIFIED:
    "Verify this AWS IAM Role and External ID before running discovery, import, or synchronization.",
  DUPLICATE_CLOUD_CONNECTION:
    "An AWS connection already exists for this AWS account in your workspace.",
  DISCOVERY_PREVIEW_EXPIRED:
    "This discovery preview has expired. Run Discover Resources again before importing.",
  DISCOVERY_PREVIEW_STALE:
    "Connection configuration changed after discovery. Run Discover Resources again before importing.",
  CLOUD_SYNC_IN_PROGRESS:
    "Another discovery import or synchronization operation is already running for this connection.",
  RATE_LIMIT_EXCEEDED:
    "Too many requests were sent in a short window. Wait a moment and retry.",
  NETWORK_ERROR: "Unable to reach the InfraLens API. Verify connectivity and retry.",
  REQUEST_ABORTED: "The request was cancelled.",
};

export function getFriendlyErrorMessage(
  error: unknown,
  fallback = "An unexpected error occurred. Please try again.",
): string {
  if (error instanceof ApiClientError) {
    if (
      error.code === "AWS_ACCESS_DENIED" &&
      (error.message.includes("ce:GetCostAndUsage") ||
        error.message.includes("cloudwatch:GetMetricData"))
    ) {
      return error.message;
    }

    const mapped = FRIENDLY_ERROR_MESSAGES[error.code];
    if (mapped) {
      return mapped;
    }

    if (error.isNetworkError) {
      return FRIENDLY_ERROR_MESSAGES["NETWORK_ERROR"];
    }

    if (error.statusCode >= 500) {
      return "The server could not complete this request right now. Please try again.";
    }

    return error.message || fallback;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

export function getErrorCode(error: unknown): string | undefined {
  return error instanceof ApiClientError ? error.code : undefined;
}
