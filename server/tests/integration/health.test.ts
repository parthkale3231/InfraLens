import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import app from "../../src/app.js";
import * as databaseConfig from "../../src/config/database.js";

interface MockDbHandle {
  command: (
    command: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ) => Promise<Record<string, unknown>>;
}

function isValidIsoTimestamp(value: unknown): boolean {
  if (typeof value !== "string") {
    return false;
  }

  const parsed = Date.parse(value);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString() === value;
}

function mockMongooseConnection(readyState: number, db: MockDbHandle | undefined): void {
  Object.defineProperty(mongoose.connection, "readyState", {
    configurable: true,
    get: () => readyState,
  });

  Object.defineProperty(mongoose.connection, "db", {
    configurable: true,
    get: () => db,
  });
}

function restoreMongooseConnection(): void {
  Reflect.deleteProperty(mongoose.connection, "readyState");
  Reflect.deleteProperty(mongoose.connection, "db");
}

describe("Health endpoints integration", () => {
  afterEach(() => {
    restoreMongooseConnection();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("GET /api/v1/health", () => {
    it("returns HTTP 200 preserving the existing response contract", async () => {
      const response = await request(app).get("/api/v1/health");

      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toMatchObject({
        success: true,
        message: "InfraLens API is running",
        environment: "test",
      });
      expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
      expect(typeof response.body.uptime).toBe("number");
    });
  });

  describe("GET /api/v1/health/live", () => {
    it("returns HTTP 200 with UP status when MongoDB is disconnected", async () => {
      mockMongooseConnection(0, undefined);

      const response = await request(app).get("/api/v1/health/live");

      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toMatchObject({
        success: true,
        message: "Application is alive",
        data: {
          status: "UP",
        },
      });
      expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    });

    it("does not invoke any database probe even when MongoDB is connected", async () => {
      const command = vi.fn().mockResolvedValue({ ok: 1 });
      mockMongooseConnection(1, { command });

      const response = await request(app).get("/api/v1/health/live");

      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(command).not.toHaveBeenCalled();
    });
  });

  describe("GET /api/v1/health/ready", () => {
    it("returns HTTP 200 when MongoDB is connected and ping succeeds", async () => {
      const command = vi.fn().mockResolvedValue({ ok: 1 });
      mockMongooseConnection(1, { command });

      const response = await request(app).get("/api/v1/health/ready");

      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(command).toHaveBeenCalledTimes(1);
      expect(response.body).toMatchObject({
        success: true,
        message: "Application is ready",
        data: {
          status: "READY",
          checks: {
            database: "UP",
          },
        },
      });
      expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    });

    it("returns HTTP 503 when MongoDB is unavailable", async () => {
      mockMongooseConnection(0, undefined);

      const response = await request(app).get("/api/v1/health/ready");

      expect(response.status).toBe(503);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toMatchObject({
        success: false,
        message: "Application is not ready",
        code: "SERVICE_UNAVAILABLE",
      });
      expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
      expect("stack" in response.body).toBe(false);
    });

    it("returns HTTP 503 when MongoDB ping exceeds the response deadline", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

      const command = vi.fn(
        (_cmd: Record<string, unknown>, options?: { signal?: AbortSignal }) =>
          new Promise<Record<string, unknown>>((_resolve, reject) => {
            options?.signal?.addEventListener("abort", () => {
              reject(new Error("Ping aborted due to timeout"));
            });
          }),
      );
      mockMongooseConnection(1, { command });

      const responsePromise = request(app)
        .get("/api/v1/health/ready")
        .then((res) => res);

      await vi.waitFor(() => {
        expect(command).toHaveBeenCalledTimes(1);
      });
      await vi.advanceTimersByTimeAsync(databaseConfig.DEFAULT_DATABASE_PING_TIMEOUT_MS);

      const response = await responsePromise;

      expect(response.status).toBe(503);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toMatchObject({
        success: false,
        message: "Application is not ready",
        code: "SERVICE_UNAVAILABLE",
      });
      expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    });

    it("returns HTTP 503 on database ping rejection without exposing connection details", async () => {
      const command = vi
        .fn()
        .mockRejectedValue(
          new Error(
            "Authentication failed on mongodb+srv://admin:secret@cluster0.example.mongodb.net/infralens_dev",
          ),
        );
      mockMongooseConnection(1, { command });

      const response = await request(app).get("/api/v1/health/ready");

      expect(response.status).toBe(503);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toMatchObject({
        success: false,
        message: "Application is not ready",
        code: "SERVICE_UNAVAILABLE",
      });

      const serialized = JSON.stringify(response.body);
      expect(serialized).not.toContain("mongodb+srv");
      expect(serialized).not.toContain("cluster0");
      expect(serialized).not.toContain("secret");
      expect(serialized).not.toContain("infralens_dev");
      expect("stack" in response.body).toBe(false);
    });
  });

  describe("Unknown health routes", () => {
    it("returns HTTP 404 with ROUTE_NOT_FOUND for unknown subpaths", async () => {
      const response = await request(app).get("/api/v1/health/unknown");

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({
        success: false,
        message: "Requested API endpoint does not exist",
        code: "ROUTE_NOT_FOUND",
      });
      expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    });
  });
});
