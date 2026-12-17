import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { sendError, sendSuccess } from "../../src/utils/apiResponse.js";

interface ResourceDto {
  id: string;
  region: string;
}

function isValidIsoTimestamp(value: unknown): boolean {
  if (typeof value !== "string") {
    return false;
  }

  const parsed = Date.parse(value);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString() === value;
}

describe("apiResponse utilities", () => {
  it("sendSuccess defaults to HTTP 200 and supports generic data", async () => {
    const testApp = express();
    testApp.get("/resource", (_req, res) => {
      sendSuccess<ResourceDto>(res, "Resource retrieved successfully", {
        id: "node-01",
        region: "us-east-1",
      });
    });

    const response = await request(testApp).get("/resource");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      message: "Resource retrieved successfully",
      data: {
        id: "node-01",
        region: "us-east-1",
      },
    });
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
  });

  it("sendSuccess supports HTTP 201 for resource creation", async () => {
    const testApp = express();
    testApp.post("/resource", (_req, res) => {
      sendSuccess<ResourceDto>(
        res,
        "Resource created successfully",
        { id: "node-02", region: "eu-west-1" },
        201,
      );
    });

    const response = await request(testApp).post("/resource");

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      success: true,
      message: "Resource created successfully",
      data: {
        id: "node-02",
        region: "eu-west-1",
      },
    });
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
  });

  it("sendSuccess preserves HTTP 204 semantics with an empty response body", async () => {
    const testApp = express();
    testApp.delete("/resource", (_req, res) => {
      sendSuccess(res, "Resource deleted", undefined, 204);
    });

    const response = await request(testApp).delete("/resource");

    expect(response.status).toBe(204);
    expect(response.text).toBe("");
  });

  it("sendError returns the standardized error payload and status code", async () => {
    const testApp = express();
    testApp.get("/error", (_req, res) => {
      sendError(res, "Resource not found", "RESOURCE_NOT_FOUND", 404);
    });

    const response = await request(testApp).get("/error");

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      success: false,
      message: "Resource not found",
      code: "RESOURCE_NOT_FOUND",
    });
    expect(isValidIsoTimestamp(response.body.timestamp)).toBe(true);
    expect("stack" in response.body).toBe(false);
  });
});
