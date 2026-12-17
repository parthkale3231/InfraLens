import type { Request } from "express";
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { AppError } from "../../src/errors/AppError.js";
import {
  buildOwnedResourceFilter,
  buildOwnedScopeFilter,
  getAuthenticatedUser,
  getAuthenticatedUserId,
} from "../../src/utils/authorization.js";

function createMockRequest(overrides: Partial<Request> = {}): Request {
  return {
    body: {},
    query: {},
    params: {},
    headers: {},
    ...overrides,
  } as Request;
}

describe("authorization utilities", () => {
  const validUserId = new mongoose.Types.ObjectId().toString();
  const validResourceId = new mongoose.Types.ObjectId().toString();
  const attackerId = new mongoose.Types.ObjectId().toString();

  it("extracts verified identity strictly from req.user and ignores body/query/headers", () => {
    const req = createMockRequest({
      user: {
        id: validUserId,
        name: "Parth Kale",
        email: "parth@example.com",
        createdAt: "2026-12-17T12:00:00.000Z",
      },
      body: { ownerId: attackerId },
      query: { ownerId: attackerId },
      headers: { "x-user-id": attackerId },
    });

    expect(getAuthenticatedUserId(req)).toBe(validUserId);
    expect(getAuthenticatedUser(req).email).toBe("parth@example.com");
  });

  it("rejects missing or malformed authenticated user context with 401 UNAUTHORIZED", () => {
    const missingUserReq = createMockRequest({
      body: { ownerId: attackerId },
    });
    const invalidIdReq = createMockRequest({
      user: {
        id: "not-an-object-id",
        name: "Parth Kale",
        email: "parth@example.com",
        createdAt: "2026-12-17T12:00:00.000Z",
      },
    });

    expect(() => getAuthenticatedUserId(missingUserReq)).toThrowError(AppError);
    try {
      getAuthenticatedUserId(missingUserReq);
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).statusCode).toBe(401);
      expect((error as AppError).code).toBe("UNAUTHORIZED");
    }

    expect(() => getAuthenticatedUser(invalidIdReq)).toThrowError(AppError);
  });

  it("builds validated single-resource ownership filters", () => {
    const filter = buildOwnedResourceFilter(validResourceId, validUserId);
    expect(filter).toEqual({
      _id: validResourceId,
      ownerId: validUserId,
    });

    try {
      buildOwnedResourceFilter("invalid-id", validUserId);
      expect.unreachable("Expected invalid resourceId to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).statusCode).toBe(400);
      expect((error as AppError).code).toBe("INVALID_ID");
    }

    try {
      buildOwnedResourceFilter(validResourceId, "invalid-owner");
      expect.unreachable("Expected invalid ownerId to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).statusCode).toBe(401);
      expect((error as AppError).code).toBe("UNAUTHORIZED");
    }
  });

  it("scopes list filters to trusted ownerId and prevents caller ownerId override", () => {
    const untrustedInput = {
      status: "CRITICAL",
      ownerId: attackerId,
    } as unknown as { status: string };

    const scoped = buildOwnedScopeFilter<{ status: string }>(validUserId, untrustedInput);

    expect(scoped).toEqual({
      status: "CRITICAL",
      ownerId: validUserId,
    });
    expect(scoped.ownerId).not.toBe(attackerId);
  });
});
