import crypto from "node:crypto";
import argon2 from "argon2";

export const ARGON2ID_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

const ARGON2_PHC_PREFIX = /^\$argon2(?:id|i|d)\$v=\d+\$m=\d+,t=\d+,p=\d+\$/;

let dummyPasswordHashPromise: Promise<string> | null = null;

/**
 * Hashes a plaintext password using Argon2id with explicit work factors.
 * Refuses to double-hash an already formatted Argon2 PHC string.
 */
export async function hashPassword(plainPassword: string): Promise<string> {
  if (!plainPassword) {
    throw new Error("Password must not be empty");
  }

  if (ARGON2_PHC_PREFIX.test(plainPassword)) {
    throw new Error("Refusing to double-hash an already hashed password");
  }

  return argon2.hash(plainPassword, ARGON2ID_OPTIONS);
}

/**
 * Verifies a plaintext password against a stored Argon2 hash without
 * exposing internal hashing library exceptions.
 */
export async function verifyPassword(
  passwordHash: string,
  plainPassword: string,
): Promise<boolean> {
  if (!passwordHash || !plainPassword || !ARGON2_PHC_PREFIX.test(passwordHash)) {
    return false;
  }

  try {
    return await argon2.verify(passwordHash, plainPassword);
  } catch {
    return false;
  }
}

/**
 * Returns a cached Argon2id hash for constant-work timing mitigation
 * when verifying login attempts against nonexistent accounts.
 */
export async function getDummyPasswordHash(): Promise<string> {
  if (!dummyPasswordHashPromise) {
    const randomInput = crypto.randomBytes(32).toString("hex");
    dummyPasswordHashPromise = argon2.hash(randomInput, ARGON2ID_OPTIONS);
  }

  return dummyPasswordHashPromise;
}
