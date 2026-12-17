import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import app from "../../src/app.js";
import {
  connectDatabase,
  disconnectDatabase,
  isDatabaseConnected,
  pingDatabase,
} from "../../src/config/database.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";

const TEST_DB_NAME = "infralens_isolated_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run integration tests against SRV/Atlas URI");
  }

  const parsed = new URL(uri);
  if (parsed.protocol !== "mongodb:" || !LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `Refusing to run integration tests against non-local host: ${parsed.hostname}`,
    );
  }
}

interface ProbeDocument {
  serviceName: string;
  status: string;
}

const probeSchema = new mongoose.Schema<ProbeDocument>(
  {
    serviceName: { type: String, required: true },
    status: { type: String, required: true },
  },
  { collection: "integration_probe_records" },
);

const ProbeModel = mongoose.model<ProbeDocument>("IntegrationProbeRecord", probeSchema);

describe("Isolated MongoMemoryServer database lifecycle integration", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
  }, 120_000);

  beforeEach(async () => {
    bindShutdownStateChecker(() => false);
    if (isDatabaseConnected()) {
      await ProbeModel.deleteMany({});
    }
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (mongoose.models["IntegrationProbeRecord"]) {
      mongoose.deleteModel("IntegrationProbeRecord");
    }
    if (mongod) {
      await mongod.stop();
      mongod = null;
    }
  }, 30_000);

  it("connects, pings, reports readiness 200, performs CRUD, disconnects, reports 503, and reconnects", async () => {
    expect(mongod?.state).toBe("running");

    // 1. Connect via production database module using isolated temporary URI.
    await connectDatabase({ uri: mongoUri, dbName: TEST_DB_NAME });
    expect(mongoose.connection.readyState).toBe(1);
    expect(isDatabaseConnected()).toBe(true);

    // Calling connectDatabase again while connected is a safe no-op.
    await connectDatabase({ uri: mongoUri, dbName: TEST_DB_NAME });
    expect(mongoose.connection.readyState).toBe(1);

    // 2. Ping & readiness check against real MongoDB instance.
    expect(await pingDatabase()).toBe(true);

    const readyResponse = await request(app).get("/api/v1/health/ready");
    expect(readyResponse.status).toBe(200);
    expect(readyResponse.body).toMatchObject({
      success: true,
      message: "Application is ready",
      data: {
        status: "READY",
        checks: { database: "UP" },
      },
    });

    // 3. Isolated temporary document CRUD (insert, retrieve, update, delete).
    const created = await ProbeModel.create({
      serviceName: "edge-gateway",
      status: "HEALTHY",
    });
    expect(created._id).toBeDefined();

    const fetched = await ProbeModel.findById(created._id).lean();
    expect(fetched?.serviceName).toBe("edge-gateway");
    expect(fetched?.status).toBe("HEALTHY");

    const updated = await ProbeModel.findByIdAndUpdate(
      created._id,
      { status: "WARNING" },
      { returnDocument: "after" },
    ).lean();
    expect(updated?.status).toBe("WARNING");

    const deleted = await ProbeModel.findByIdAndDelete(created._id).lean();
    expect(deleted?._id.toString()).toBe(created._id.toString());
    expect(await ProbeModel.findById(created._id).lean()).toBeNull();

    // 4. Disconnect and verify readiness returns HTTP 503 while liveness stays HTTP 200.
    await disconnectDatabase();
    expect(mongoose.connection.readyState).toBe(0);
    expect(isDatabaseConnected()).toBe(false);

    const disconnectedReady = await request(app).get("/api/v1/health/ready");
    expect(disconnectedReady.status).toBe(503);
    expect(disconnectedReady.body).toMatchObject({
      success: false,
      code: "SERVICE_UNAVAILABLE",
    });

    const liveResponse = await request(app).get("/api/v1/health/live");
    expect(liveResponse.status).toBe(200);
    expect(liveResponse.body).toMatchObject({
      success: true,
      data: { status: "UP" },
    });

    // 5. Reconnect cleanly and confirm readiness recovers to HTTP 200.
    await connectDatabase({ uri: mongoUri, dbName: TEST_DB_NAME });
    expect(isDatabaseConnected()).toBe(true);
    expect(await pingDatabase()).toBe(true);

    const recoveredReady = await request(app).get("/api/v1/health/ready");
    expect(recoveredReady.status).toBe(200);
  }, 30_000);

  it("refuses to connect when application shutdown is active", async () => {
    await disconnectDatabase();
    bindShutdownStateChecker(() => true);

    await expect(
      connectDatabase({ uri: mongoUri, dbName: TEST_DB_NAME }),
    ).rejects.toThrow("Cannot connect to MongoDB during application shutdown");
  });
});
