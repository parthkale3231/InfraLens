import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../errors/AppError.js";

export interface AccessTokenPayloadInput {
  userId: string;
  tokenVersion: number;
}

export interface VerifiedAccessToken {
  sub: string;
  tokenVersion: number;
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}

const ACCESS_TOKEN_ALGORITHM = "HS256";
const ALLOWED_TOKEN_ALGORITHMS: jwt.Algorithm[] = [ACCESS_TOKEN_ALGORITHM];

const verifiedClaimsSchema = z.object({
  sub: z.string().trim().min(1),
  tokenVersion: z.number().int().nonnegative(),
  iat: z.number().int().nonnegative(),
  exp: z.number().int().positive(),
  iss: z.string().min(1),
  aud: z.string().min(1),
});

/**
 * Generates a signed HS256 JWT containing only essential identity and
 * session-revocation claims.
 */
export function generateAccessToken(input: AccessTokenPayloadInput): string {
  return jwt.sign(
    {
      tokenVersion: input.tokenVersion,
    },
    env.JWT_SECRET,
    {
      algorithm: ACCESS_TOKEN_ALGORITHM,
      subject: input.userId,
      expiresIn: env.JWT_EXPIRES_IN_SECONDS,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    },
  );
}

/**
 * Verifies an access token signature, algorithm, expiration, issuer,
 * audience, and decoded claim structure.
 */
export function verifyAccessToken(token: string): VerifiedAccessToken {
  if (!token.trim()) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(token, env.JWT_SECRET, {
      algorithms: ALLOWED_TOKEN_ALGORITHMS,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
  } catch {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  if (typeof decoded === "string") {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  const parsed = verifiedClaimsSchema.safeParse(decoded);
  if (
    !parsed.success ||
    parsed.data.iss !== env.JWT_ISSUER ||
    parsed.data.aud !== env.JWT_AUDIENCE
  ) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  return parsed.data;
}
