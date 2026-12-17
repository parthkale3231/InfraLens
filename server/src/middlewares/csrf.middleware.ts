import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { AppError } from "../errors/AppError.js";

const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function isExpectedOriginHeader(candidateOrigin: string): boolean {
  try {
    const parsedCandidate = new URL(candidateOrigin);
    const parsedClient = new URL(env.CLIENT_URL);
    return (
      parsedCandidate.origin === candidateOrigin &&
      parsedCandidate.origin === parsedClient.origin
    );
  } catch {
    return false;
  }
}

function isExpectedRefererHeader(candidateUrl: string): boolean {
  try {
    return new URL(candidateUrl).origin === new URL(env.CLIENT_URL).origin;
  } catch {
    return false;
  }
}

/**
 * Enforces Origin/Referer matching (when supplied by browsers) and requires
 * a custom request header on state-changing authentication endpoints to prevent CSRF.
 */
export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_HTTP_METHODS.has(req.method)) {
    next();
    return;
  }

  const origin = req.get("origin");
  if (origin !== undefined) {
    if (!isExpectedOriginHeader(origin)) {
      next(new AppError("Cross-origin request rejected", 403, "CSRF_ORIGIN_FORBIDDEN"));
      return;
    }
  } else {
    const referer = req.get("referer");
    if (referer !== undefined && !isExpectedRefererHeader(referer)) {
      next(new AppError("Cross-origin request rejected", 403, "CSRF_ORIGIN_FORBIDDEN"));
      return;
    }
  }

  if (req.get("x-requested-with") !== "XMLHttpRequest") {
    next(
      new AppError(
        "Missing or invalid security request header",
        403,
        "CSRF_HEADER_MISSING",
      ),
    );
    return;
  }

  next();
}

/**
 * Rejects non-JSON request payloads (such as simple HTML form submissions) on
 * JSON-only authentication endpoints.
 */
export function requireJsonContentType(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (!req.is("application/json")) {
    next(
      new AppError(
        "Content-Type must be application/json",
        415,
        "UNSUPPORTED_MEDIA_TYPE",
      ),
    );
    return;
  }

  next();
}

/**
 * Rejects non-JSON Content-Type headers when a Content-Type header is provided,
 * while permitting bodyless requests such as POST /logout.
 */
export function requireOptionalJsonContentType(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (req.get("content-type") !== undefined && !req.is("application/json")) {
    next(
      new AppError(
        "Content-Type must be application/json",
        415,
        "UNSUPPORTED_MEDIA_TYPE",
      ),
    );
    return;
  }

  next();
}
