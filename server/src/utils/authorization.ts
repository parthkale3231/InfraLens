import type { Request } from "express";
import mongoose from "mongoose";
import { AppError } from "../errors/AppError.js";
import type { SafeUserDto } from "../models/user.model.js";

export interface OwnedResourceFilter {
  _id: string;
  ownerId: string;
}

/**
 * Extracts the verified authenticated user attached by requireAuth middleware.
 * Never reads identity from request body, query, params, or custom headers.
 */
export function getAuthenticatedUser(req: Request): SafeUserDto {
  if (!req.user || !mongoose.isValidObjectId(req.user.id)) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  return req.user;
}

/**
 * Returns the server-verified ObjectId string of the authenticated user.
 */
export function getAuthenticatedUserId(req: Request): string {
  return getAuthenticatedUser(req).id;
}

/**
 * Builds a single-document ownership filter `{ _id, ownerId }` after validating
 * both resource and owner identifiers.
 */
export function buildOwnedResourceFilter(
  resourceId: string,
  ownerId: string,
): OwnedResourceFilter {
  if (!resourceId || !mongoose.isValidObjectId(resourceId)) {
    throw new AppError("Invalid resource identifier", 400, "INVALID_ID");
  }

  if (!ownerId || !mongoose.isValidObjectId(ownerId)) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  return {
    _id: resourceId.trim().toLowerCase(),
    ownerId: ownerId.trim().toLowerCase(),
  };
}

/**
 * Builds a collection query filter always scoped to the trusted ownerId,
 * preventing caller-supplied filter properties from overriding ownership.
 */
export function buildOwnedScopeFilter<
  TFilter extends Record<string, unknown> = Record<string, never>,
>(
  ownerId: string,
  filter?: Omit<TFilter, "ownerId">,
): Omit<TFilter, "ownerId"> & { ownerId: string } {
  if (!ownerId || !mongoose.isValidObjectId(ownerId)) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  return {
    ...(filter ?? ({} as Omit<TFilter, "ownerId">)),
    ownerId: ownerId.trim().toLowerCase(),
  };
}
