import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { env } from "../config/env.js";
import { sendError } from "../utils/apiResponse.js";

export interface AuthRateLimiterOptions {
  windowMs: number;
  limit: number;
}

const DEFAULT_AUTH_WINDOW_MS = 15 * 60 * 1000;
const PRODUCTION_AUTH_LIMIT = 10;
const TEST_AUTH_LIMIT = 100;

/**
 * Creates an in-memory express-rate-limit middleware returning standardized
 * HTTP 429 JSON error payloads. Suitable for single-instance deployment.
 */
export function createAuthRateLimiter(options: AuthRateLimiterOptions): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => {
      sendError(
        res,
        "Too many authentication attempts. Please try again later.",
        "RATE_LIMIT_EXCEEDED",
        429,
      );
    },
  });
}

export const registerRateLimiter = createAuthRateLimiter({
  windowMs: DEFAULT_AUTH_WINDOW_MS,
  limit: env.NODE_ENV === "test" ? TEST_AUTH_LIMIT : PRODUCTION_AUTH_LIMIT,
});

export const loginRateLimiter = createAuthRateLimiter({
  windowMs: DEFAULT_AUTH_WINDOW_MS,
  limit: env.NODE_ENV === "test" ? TEST_AUTH_LIMIT : PRODUCTION_AUTH_LIMIT,
});

export const cloudOperationRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: env.NODE_ENV === "test" ? 120 : 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (_req, res) => {
    sendError(
      res,
      "Too many cloud discovery or synchronization requests. Please wait a moment and retry.",
      "RATE_LIMIT_EXCEEDED",
      429,
    );
  },
});
