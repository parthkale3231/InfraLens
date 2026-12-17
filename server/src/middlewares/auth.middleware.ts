import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { isDatabaseConnected } from "../config/database.js";
import { env } from "../config/env.js";
import { AppError } from "../errors/AppError.js";
import { UserModel } from "../models/user.model.js";
import { verifyAccessToken } from "../utils/token.js";

function extractAuthCookie(req: Request): string {
  const cookies: unknown = req.cookies;
  if (typeof cookies !== "object" || cookies === null) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  const token: unknown = (cookies as Record<string, unknown>)[env.AUTH_COOKIE_NAME];
  if (typeof token !== "string" || !token.trim()) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  return token;
}

/**
 * Verifies the HTTP-only session cookie, validates JWT claims against
 * persisted user state (active status and tokenVersion), and attaches req.user.
 */
export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractAuthCookie(req);
  const claims = verifyAccessToken(token);

  if (!mongoose.isValidObjectId(claims.sub)) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  if (!isDatabaseConnected()) {
    throw new AppError("Service temporarily unavailable", 503, "SERVICE_UNAVAILABLE");
  }

  const user = await UserModel.findById(claims.sub)
    .select("name email isActive tokenVersion createdAt")
    .lean();

  if (!user || !user.isActive || user.tokenVersion !== claims.tokenVersion) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  req.user = {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    createdAt: user.createdAt.toISOString(),
  };

  next();
}
