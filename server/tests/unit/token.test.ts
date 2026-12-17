import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import { env } from "../../src/config/env.js";
import { AppError } from "../../src/errors/AppError.js";
import { generateAccessToken, verifyAccessToken } from "../../src/utils/token.js";

describe("JWT token utilities", () => {
  it("generates and verifies a valid HS256 access token with expected claims", () => {
    const token = generateAccessToken({
      userId: "65f1a2b3c4d5e6f7a8b9c0d1",
      tokenVersion: 0,
    });

    const claims = verifyAccessToken(token);

    expect(claims.sub).toBe("65f1a2b3c4d5e6f7a8b9c0d1");
    expect(claims.tokenVersion).toBe(0);
    expect(claims.iss).toBe(env.JWT_ISSUER);
    expect(claims.aud).toBe(env.JWT_AUDIENCE);
    expect(claims.exp).toBeGreaterThan(claims.iat);
  });

  it("rejects tokens signed with an invalid signature", () => {
    const forgedToken = jwt.sign(
      { tokenVersion: 0 },
      "completely-different-secret-key-at-least-32-chars",
      {
        algorithm: "HS256",
        subject: "65f1a2b3c4d5e6f7a8b9c0d1",
        expiresIn: 300,
        issuer: env.JWT_ISSUER,
        audience: env.JWT_AUDIENCE,
      },
    );

    expect(() => verifyAccessToken(forgedToken)).toThrowError(AppError);
  });

  it("rejects expired tokens", () => {
    const expiredToken = jwt.sign(
      {
        tokenVersion: 0,
        iat: Math.floor(Date.now() / 1000) - 600,
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      env.JWT_SECRET,
      {
        algorithm: "HS256",
        subject: "65f1a2b3c4d5e6f7a8b9c0d1",
        issuer: env.JWT_ISSUER,
        audience: env.JWT_AUDIENCE,
      },
    );

    expect(() => verifyAccessToken(expiredToken)).toThrowError(AppError);
  });

  it("rejects tokens with an invalid issuer", () => {
    const wrongIssuerToken = jwt.sign({ tokenVersion: 0 }, env.JWT_SECRET, {
      algorithm: "HS256",
      subject: "65f1a2b3c4d5e6f7a8b9c0d1",
      expiresIn: 300,
      issuer: "rogue-issuer",
      audience: env.JWT_AUDIENCE,
    });

    expect(() => verifyAccessToken(wrongIssuerToken)).toThrowError(AppError);
  });

  it("rejects tokens with an invalid audience", () => {
    const wrongAudienceToken = jwt.sign({ tokenVersion: 0 }, env.JWT_SECRET, {
      algorithm: "HS256",
      subject: "65f1a2b3c4d5e6f7a8b9c0d1",
      expiresIn: 300,
      issuer: env.JWT_ISSUER,
      audience: "rogue-client",
    });

    expect(() => verifyAccessToken(wrongAudienceToken)).toThrowError(AppError);
  });

  it("rejects tokens signed with an unexpected algorithm", () => {
    const wrongAlgToken = jwt.sign({ tokenVersion: 0 }, env.JWT_SECRET, {
      algorithm: "HS512",
      subject: "65f1a2b3c4d5e6f7a8b9c0d1",
      expiresIn: 300,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });

    const unsignedHeader = Buffer.from(
      JSON.stringify({ alg: "none", typ: "JWT" }),
    ).toString("base64url");
    const unsignedPayload = Buffer.from(
      JSON.stringify({
        sub: "65f1a2b3c4d5e6f7a8b9c0d1",
        tokenVersion: 0,
        iss: env.JWT_ISSUER,
        aud: env.JWT_AUDIENCE,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 300,
      }),
    ).toString("base64url");
    const noneAlgToken = `${unsignedHeader}.${unsignedPayload}.`;

    expect(() => verifyAccessToken(wrongAlgToken)).toThrowError(AppError);
    expect(() => verifyAccessToken(noneAlgToken)).toThrowError(AppError);
  });

  it("rejects tokens with malformed claims", () => {
    const missingSubToken = jwt.sign({ tokenVersion: 0 }, env.JWT_SECRET, {
      algorithm: "HS256",
      expiresIn: 300,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });

    const negativeVersionToken = jwt.sign({ tokenVersion: -1 }, env.JWT_SECRET, {
      algorithm: "HS256",
      subject: "65f1a2b3c4d5e6f7a8b9c0d1",
      expiresIn: 300,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });

    expect(() => verifyAccessToken(missingSubToken)).toThrowError(AppError);
    expect(() => verifyAccessToken(negativeVersionToken)).toThrowError(AppError);
  });
});
