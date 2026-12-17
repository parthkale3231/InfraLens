import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import app from "../../src/app.js";
import {
  connectDatabase,
  disconnectDatabase,
  isDatabaseConnected,
} from "../../src/config/database.js";
import { env } from "../../src/config/env.js";
import { errorMiddleware } from "../../src/middlewares/error.middleware.js";
import { notFoundMiddleware } from "../../src/middlewares/notFound.middleware.js";
import { createAuthRateLimiter } from "../../src/middlewares/rateLimit.middleware.js";
import { UserModel } from "../../src/models/user.model.js";
import { createAuthRouter } from "../../src/routes/auth.routes.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";

const AUTH_TEST_DB_NAME = "infralens_auth_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const VALID_PASSWORD = "InfraLens#SecurePass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run auth integration tests against SRV/Atlas URI");
  }

  const parsed = new URL(uri);
  if (parsed.protocol !== "mongodb:" || !LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(`Refusing non-local MongoDB host: ${parsed.hostname}`);
  }
}

function getSetCookieHeaders(response: request.Response): string[] {
  const header = response.headers["set-cookie"];
  if (!header) {
    return [];
  }

  return Array.isArray(header) ? header : [header];
}

function extractSessionCookie(response: request.Response): string {
  const cookies = getSetCookieHeaders(response);
  const sessionCookie = cookies.find((item) =>
    item.startsWith(`${env.AUTH_COOKIE_NAME}=`),
  );

  if (!sessionCookie) {
    throw new Error("Expected authentication cookie to be set");
  }

  return sessionCookie;
}

describe("Authentication API integration", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: AUTH_TEST_DB_NAME });
  }, 120_000);

  beforeEach(async () => {
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected()) {
      await connectDatabase({ uri: mongoUri, dbName: AUTH_TEST_DB_NAME });
    }
    await UserModel.deleteMany({});
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (mongod) {
      await mongod.stop();
      mongod = null;
    }
  }, 30_000);

  describe("POST /api/v1/auth/register", () => {
    it("registers a new user, hashes password with Argon2id, sets HTTP-only cookie, and omits secrets", async () => {
      const response = await request(app)
        .post("/api/v1/auth/register")
        .set("Origin", env.CLIENT_URL)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "  Parth Kale  ",
          email: "  Parth.Kale@Example.COM ",
          password: VALID_PASSWORD,
        });

      expect(response.status).toBe(201);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toMatchObject({
        success: true,
        message: "Account created successfully",
        data: {
          user: {
            name: "Parth Kale",
            email: "parth.kale@example.com",
          },
        },
      });

      const userDto = response.body.data.user as Record<string, unknown>;
      expect(typeof userDto["id"]).toBe("string");
      expect(typeof userDto["createdAt"]).toBe("string");
      expect("password" in userDto).toBe(false);
      expect("passwordHash" in userDto).toBe(false);
      expect("tokenVersion" in userDto).toBe(false);
      expect("token" in response.body.data).toBe(false);
      expect("accessToken" in response.body.data).toBe(false);

      const sessionCookie = extractSessionCookie(response);
      expect(sessionCookie).toContain("HttpOnly");
      expect(sessionCookie).toContain("SameSite=Lax");
      expect(sessionCookie).toContain("Path=/");

      const storedUser = await UserModel.findOne({
        email: "parth.kale@example.com",
      }).select("+passwordHash");
      expect(storedUser).not.toBeNull();
      expect(storedUser?.passwordHash).toMatch(/^\$argon2id\$/);
      expect(storedUser?.passwordHash).not.toBe(VALID_PASSWORD);
    });

    it("rejects invalid email, missing name, short password, and unexpected protected fields", async () => {
      const invalidEmail = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "Parth Kale",
          email: "not-an-email",
          password: VALID_PASSWORD,
        });
      expect(invalidEmail.status).toBe(400);
      expect(invalidEmail.body.code).toBe("VALIDATION_ERROR");

      const missingName = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          email: "parth@example.com",
          password: VALID_PASSWORD,
        });
      expect(missingName.status).toBe(400);
      expect(missingName.body.code).toBe("VALIDATION_ERROR");

      const shortPassword = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "Parth Kale",
          email: "parth@example.com",
          password: "TooShort1!",
        });
      expect(shortPassword.status).toBe(400);
      expect(shortPassword.body.code).toBe("VALIDATION_ERROR");

      const protectedField = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "Parth Kale",
          email: "parth@example.com",
          password: VALID_PASSWORD,
          role: "admin",
          tokenVersion: 99,
        });
      expect(protectedField.status).toBe(400);
      expect(protectedField.body.code).toBe("VALIDATION_ERROR");
    });

    it("rejects duplicate and case-insensitive duplicate email registrations with HTTP 409", async () => {
      const first = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "Parth Kale",
          email: "parth@example.com",
          password: VALID_PASSWORD,
        });
      expect(first.status).toBe(201);

      const exactDup = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "Parth Duplicate",
          email: "parth@example.com",
          password: VALID_PASSWORD,
        });
      expect(exactDup.status).toBe(409);
      expect(exactDup.body.code).toBe("EMAIL_ALREADY_EXISTS");

      const caseDup = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "Parth Case Duplicate",
          email: "PARTH@EXAMPLE.COM",
          password: VALID_PASSWORD,
        });
      expect(caseDup.status).toBe(409);
      expect(caseDup.body.code).toBe("EMAIL_ALREADY_EXISTS");
    });
  });

  describe("POST /api/v1/auth/login", () => {
    it("authenticates valid credentials, sets HTTP-only cookie, and returns safe user DTO", async () => {
      await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "Parth Kale",
          email: "login.user@example.com",
          password: VALID_PASSWORD,
        });

      const loginResponse = await request(app)
        .post("/api/v1/auth/login")
        .set("Origin", env.CLIENT_URL)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          email: "  LOGIN.USER@example.com ",
          password: VALID_PASSWORD,
        });

      expect(loginResponse.status).toBe(200);
      expect(loginResponse.headers["cache-control"]).toBe("no-store");
      expect(loginResponse.body).toMatchObject({
        success: true,
        message: "Logged in successfully",
        data: {
          user: {
            name: "Parth Kale",
            email: "login.user@example.com",
          },
        },
      });

      const userDto = loginResponse.body.data.user as Record<string, unknown>;
      expect("passwordHash" in userDto).toBe(false);
      expect("tokenVersion" in userDto).toBe(false);

      const sessionCookie = extractSessionCookie(loginResponse);
      expect(sessionCookie).toContain("HttpOnly");
      expect(sessionCookie).toContain("SameSite=Lax");
      expect(sessionCookie).toContain("Path=/");

      const updatedUser = await UserModel.findOne({ email: "login.user@example.com" });
      expect(updatedUser?.lastLoginAt).toBeInstanceOf(Date);
    });

    it("returns uniform 401 INVALID_CREDENTIALS for wrong password, unknown email, and inactive account", async () => {
      await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "Active User",
          email: "active@example.com",
          password: VALID_PASSWORD,
        });

      const wrongPassword = await request(app)
        .post("/api/v1/auth/login")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          email: "active@example.com",
          password: "IncorrectPassword123!",
        });

      const unknownEmail = await request(app)
        .post("/api/v1/auth/login")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          email: "nonexistent@example.com",
          password: VALID_PASSWORD,
        });

      await UserModel.updateOne(
        { email: "active@example.com" },
        { $set: { isActive: false } },
      );

      const inactiveUser = await request(app)
        .post("/api/v1/auth/login")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          email: "active@example.com",
          password: VALID_PASSWORD,
        });

      for (const response of [wrongPassword, unknownEmail, inactiveUser]) {
        expect(response.status).toBe(401);
        expect(response.body).toMatchObject({
          success: false,
          code: "INVALID_CREDENTIALS",
          message: "Invalid email or password",
        });
      }
    });
  });

  describe("GET /api/v1/auth/me", () => {
    it("returns current user when authenticated and rejects missing, invalid, expired, or revoked sessions", async () => {
      const registerResponse = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "Session Owner",
          email: "me@example.com",
          password: VALID_PASSWORD,
        });
      const sessionCookie = extractSessionCookie(registerResponse);
      const cookiePair = sessionCookie.split(";")[0] ?? "";
      const userId = registerResponse.body.data.user.id as string;

      // Authenticated access
      const meResponse = await request(app)
        .get("/api/v1/auth/me")
        .set("Cookie", cookiePair);

      expect(meResponse.status).toBe(200);
      expect(meResponse.headers["cache-control"]).toBe("no-store");
      expect(meResponse.body).toMatchObject({
        success: true,
        message: "Current user retrieved",
        data: {
          user: {
            id: userId,
            name: "Session Owner",
            email: "me@example.com",
          },
        },
      });

      // Missing cookie
      const missingCookie = await request(app).get("/api/v1/auth/me");
      expect(missingCookie.status).toBe(401);
      expect(missingCookie.body.code).toBe("UNAUTHORIZED");

      // Invalid cookie
      const invalidCookie = await request(app)
        .get("/api/v1/auth/me")
        .set("Cookie", `${env.AUTH_COOKIE_NAME}=invalid.jwt.token`);
      expect(invalidCookie.status).toBe(401);
      expect(invalidCookie.body.code).toBe("UNAUTHORIZED");

      // Expired session
      const expiredToken = jwt.sign(
        {
          tokenVersion: 0,
          iat: Math.floor(Date.now() / 1000) - 600,
          exp: Math.floor(Date.now() / 1000) - 10,
        },
        env.JWT_SECRET,
        {
          algorithm: "HS256",
          subject: userId,
          issuer: env.JWT_ISSUER,
          audience: env.JWT_AUDIENCE,
        },
      );
      const expiredResponse = await request(app)
        .get("/api/v1/auth/me")
        .set("Cookie", `${env.AUTH_COOKIE_NAME}=${expiredToken}`);
      expect(expiredResponse.status).toBe(401);
      expect(expiredResponse.body.code).toBe("UNAUTHORIZED");

      // Revoked session via tokenVersion increment
      await UserModel.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
      const revokedResponse = await request(app)
        .get("/api/v1/auth/me")
        .set("Cookie", cookiePair);
      expect(revokedResponse.status).toBe(401);
      expect(revokedResponse.body.code).toBe("UNAUTHORIZED");
    });

    it("returns HTTP 503 rather than 401 if database connectivity is unavailable", async () => {
      const registerResponse = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "Outage User",
          email: "outage@example.com",
          password: VALID_PASSWORD,
        });
      const cookiePair = extractSessionCookie(registerResponse).split(";")[0] ?? "";

      await disconnectDatabase();

      const response = await request(app)
        .get("/api/v1/auth/me")
        .set("Cookie", cookiePair);

      expect(response.status).toBe(503);
      expect(response.body.code).toBe("SERVICE_UNAVAILABLE");
    });
  });

  describe("POST /api/v1/auth/logout", () => {
    it("clears cookie, revokes session server-side without affecting other users, and allows repeated logouts", async () => {
      const firstRegister = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "First User",
          email: "first@example.com",
          password: VALID_PASSWORD,
        });
      const firstCookiePair = extractSessionCookie(firstRegister).split(";")[0] ?? "";
      const firstUserId = firstRegister.body.data.user.id as string;

      const secondRegister = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "Second User",
          email: "second@example.com",
          password: VALID_PASSWORD,
        });
      const secondCookiePair = extractSessionCookie(secondRegister).split(";")[0] ?? "";
      const secondUserId = secondRegister.body.data.user.id as string;

      const logoutResponse = await request(app)
        .post("/api/v1/auth/logout")
        .set("Origin", env.CLIENT_URL)
        .set("X-Requested-With", "XMLHttpRequest")
        .set("Cookie", firstCookiePair);

      expect(logoutResponse.status).toBe(200);
      expect(logoutResponse.headers["cache-control"]).toBe("no-store");
      expect(logoutResponse.body).toMatchObject({
        success: true,
        message: "Logged out successfully",
        data: null,
      });

      const clearedCookie = extractSessionCookie(logoutResponse);
      expect(clearedCookie).toContain(`${env.AUTH_COOKIE_NAME}=;`);
      expect(clearedCookie).toContain("HttpOnly");
      expect(clearedCookie).toContain("SameSite=Lax");
      expect(clearedCookie).toContain("Path=/");

      // Replaying old JWT from first user must fail
      const replayFirst = await request(app)
        .get("/api/v1/auth/me")
        .set("Cookie", firstCookiePair);
      expect(replayFirst.status).toBe(401);

      // Unrelated second user remains unaffected
      const secondUserRecord = await UserModel.findById(secondUserId);
      const firstUserRecord = await UserModel.findById(firstUserId);
      expect(firstUserRecord?.tokenVersion).toBe(1);
      expect(secondUserRecord?.tokenVersion).toBe(0);

      const checkSecond = await request(app)
        .get("/api/v1/auth/me")
        .set("Cookie", secondCookiePair);
      expect(checkSecond.status).toBe(200);

      // Repeated logout with no cookie or stale cookie succeeds safely
      const repeatWithStale = await request(app)
        .post("/api/v1/auth/logout")
        .set("X-Requested-With", "XMLHttpRequest")
        .set("Cookie", firstCookiePair);
      expect(repeatWithStale.status).toBe(200);

      const repeatWithoutCookie = await request(app)
        .post("/api/v1/auth/logout")
        .set("X-Requested-With", "XMLHttpRequest");
      expect(repeatWithoutCookie.status).toBe(200);
    });

    it("does not report successful revocation when database is unavailable during active logout", async () => {
      const registerResponse = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name: "DB Fail Logout",
          email: "dbfail@example.com",
          password: VALID_PASSWORD,
        });
      const cookiePair = extractSessionCookie(registerResponse).split(";")[0] ?? "";

      await disconnectDatabase();

      const response = await request(app)
        .post("/api/v1/auth/logout")
        .set("X-Requested-With", "XMLHttpRequest")
        .set("Cookie", cookiePair);

      expect(response.status).toBe(503);
      expect(response.body.code).toBe("SERVICE_UNAVAILABLE");
    });
  });

  describe("Security protections (CSRF, Content-Type, CORS, Rate Limiting)", () => {
    it("rejects malicious browser Origin and missing custom request headers", async () => {
      const badOriginLogin = await request(app)
        .post("/api/v1/auth/login")
        .set("Origin", "https://malicious.example.com")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          email: "user@example.com",
          password: VALID_PASSWORD,
        });
      expect(badOriginLogin.status).toBe(403);
      expect(badOriginLogin.body.code).toBe("CSRF_ORIGIN_FORBIDDEN");

      const badOriginLogout = await request(app)
        .post("/api/v1/auth/logout")
        .set("Origin", "https://malicious.example.com")
        .set("X-Requested-With", "XMLHttpRequest");
      expect(badOriginLogout.status).toBe(403);
      expect(badOriginLogout.body.code).toBe("CSRF_ORIGIN_FORBIDDEN");

      const missingHeader = await request(app)
        .post("/api/v1/auth/login")
        .set("Origin", env.CLIENT_URL)
        .send({
          email: "user@example.com",
          password: VALID_PASSWORD,
        });
      expect(missingHeader.status).toBe(403);
      expect(missingHeader.body.code).toBe("CSRF_HEADER_MISSING");
    });

    it("rejects non-JSON form content types and supports legitimate CORS preflight", async () => {
      const formAttempt = await request(app)
        .post("/api/v1/auth/login")
        .set("Origin", env.CLIENT_URL)
        .set("X-Requested-With", "XMLHttpRequest")
        .set("Content-Type", "application/x-www-form-urlencoded")
        .send("email=user%40example.com&password=secret");
      expect(formAttempt.status).toBe(415);
      expect(formAttempt.body.code).toBe("UNSUPPORTED_MEDIA_TYPE");

      const preflight = await request(app)
        .options("/api/v1/auth/login")
        .set("Origin", env.CLIENT_URL)
        .set("Access-Control-Request-Method", "POST")
        .set("Access-Control-Request-Headers", "content-type, x-requested-with");
      expect(preflight.status).toBe(204);
      expect(preflight.headers["access-control-allow-origin"]).toBe(env.CLIENT_URL);
      expect(preflight.headers["access-control-allow-credentials"]).toBe("true");
    });

    it("enforces authentication rate limits with standardized HTTP 429 RATE_LIMIT_EXCEEDED", async () => {
      const rateLimitedApp = express();
      rateLimitedApp.use(express.json());
      rateLimitedApp.use(cookieParser());
      rateLimitedApp.use(
        "/api/v1/auth",
        createAuthRouter({
          loginLimiter: createAuthRateLimiter({ windowMs: 60_000, limit: 2 }),
        }),
      );
      rateLimitedApp.use(notFoundMiddleware);
      rateLimitedApp.use(errorMiddleware);

      for (let i = 0; i < 2; i += 1) {
        const res = await request(rateLimitedApp)
          .post("/api/v1/auth/login")
          .set("X-Requested-With", "XMLHttpRequest")
          .send({
            email: "unknown@example.com",
            password: VALID_PASSWORD,
          });
        expect(res.status).toBe(401);
      }

      const blocked = await request(rateLimitedApp)
        .post("/api/v1/auth/login")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          email: "unknown@example.com",
          password: VALID_PASSWORD,
        });

      expect(blocked.status).toBe(429);
      expect(blocked.body).toMatchObject({
        success: false,
        code: "RATE_LIMIT_EXCEEDED",
      });
    });
  });
});
