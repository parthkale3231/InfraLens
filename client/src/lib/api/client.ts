export interface ApiSuccessEnvelope<T> {
  success: true;
  message: string;
  data: T;
  timestamp: string;
}

export interface ApiErrorEnvelope {
  success: false;
  message: string;
  code: string;
  timestamp: string;
}

export interface ApiClientErrorOptions {
  statusCode: number;
  code: string;
  isNetworkError?: boolean;
  isAborted?: boolean;
  timestamp?: string;
}

export class ApiClientError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly isNetworkError: boolean;
  readonly isAborted: boolean;
  readonly timestamp?: string;

  constructor(message: string, options: ApiClientErrorOptions) {
    super(message);
    this.name = "ApiClientError";
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.isNetworkError = options.isNetworkError ?? false;
    this.isAborted = options.isAborted ?? false;
    this.timestamp = options.timestamp;
  }
}

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";

export interface ApiRequestOptions {
  method?: HttpMethod;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  baseUrl?: string;
  onUnauthorized?: (error: ApiClientError) => void;
}

const MUTATING_METHODS = new Set<HttpMethod>(["POST", "PUT", "PATCH", "DELETE"]);
const NO_BODY_STATUS_CODES = new Set([204, 205, 304]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isAbortException(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }

  return error instanceof DOMException && error.name === "AbortError";
}

export function resolveApiBaseUrl(overrideBaseUrl?: string): string {
  const configured =
    overrideBaseUrl ??
    (import.meta.env.VITE_API_BASE_URL as string | undefined) ??
    "/api/v1";

  const trimmed = configured.trim();
  if (!trimmed) {
    return "/api/v1";
  }

  return trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
}

function buildRequestUrl(path: string, baseUrl: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${baseUrl}${normalizedPath}`;
}

function parseErrorEnvelope(payload: unknown, statusCode: number): ApiClientError {
  if (
    isRecord(payload) &&
    payload["success"] === false &&
    typeof payload["message"] === "string"
  ) {
    return new ApiClientError(payload["message"], {
      statusCode,
      code: typeof payload["code"] === "string" ? payload["code"] : "API_ERROR",
      timestamp:
        typeof payload["timestamp"] === "string" ? payload["timestamp"] : undefined,
    });
  }

  return new ApiClientError(`Request failed with HTTP ${statusCode}`, {
    statusCode,
    code: statusCode === 401 ? "UNAUTHORIZED" : "HTTP_ERROR",
  });
}

async function executeFetch<T>(
  path: string,
  options: ApiRequestOptions,
  unwrapDataEnvelope: boolean,
): Promise<T> {
  const method = options.method ?? "GET";
  const baseUrl = resolveApiBaseUrl(options.baseUrl);
  const url = buildRequestUrl(path, baseUrl);

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...options.headers,
  };

  if (MUTATING_METHODS.has(method)) {
    headers["X-Requested-With"] = "XMLHttpRequest";
  }

  let bodyInit: BodyInit | undefined;
  if (options.body !== undefined) {
    if (options.body instanceof FormData) {
      bodyInit = options.body;
    } else {
      if (!headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }
      bodyInit = JSON.stringify(options.body);
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      credentials: "include",
      headers,
      body: bodyInit,
      signal: options.signal,
    });
  } catch (error: unknown) {
    if (isAbortException(error, options.signal)) {
      throw new ApiClientError("Request was aborted", {
        statusCode: 0,
        code: "REQUEST_ABORTED",
        isAborted: true,
      });
    }

    throw new ApiClientError("Unable to reach InfraLens API", {
      statusCode: 0,
      code: "NETWORK_ERROR",
      isNetworkError: true,
    });
  }

  if (NO_BODY_STATUS_CODES.has(response.status)) {
    if (!response.ok) {
      const err = new ApiClientError(`Request failed with HTTP ${response.status}`, {
        statusCode: response.status,
        code: "HTTP_ERROR",
      });
      if (err.statusCode === 401) {
        options.onUnauthorized?.(err);
      }
      throw err;
    }
    return undefined as T;
  }

  const rawText = await response.text();
  if (rawText.trim().length === 0) {
    if (!response.ok) {
      const err = new ApiClientError(`Request failed with HTTP ${response.status}`, {
        statusCode: response.status,
        code: response.status === 401 ? "UNAUTHORIZED" : "HTTP_ERROR",
      });
      if (err.statusCode === 401) {
        options.onUnauthorized?.(err);
      }
      throw err;
    }
    return undefined as T;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ApiClientError("Received non-JSON response from API server", {
      statusCode: response.status,
      code: "INVALID_RESPONSE",
    });
  }

  if (!response.ok) {
    const clientError = parseErrorEnvelope(parsed, response.status);
    if (clientError.statusCode === 401) {
      options.onUnauthorized?.(clientError);
    }
    throw clientError;
  }

  if (unwrapDataEnvelope) {
    if (isRecord(parsed) && parsed["success"] === true && "data" in parsed) {
      return parsed["data"] as T;
    }

    throw new ApiClientError("Unexpected API response envelope", {
      statusCode: response.status,
      code: "INVALID_RESPONSE",
    });
  }

  return parsed as T;
}

/**
 * Executes a request against a standard InfraLens API endpoint returning
 * `{ success: true, message, data, timestamp }` and unwraps `.data`.
 */
export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  return executeFetch<T>(path, options, true);
}

/**
 * Executes a request against an endpoint returning a top-level JSON structure
 * (such as `GET /api/v1/health`) without unwrapping `.data`.
 */
export async function apiRequestRaw<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  return executeFetch<T>(path, options, false);
}
