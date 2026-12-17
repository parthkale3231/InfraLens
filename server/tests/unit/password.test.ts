import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../../src/utils/password.js";

describe("password utilities", () => {
  it("hashes passwords with Argon2id and differs from plaintext", async () => {
    const plaintext = "InfraLens#Passphrase2026!";
    const hash = await hashPassword(plaintext);

    expect(hash).not.toBe(plaintext);
    expect(hash).toMatch(/^\$argon2id\$v=\d+\$m=19456,t=2,p=1\$/);
  });

  it("verifies matching passwords and rejects incorrect passwords", async () => {
    const plaintext = "CorrectHorseBatteryStaple!";
    const hash = await hashPassword(plaintext);

    expect(await verifyPassword(hash, plaintext)).toBe(true);
    expect(await verifyPassword(hash, "WrongPassword123!")).toBe(false);
  });

  it("generates unique random salts for identical passwords", async () => {
    const plaintext = "SamePassphrase123456!";
    const firstHash = await hashPassword(plaintext);
    const secondHash = await hashPassword(plaintext);

    expect(firstHash).not.toBe(secondHash);
    expect(await verifyPassword(firstHash, plaintext)).toBe(true);
    expect(await verifyPassword(secondHash, plaintext)).toBe(true);
  });

  it("hashes passwords resembling encoded Argon2 prefixes and safely handles malformed hashes", async () => {
    const hashLikePassword = "$argon2id$v=19$m=19456,t=2,p=1$UserPassphrase!";
    const derivedHash = await hashPassword(hashLikePassword);

    expect(derivedHash).not.toBe(hashLikePassword);
    expect(await verifyPassword(derivedHash, hashLikePassword)).toBe(true);
    expect(await verifyPassword("not-an-argon2-hash", "ValidPassphrase12345!")).toBe(
      false,
    );
    expect(await verifyPassword(derivedHash, "")).toBe(false);
  });
});
