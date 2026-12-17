import http from "node:http";
import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import app from "../../src/app.js";
import * as databaseConfig from "../../src/config/database.js";
import {
  bindShutdownStateChecker,
  createLifecycleManager,
} from "../../src/services/lifecycle.service.js";

function mockConnectedMongoose(
  commandImpl: () => Promise<Record<string, unknown>>,
): void {
  Object.defineProperty(mongoose.connection, "readyState", {
    configurable: true,
    get: () => 1,
  });

  Object.defineProperty(mongoose.connection, "db", {
    configurable: true,
    get: () => ({ command: commandImpl }),
  });
}

function restoreMongooseConnection(): void {
  Reflect.deleteProperty(mongoose.connection, "readyState");
  Reflect.deleteProperty(mongoose.connection, "db");
}

describe("Graceful HTTP draining and shutdown readiness integration", () => {
  const serversToClose: http.Server[] = [];

  afterEach(async () => {
    bindShutdownStateChecker(() => false);
    restoreMongooseConnection();
    vi.restoreAllMocks();

    await Promise.all(
      serversToClose.splice(0).map(
        (srv) =>
          new Promise<void>((resolve) => {
            if (!srv.listening) {
              resolve();
              return;
            }
            srv.closeAllConnections?.();
            srv.close(() => resolve());
          }),
      ),
    );
  });

  it("returns HTTP 503 on readiness and HTTP 200 on liveness during shutdown without issuing DB pings", async () => {
    const command = vi.fn().mockResolvedValue({ ok: 1 });
    mockConnectedMongoose(command);

    const lifecycle = createLifecycleManager({
      disconnectDatabase: vi.fn(async () => undefined),
    });
    bindShutdownStateChecker(() => lifecycle.isShuttingDown());

    // Begin shutdown without an attached server so state immediately flips to SHUTTING_DOWN.
    const shutdownPromise = lifecycle.initiateShutdown("SIGTERM");

    const readyResponse = await request(app).get("/api/v1/health/ready");
    const liveResponse = await request(app).get("/api/v1/health/live");

    await shutdownPromise;

    expect(readyResponse.status).toBe(503);
    expect(readyResponse.body).toMatchObject({
      success: false,
      code: "SERVICE_UNAVAILABLE",
    });
    expect(command).not.toHaveBeenCalled();

    expect(liveResponse.status).toBe(200);
    expect(liveResponse.body).toMatchObject({
      success: true,
      data: { status: "UP" },
    });
  });

  it("drains active in-flight HTTP requests before disconnecting MongoDB", async () => {
    let releaseSlowRequest: (() => void) | undefined;
    let requestArrivedResolve: (() => void) | undefined;
    const requestArrived = new Promise<void>((resolve) => {
      requestArrivedResolve = resolve;
    });

    const events: string[] = [];

    const testServer = http.createServer((req, res) => {
      if (req.url === "/slow") {
        events.push("request.started");
        requestArrivedResolve?.();
        new Promise<void>((resolve) => {
          releaseSlowRequest = resolve;
        }).then(() => {
          events.push("request.finished");
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ completed: true }));
        });
        return;
      }

      res.writeHead(404);
      res.end();
    });
    serversToClose.push(testServer);

    await new Promise<void>((resolve) => {
      testServer.listen(0, "127.0.0.1", resolve);
    });

    const address = testServer.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected numeric server port");
    }

    const disconnectMock = vi.fn(async () => {
      events.push("db.disconnected");
    });

    const lifecycle = createLifecycleManager({
      disconnectDatabase: disconnectMock,
      timeoutMs: 5000,
    });
    lifecycle.attachServer(testServer);
    lifecycle.markRunning();

    // Start an in-flight HTTP request.
    const inFlightFetch = fetch(`http://127.0.0.1:${address.port}/slow`);
    await requestArrived;

    // Initiate graceful shutdown while the HTTP request is active.
    const shutdownPromise = lifecycle.initiateShutdown("SIGTERM");

    expect(testServer.listening).toBe(false);
    expect(disconnectMock).not.toHaveBeenCalled();

    // Complete the active request and confirm DB disconnects only afterward.
    releaseSlowRequest?.();
    const response = await inFlightFetch;
    await shutdownPromise;

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ completed: true });
    expect(events).toEqual(["request.started", "request.finished", "db.disconnected"]);
  });

  it("handles disconnecting an already disconnected database cleanly without duplicate calls", async () => {
    await expect(databaseConfig.disconnectDatabase()).resolves.toBeUndefined();
    await expect(databaseConfig.disconnectDatabase()).resolves.toBeUndefined();
  });
});
