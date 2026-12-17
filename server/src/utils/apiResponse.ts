import type { Response } from "express";

export interface ApiSuccessResponse<T> {
  success: true;
  message: string;
  data: T;
  timestamp: string;
}

export interface ApiErrorResponse {
  success: false;
  message: string;
  code: string;
  timestamp: string;
}

const NO_BODY_STATUS_CODES = new Set([204, 205, 304]);

/**
 * Sends a standardized JSON success response, or an empty body for
 * status codes that forbid response bodies (204, 205, 304).
 */
export function sendSuccess<T = null>(
  res: Response,
  message: string,
  data?: T,
  statusCode = 200,
): Response {
  if (NO_BODY_STATUS_CODES.has(statusCode)) {
    return res.status(statusCode).end();
  }

  const response: ApiSuccessResponse<T | null> = {
    success: true,
    message,
    data: data === undefined ? null : data,
    timestamp: new Date().toISOString(),
  };

  return res.status(statusCode).json(response);
}

/**
 * Sends a standardized JSON error response, or an empty body for
 * status codes that forbid response bodies (204, 205, 304).
 */
export function sendError(
  res: Response,
  message: string,
  code: string,
  statusCode = 500,
): Response {
  if (NO_BODY_STATUS_CODES.has(statusCode)) {
    return res.status(statusCode).end();
  }

  const response: ApiErrorResponse = {
    success: false,
    message,
    code,
    timestamp: new Date().toISOString(),
  };

  return res.status(statusCode).json(response);
}
