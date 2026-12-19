import { AppError } from "../../errors/AppError.js";

function getErrorProp(err: unknown, key: string): unknown {
  if (typeof err !== "object" || err === null) {
    return undefined;
  }
  return (err as Record<string, unknown>)[key];
}

export function getAwsErrorName(err: unknown): string {
  const name = getErrorProp(err, "name");
  if (typeof name === "string" && name.trim().length > 0) {
    return name.trim();
  }
  const code = getErrorProp(err, "Code") ?? getErrorProp(err, "code");
  if (typeof code === "string" && code.trim().length > 0) {
    return code.trim();
  }
  return "UnknownAwsError";
}

export function isAwsAccessDeniedError(err: unknown): boolean {
  const name = getAwsErrorName(err);
  const metadata = getErrorProp(err, "$metadata");
  const httpStatus = getErrorProp(metadata, "httpStatusCode");

  return (
    name === "AccessDenied" ||
    name === "AccessDeniedException" ||
    name === "UnauthorizedOperation" ||
    name === "AuthorizationError" ||
    name === "InvalidClientTokenId" ||
    name === "SignatureDoesNotMatch" ||
    httpStatus === 403
  );
}

export function isAwsThrottlingError(err: unknown): boolean {
  const name = getAwsErrorName(err);
  const metadata = getErrorProp(err, "$metadata");
  const httpStatus = getErrorProp(metadata, "httpStatusCode");

  return (
    name === "Throttling" ||
    name === "ThrottlingException" ||
    name === "TooManyRequestsException" ||
    name === "RequestLimitExceeded" ||
    name === "SlowDown" ||
    httpStatus === 429
  );
}

export function isAwsConfigurationError(err: unknown): boolean {
  const name = getAwsErrorName(err);
  return (
    name === "CredentialsProviderError" ||
    name === "RegionDisabledException" ||
    name === "InvalidParameterValue" ||
    name === "InvalidParameterValueException" ||
    name === "MalformedPolicyDocument" ||
    name === "MalformedPolicyDocumentException" ||
    name === "PackedPolicyTooLargeException"
  );
}

export function isAwsTimeoutOrNetworkError(err: unknown): boolean {
  const name = getAwsErrorName(err);
  return (
    name === "TimeoutError" ||
    name === "AbortError" ||
    name === "NetworkingError" ||
    name === "ECONNREFUSED" ||
    name === "ECONNRESET" ||
    name === "ETIMEDOUT" ||
    name === "ENOTFOUND" ||
    name === "EAI_AGAIN" ||
    name === "UnknownEndpoint"
  );
}

export function formatSafeServiceFailureMessage(service: string, err: unknown): string {
  if (isAwsAccessDeniedError(err)) {
    return `Read-only permission denied while checking AWS ${service}. Verify IAM policy actions for this resource type.`;
  }
  if (isAwsThrottlingError(err)) {
    return `AWS ${service} throttled read-only discovery requests. Retry shortly.`;
  }
  if (isAwsTimeoutOrNetworkError(err)) {
    return `Timed out or could not reach AWS ${service} endpoint cleanly.`;
  }
  if (isAwsConfigurationError(err)) {
    return `AWS ${service} configuration or region check failed cleanly.`;
  }
  const code = getAwsErrorName(err);
  return `AWS ${service} check failed (${code}).`;
}

export function mapStsAssumptionError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }

  if (isAwsThrottlingError(err)) {
    return new AppError(
      "AWS STS rate-limited role verification requests. Wait a moment and retry.",
      429,
      "AWS_THROTTLED",
    );
  }

  if (isAwsAccessDeniedError(err)) {
    return new AppError(
      "AWS STS denied role assumption. Verify IAM trust policy, backend source principal, and ExternalId condition.",
      403,
      "AWS_ACCESS_DENIED",
    );
  }

  if (isAwsConfigurationError(err)) {
    return new AppError(
      "Backend AWS STS credentials or regional configuration is not valid for role assumption.",
      502,
      "AWS_CONFIGURATION_ERROR",
    );
  }

  if (isAwsTimeoutOrNetworkError(err)) {
    return new AppError(
      "AWS STS connection timed out or could not be reached. Retry shortly.",
      502,
      "AWS_CONNECTION_FAILED",
    );
  }

  return new AppError(
    "Failed to establish temporary AWS credentials via STS AssumeRole.",
    502,
    "AWS_CONNECTION_FAILED",
  );
}
