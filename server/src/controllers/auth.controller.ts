import { loginSchema, registerSchema } from "@infralens/shared";
import type { Request, Response } from "express";
import { env } from "../config/env.js";
import { AppError } from "../errors/AppError.js";
import { loginUser, logoutUser, registerUser } from "../services/auth.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { clearAuthCookie, setAuthCookie } from "../utils/cookie.js";

function extractOptionalAuthCookie(req: Request): string | undefined {
  const cookies: unknown = req.cookies;
  if (typeof cookies !== "object" || cookies === null) {
    return undefined;
  }

  const value: unknown = (cookies as Record<string, unknown>)[env.AUTH_COOKIE_NAME];
  return typeof value === "string" ? value : undefined;
}

export async function register(req: Request, res: Response): Promise<void> {
  const input = registerSchema.parse(req.body);
  const { user, accessToken } = await registerUser(input);

  res.setHeader("Cache-Control", "no-store");
  setAuthCookie(res, accessToken);
  sendSuccess(res, "Account created successfully", { user }, 201);
}

export async function login(req: Request, res: Response): Promise<void> {
  const input = loginSchema.parse(req.body);
  const { user, accessToken } = await loginUser(input);

  res.setHeader("Cache-Control", "no-store");
  setAuthCookie(res, accessToken);
  sendSuccess(res, "Logged in successfully", { user }, 200);
}

export async function logout(req: Request, res: Response): Promise<void> {
  const rawToken = extractOptionalAuthCookie(req);
  await logoutUser(rawToken);

  res.setHeader("Cache-Control", "no-store");
  clearAuthCookie(res);
  sendSuccess(res, "Logged out successfully", null, 200);
}

export function getCurrentUser(req: Request, res: Response): void {
  res.setHeader("Cache-Control", "no-store");

  if (!req.user) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  sendSuccess(res, "Current user retrieved", { user: req.user }, 200);
}
