import express from "express";
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import app from "../../src/app.js";
import { logger } from "../../src/config/logger.js";
import { AppError } from "../../src/errors/AppError.js";
import { errorMiddleware } from "../../src/middlewares/error.middleware.js";
import { notFoundMiddleware } from "../../src/middlewares/notFound.middleware.js";
import { sendSuccess } from "../../src/utils/apiResponse.js";

function isValidIsoTimestamp(value: unknown): boolean {
  if (typeof value !== "string") {
    return false;
  }

  const parsed = Date.parse(value);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString() === value;
}

function createSyntheticTestApp(): express.Express {
  const testApp = express();
  testApp.use(express.json({ limit: "1mb" }));

  testApp.get("/api/test/success", (_req, res) => {
    sendSuccess<{ cluster: string; nodes: number }>(res, "Cluster metadata retrieved", {
      cluster: "prod-core",
      nodes: 3,
    });
  });

  testApp.get("/api/test/app-error", async () => {
    throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
  });

  testApp.post("/api/test/zod-error", (req, res) => {
    const schema = z.object({
      name: z.string().min(3),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(res, "Valid payload", parsed);
  });

  testApp.get("/api/test/cast-error", () => {
    throw new mongoose.Error.CastError("ObjectId", "not-a-valid-id", "_id");
  });

  testApp.get("/api/test/mongoose-validation", () => {
    const validationError = new mongoose.Error.ValidationError();
    validationError.addError(
      "name",
      new mongoose.Error.ValidatorError({
        path: "name",
        message: "Internal schema path `resources.name` is required",
      }),
    );
    throw validationError;
  });

  testApp.get("/api/test/duplicate-key", () => {
    const duplicateError = Object.assign(
      new Error(
        'E11000 duplicate key error collection: infralens_dev.resources index: name_1 dup key: { name: "api-gw" }',
      ),
      { code: 11000 },
    );
    throw duplicateError;
  });

  testApp.get("/api/test/wrapped-duplicate-key", () => {
    const wrappedError = new Error("Save failed", {
      cause: { code: 11000 },
    });
    throw wrappedError;
  });

  testApp.get("/api/test/unknown-error", async () => {
    throw new Error(
      "mongodb+srv://admin:secretpass@cluster0.example.mongodb.net/infralens_dev password=topsecret",
    );
  });

  testApp.get("/api/test/client-http-exposed", () => {
    throw Object.assign(new Error("Method not allowed for endpoint"), {
      statusCode: 405,
      expose: true,
    });
  });

  testApp.get("/api/test/client-http-unexposed", () => {
    throw Object.assign(new Error("internal upstream token leaked"), {
      statusCode: 422,
      expose: false,
    });
  });

  testApp.get("/api/test/headers-sent", (_req, res, next) => {
    res.status(200).json({ success: true, partial: true });
    next(new Error("Failure after headers sent"));
  });

  testApp.use(notFoundMiddleware);
  testApp.use(errorMiddleware);

  return testApp;
}

describe("Production Express app error handling and health check", () => {
  it("returns HTTP 200 for the valid health endpoint", async () => {
    const response = await request(app).get("/api/v1/health");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      message: "InfraLens API is running",
      environment: "test",
    });
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    expect(typeof response.body.uptime).toBe("number");
  });

  it("returns HTTP 404 with ROUTE_NOT_FOUND for unknown endpoints", async () => {
    const response = await request(app).get("/api/v1/unknown-endpoint");

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      success: false,
      message: "Requested API endpoint does not exist",
      code: "ROUTE_NOT_FOUND",
    });
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    expect("stack" in response.body).toBe(false);
  });

  it("returns HTTP 400 with INVALID_JSON for malformed JSON payloads", async () => {
    const response = await request(app)
      .post("/api/v1/health")
      .set("Content-Type", "application/json")
      .send("{invalid-json");

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      success: false,
      code: "INVALID_JSON",
    });
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    expect("stack" in response.body).toBe(false);
  });

  it("returns HTTP 413 with PAYLOAD_TOO_LARGE for oversized JSON bodies", async () => {
    const oversizedPayload = JSON.stringify({
      data: "a".repeat(1_100_000),
    });

    const response = await request(app)
      .post("/api/v1/health")
      .set("Content-Type", "application/json")
      .send(oversizedPayload);

    expect(response.status).toBe(413);
    expect(response.body).toMatchObject({
      success: false,
      code: "PAYLOAD_TOO_LARGE",
    });
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    expect("stack" in response.body).toBe(false);
  });

  it("returns HTTP 415 with UNSUPPORTED_MEDIA_TYPE for unsupported JSON charset", async () => {
    const response = await request(app)
      .post("/api/v1/health")
      .set("Content-Type", "application/json; charset=iso-8859-1")
      .send("{}");

    expect(response.status).toBe(415);
    expect(response.body).toMatchObject({
      success: false,
      code: "UNSUPPORTED_MEDIA_TYPE",
    });
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    expect("stack" in response.body).toBe(false);
  });
});

describe("Global error middleware mapping on isolated Express app", () => {
  const syntheticApp = createSyntheticTestApp();

  it("returns standardized generic data for successful routes", async () => {
    const response = await request(syntheticApp).get("/api/test/success");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      message: "Cluster metadata retrieved",
      data: {
        cluster: "prod-core",
        nodes: 3,
      },
    });
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
  });

  it("maps custom AppError (including rejected async promises) to its response", async () => {
    const response = await request(syntheticApp).get("/api/test/app-error");

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      success: false,
      message: "Infrastructure resource not found",
      code: "RESOURCE_NOT_FOUND",
    });
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    expect("stack" in response.body).toBe(false);
  });

  it("maps Zod validation errors to HTTP 400 with VALIDATION_ERROR", async () => {
    const response = await request(syntheticApp)
      .post("/api/test/zod-error")
      .send({ name: "a" });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      success: false,
      code: "VALIDATION_ERROR",
    });
    expect(typeof response.body.message).toBe("string");
    expect(response.body.message).toContain("name");
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    expect("stack" in response.body).toBe(false);
  });

  it("maps Mongoose CastError to HTTP 400 with INVALID_ID without leaking raw input", async () => {
    const response = await request(syntheticApp).get("/api/test/cast-error");

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      success: false,
      code: "INVALID_ID",
      message: "Invalid resource identifier",
    });
    expect(JSON.stringify(response.body)).not.toContain("not-a-valid-id");
    expect(JSON.stringify(response.body)).not.toContain("ObjectId");
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    expect("stack" in response.body).toBe(false);
  });

  it("maps Mongoose ValidationError to HTTP 400 with DATABASE_VALIDATION_ERROR safely", async () => {
    const response = await request(syntheticApp).get("/api/test/mongoose-validation");

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      success: false,
      code: "DATABASE_VALIDATION_ERROR",
      message: "Database validation failed",
    });
    expect(JSON.stringify(response.body)).not.toContain("resources.name");
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    expect("stack" in response.body).toBe(false);
  });

  it("maps MongoDB duplicate key errors (11000) to HTTP 409 without leaking database internals", async () => {
    const directResponse = await request(syntheticApp).get("/api/test/duplicate-key");
    const wrappedResponse = await request(syntheticApp).get(
      "/api/test/wrapped-duplicate-key",
    );

    for (const response of [directResponse, wrappedResponse]) {
      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({
        success: false,
        code: "DUPLICATE_RESOURCE",
        message: "Resource already exists",
      });
      expect(JSON.stringify(response.body)).not.toContain("infralens_dev");
      expect(JSON.stringify(response.body)).not.toContain("E11000");
      expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
      expect("stack" in response.body).toBe(false);
    }
  });

  it("maps unexpected errors to a safe HTTP 500 without exposing messages, credentials, or stacks", async () => {
    const errorLogSpy = vi.spyOn(logger, "error");
    const response = await request(syntheticApp).get("/api/test/unknown-error");

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({
      success: false,
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected internal server error occurred",
    });
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain("mongodb+srv");
    expect(serialized).not.toContain("secretpass");
    expect(serialized).not.toContain("topsecret");
    expect(serialized).not.toContain("infralens_dev");
    expect("stack" in response.body).toBe(false);
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);

    expect(errorLogSpy).toHaveBeenCalledTimes(1);
    const loggedPayload = JSON.stringify(errorLogSpy.mock.calls[0]);
    expect(loggedPayload).not.toContain("secretpass");
    expect(loggedPayload).not.toContain("topsecret");
    expect(loggedPayload).toContain("[REDACTED_MONGODB_URI]");
  });

  it("preserves client-side 4xx HTTP errors instead of converting them to HTTP 500", async () => {
    const exposedResponse = await request(syntheticApp).get(
      "/api/test/client-http-exposed",
    );
    expect(exposedResponse.status).toBe(405);
    expect(exposedResponse.body).toMatchObject({
      success: false,
      code: "METHOD_NOT_ALLOWED",
      message: "Method not allowed for endpoint",
    });

    const unexposedResponse = await request(syntheticApp).get(
      "/api/test/client-http-unexposed",
    );
    expect(unexposedResponse.status).toBe(422);
    expect(unexposedResponse.body).toMatchObject({
      success: false,
      code: "UNPROCESSABLE_ENTITY",
      message: "Unprocessable entity",
    });
    expect(JSON.stringify(unexposedResponse.body)).not.toContain(
      "internal upstream token leaked",
    );
  });

  it("does not send a duplicate response when headers are already sent", async () => {
    const response = await request(syntheticApp).get("/api/test/headers-sent");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, partial: true });
  });
});
