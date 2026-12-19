import type { CookieOptions, Response } from "express";
import { env } from "../config/env.js";

function getBaseAuthCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.AUTH_COOKIE_SECURE ?? env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  };
}

/**
 * Attaches the signed session JWT in an HTTP-only cookie aligned with JWT lifetime.
 */
export function setAuthCookie(res: Response, token: string): void {
  res.cookie(env.AUTH_COOKIE_NAME, token, {
    ...getBaseAuthCookieOptions(),
    maxAge: env.JWT_EXPIRES_IN_SECONDS * 1000,
  });
}

/**
 * Clears the authentication cookie using matching scope options.
 */
export function clearAuthCookie(res: Response): void {
  res.clearCookie(env.AUTH_COOKIE_NAME, getBaseAuthCookieOptions());
}
