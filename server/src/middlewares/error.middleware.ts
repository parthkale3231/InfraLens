import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { ZodError } from "zod";
import { logger } from "../config/logger.js";
import { AppError } from "../errors/AppError.js";
import { sendError } from "../utils/apiResponse.js";

interface ResolvedError {
  statusCode: number;
  code: string;
  message: string;
  isUnexpected: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isMongoDuplicateKeyError(err: unknown): boolean {
  if (!isRecord(err)) {
    return false;
  }

  if (err["code"] === 11000) {
    return true;
  }

  const cause = err["cause"];
  return isRecord(cause) && cause["code"] === 11000;
}

function isInvalidJsonError(err: unknown): boolean {
  if (!(err instanceof SyntaxError) || !isRecord(err)) {
    return false;
  }

  return (
    err["type"] === "entity.parse.failed" ||
    err["status"] === 400 ||
    err["statusCode"] === 400
  );
}

function isPayloadTooLargeError(err: unknown): boolean {
  if (!isRecord(err)) {
    return false;
  }

  return (
    err["type"] === "entity.too.large" ||
    err["status"] === 413 ||
    err["statusCode"] === 413 ||
    err["name"] === "PayloadTooLargeError"
  );
}

function formatZodError(err: ZodError): string {
  if (err.issues.length === 0) {
    return "Request validation failed";
  }

  return err.issues
    .map((issue) => {
      const path = issue.path.join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join("; ");
}

function sanitizeLogString(value: string): string {
  return value
    .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "[REDACTED_MONGODB_URI]")
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@\S+/gi, "[REDACTED_URI]")
    .replace(
      /\b(password|token|secret|authorization|api[_-]?key|access[_-]?key[_-]?id|secret[_-]?access[_-]?key|session[_-]?token|x-amz-security-token)\s*([:=])\s*\S+/gi,
      "$1$2[REDACTED]",
    )
    .replace(/AWS4-HMAC-SHA256\s+[^\s"']+/gi, "[REDACTED_AWS_SIGV4]")
    .replace(/\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY_ID]");
}

const CLIENT_HTTP_ERROR_MAP = new Map<number, { code: string; defaultMessage: string }>([
  [400, { code: "BAD_REQUEST", defaultMessage: "Bad request" }],
  [401, { code: "UNAUTHORIZED", defaultMessage: "Unauthorized" }],
  [403, { code: "FORBIDDEN", defaultMessage: "Forbidden" }],
  [404, { code: "NOT_FOUND", defaultMessage: "Resource not found" }],
  [405, { code: "METHOD_NOT_ALLOWED", defaultMessage: "Method not allowed" }],
  [409, { code: "CONFLICT", defaultMessage: "Resource conflict" }],
  [
    415,
    {
      code: "UNSUPPORTED_MEDIA_TYPE",
      defaultMessage: "Unsupported media type or encoding",
    },
  ],
  [422, { code: "UNPROCESSABLE_ENTITY", defaultMessage: "Unprocessable entity" }],
  [429, { code: "TOO_MANY_REQUESTS", defaultMessage: "Too many requests" }],
]);

function resolveClientHttpError(err: unknown): ResolvedError | null {
  if (!(err instanceof Error) || !isRecord(err)) {
    return null;
  }

  const rawStatus =
    typeof err["statusCode"] === "number"
      ? err["statusCode"]
      : typeof err["status"] === "number"
        ? err["status"]
        : undefined;

  if (
    rawStatus === undefined ||
    !Number.isInteger(rawStatus) ||
    rawStatus < 400 ||
    rawStatus > 499
  ) {
    return null;
  }

  const mapped = CLIENT_HTTP_ERROR_MAP.get(rawStatus) ?? {
    code: "CLIENT_ERROR",
    defaultMessage: "Client request error",
  };
  const message =
    err["expose"] === true && err.message.trim().length > 0
      ? err.message
      : mapped.defaultMessage;

  return {
    statusCode: rawStatus,
    code: mapped.code,
    message,
    isUnexpected: false,
  };
}

function resolveError(err: unknown): ResolvedError {
  if (err instanceof AppError) {
    const validStatus =
      Number.isInteger(err.statusCode) && err.statusCode >= 400 && err.statusCode <= 599
        ? err.statusCode
        : 500;

    return {
      statusCode: validStatus,
      code: err.code,
      message: err.message,
      isUnexpected: validStatus >= 500,
    };
  }

  if (err instanceof ZodError) {
    return {
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: formatZodError(err),
      isUnexpected: false,
    };
  }

  if (err instanceof mongoose.Error.CastError) {
    return {
      statusCode: 400,
      code: "INVALID_ID",
      message: "Invalid resource identifier",
      isUnexpected: false,
    };
  }

  if (err instanceof mongoose.Error.ValidationError) {
    return {
      statusCode: 400,
      code: "DATABASE_VALIDATION_ERROR",
      message: "Database validation failed",
      isUnexpected: false,
    };
  }

  if (isMongoDuplicateKeyError(err)) {
    return {
      statusCode: 409,
      code: "DUPLICATE_RESOURCE",
      message: "Resource already exists",
      isUnexpected: false,
    };
  }

  if (isInvalidJsonError(err)) {
    return {
      statusCode: 400,
      code: "INVALID_JSON",
      message: "Malformed JSON request body",
      isUnexpected: false,
    };
  }

  if (isPayloadTooLargeError(err)) {
    return {
      statusCode: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: "Request body exceeds maximum allowed size",
      isUnexpected: false,
    };
  }

  const clientHttpError = resolveClientHttpError(err);
  if (clientHttpError) {
    return clientHttpError;
  }

  return {
    statusCode: 500,
    code: "INTERNAL_SERVER_ERROR",
    message: "An unexpected internal server error occurred",
    isUnexpected: true,
  };
}

/**
 * Global Express 5 error-handling middleware translating known operational,
 * validation, parser, and database errors into safe standardized API responses.
 */
export function errorMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const safePath = req.originalUrl.split("?")[0] ?? req.path;

  if (res.headersSent) {
    logger.error(
      {
        method: req.method,
        path: safePath,
        errorName: err instanceof Error ? err.name : "UnknownError",
      },
      "Error received after response headers were already sent",
    );
    next(err);
    return;
  }

  const resolved = resolveError(err);

  const logContext = {
    method: req.method,
    path: safePath,
    statusCode: resolved.statusCode,
    errorCode: resolved.code,
    errorName: err instanceof Error ? err.name : "UnknownError",
  };

  if (resolved.isUnexpected) {
    logger.error(
      {
        ...logContext,
        ...(err instanceof Error && {
          errorMessage: sanitizeLogString(err.message),
          ...(err.stack && { stack: sanitizeLogString(err.stack) }),
        }),
      },
      "Unhandled internal server error",
    );
  } else {
    logger.warn(logContext, resolved.message);
  }

  sendError(res, resolved.message, resolved.code, resolved.statusCode);
}
