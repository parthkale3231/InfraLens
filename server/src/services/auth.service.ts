import type { LoginInput, RegisterInput } from "@infralens/shared";
import mongoose from "mongoose";
import { isDatabaseConnected } from "../config/database.js";
import { AppError } from "../errors/AppError.js";
import { UserModel, type SafeUserDto, type UserDocument } from "../models/user.model.js";
import { getDummyPasswordHash, hashPassword, verifyPassword } from "../utils/password.js";
import { generateAccessToken, verifyAccessToken } from "../utils/token.js";

export interface AuthSessionResult {
  user: SafeUserDto;
  accessToken: string;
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

function toSafeUserDto(user: UserDocument): SafeUserDto {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    createdAt: user.createdAt.toISOString(),
  };
}

/**
 * Registers a new user account with Argon2id password hashing and returns
 * a sanitized user DTO paired with a signed session JWT.
 */
export async function registerUser(input: RegisterInput): Promise<AuthSessionResult> {
  const existingUser = await UserModel.exists({ email: input.email });
  if (existingUser) {
    throw new AppError(
      "An account with this email already exists",
      409,
      "EMAIL_ALREADY_EXISTS",
    );
  }

  const passwordHash = await hashPassword(input.password);

  let createdUser: UserDocument;
  try {
    createdUser = await UserModel.create({
      name: input.name,
      email: input.email,
      passwordHash,
    });
  } catch (error: unknown) {
    if (isMongoDuplicateKeyError(error)) {
      throw new AppError(
        "An account with this email already exists",
        409,
        "EMAIL_ALREADY_EXISTS",
      );
    }

    throw error;
  }

  const accessToken = generateAccessToken({
    userId: createdUser._id.toString(),
    tokenVersion: createdUser.tokenVersion,
  });

  return {
    user: toSafeUserDto(createdUser),
    accessToken,
  };
}

/**
 * Authenticates a user using email and password while defending against
 * user-enumeration via uniform errors and constant-work dummy verification.
 */
export async function loginUser(input: LoginInput): Promise<AuthSessionResult> {
  const user = await UserModel.findOne({ email: input.email }).select("+passwordHash");

  if (!user) {
    await verifyPassword(await getDummyPasswordHash(), input.password);
    throw new AppError("Invalid email or password", 401, "INVALID_CREDENTIALS");
  }

  const passwordMatches = await verifyPassword(user.passwordHash, input.password);
  if (!passwordMatches || !user.isActive) {
    throw new AppError("Invalid email or password", 401, "INVALID_CREDENTIALS");
  }

  await UserModel.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });

  const accessToken = generateAccessToken({
    userId: user._id.toString(),
    tokenVersion: user.tokenVersion,
  });

  return {
    user: toSafeUserDto(user),
    accessToken,
  };
}

/**
 * Revokes the authenticated user's active JWTs server-side by incrementing
 * tokenVersion for the token's subject. Safe and idempotent on repeated calls.
 */
export async function logoutUser(rawToken?: string): Promise<void> {
  if (!rawToken || !rawToken.trim()) {
    return;
  }

  let claims;
  try {
    claims = verifyAccessToken(rawToken);
  } catch {
    return;
  }

  if (!mongoose.isValidObjectId(claims.sub)) {
    return;
  }

  if (!isDatabaseConnected()) {
    throw new AppError("Service temporarily unavailable", 503, "SERVICE_UNAVAILABLE");
  }

  await UserModel.updateOne(
    { _id: claims.sub, tokenVersion: claims.tokenVersion },
    { $inc: { tokenVersion: 1 } },
  );
}
