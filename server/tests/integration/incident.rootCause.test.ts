import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../../src/app.js";
import {
  connectDatabase,
  disconnectDatabase,
  isDatabaseConnected,
} from "../../src/config/database.js";
import { env } from "../../src/config/env.js";
import { CounterModel } from "../../src/models/counter.model.js";
import { DependencyModel } from "../../src/models/dependency.model.js";
import { IncidentModel } from "../../src/models/incident.model.js";
import { ResourceModel } from "../../src/models/resource.model.js";
import { UserModel } from "../../src/models/user.model.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";

const RCA_INC_TEST_DB = "infralens_incident_rca_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#RcaIncPass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run incident RCA tests against SRV/Atlas URI");
  }

  const parsed = new URL(uri);
  if (parsed.protocol !== "mongodb:" || !LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(`Refusing non-local MongoDB host: ${parsed.hostname}`);
  }
}

async function registerAgent(
  name: string,
  email: string,
): Promise<ReturnType<typeof request.agent>> {
  const agent = request.agent(app);
  const res = await agent
    .post("/api/v1/auth/register")
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({ name, email, password: TEST_PASSWORD });

  expect(res.status).toBe(201);
  return agent;
}

async function createResource(
  agent: ReturnType<typeof request.agent>,
  overrides: Partial<{
    name: string;
    type: "RDS" | "DATABASE" | "API_SERVICE" | "LOAD_BALANCER";
    status: "HEALTHY" | "WARNING" | "CRITICAL" | "UNKNOWN";
  }> = {},
): Promise<string> {
  const res = await agent
    .post("/api/v1/resources")
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({
      name: overrides.name ?? "payment-service",
      provider: "AWS",
      type: overrides.type ?? "API_SERVICE",
      environment: "PRODUCTION",
      region: "us-east-1",
      status: overrides.status ?? "CRITICAL",
      monthlyCostUsd: "75.00",
    });

  expect(res.status).toBe(201);
  return res.body.data.resource.id as string;
}

async function linkDependency(
  agent: ReturnType<typeof request.agent>,
  sourceId: string,
  targetId: string,
): Promise<void> {
  const res = await agent
    .post(`/api/v1/resources/${sourceId}/dependencies`)
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({ dependencyId: targetId });

  expect(res.status).toBe(201);
}

describe("Incident root cause analysis API integration (GET /api/v1/incidents/:id/root-cause)", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: RCA_INC_TEST_DB });
  }, 120_000);

  beforeEach(async () => {
    vi.restoreAllMocks();
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected() && mongoUri) {
      await connectDatabase({ uri: mongoUri, dbName: RCA_INC_TEST_DB });
    }

    await Promise.all([
      IncidentModel.deleteMany({}),
      CounterModel.deleteMany({}),
      DependencyModel.deleteMany({}),
      ResourceModel.deleteMany({}),
      UserModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (mongod) {
      await mongod.stop();
    }
  });

  it("enforces auth, validation, and cross-tenant isolation on incident root-cause requests", async () => {
    const missingId = new mongoose.Types.ObjectId().toString();

    const unauth = await request(app).get(`/api/v1/incidents/${missingId}/root-cause`);
    expect(unauth.status).toBe(401);

    const userA = await registerAgent("Inc RCA A", "inc-rca-a@example.com");
    const userB = await registerAgent("Inc RCA B", "inc-rca-b@example.com");

    const malformed = await userA.get("/api/v1/incidents/invalid-inc-id/root-cause");
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe("INVALID_ID");

    const notFound = await userA.get(`/api/v1/incidents/${missingId}/root-cause`);
    expect(notFound.status).toBe(404);
    expect(notFound.body.code).toBe("INCIDENT_NOT_FOUND");

    const resB = await createResource(userB, { name: "tenant-b-service" });
    const createB = await userB
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Tenant B incident",
        description: "Tenant B service failure.",
        severity: "P1",
        originResourceId: resB,
      });
    const incBId = createB.body.data.incident.id as string;

    const foreign = await userA.get(`/api/v1/incidents/${incBId}/root-cause`);
    expect(foreign.status).toBe(404);
    expect(foreign.body.code).toBe("INCIDENT_NOT_FOUND");
  });

  it("returns labeled current-state RCA, reflects later graph updates without mutating incident snapshot or timeline, and handles deleted origin resources safely", async () => {
    const userA = await registerAgent("Incident Owner", "inc-rca-live@example.com");

    const paymentsId = await createResource(userA, {
      name: "Payment Service",
      type: "API_SERVICE",
      status: "CRITICAL",
    });
    const ordersDbId = await createResource(userA, {
      name: "Orders Database",
      type: "DATABASE",
      status: "CRITICAL",
    });
    await linkDependency(userA, paymentsId, ordersDbId);

    const incRes = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Payment Service failing requests",
        description: "Requests to Payment Service return HTTP 503.",
        severity: "P1",
        originResourceId: paymentsId,
      });
    expect(incRes.status).toBe(201);
    const incident = incRes.body.data.incident;

    // 1. Initial incident root-cause check (using uppercase ID normalization).
    const rca1 = await userA.get(
      `/api/v1/incidents/${(incident.id as string).toUpperCase()}/root-cause`,
    );
    expect(rca1.status).toBe(200);
    expect(rca1.body.data).toMatchObject({
      analysisMethod: "RULE_BASED_DEPENDENCY_ANALYSIS",
      analysisScope: "CURRENT_INFRASTRUCTURE_STATE",
      analysisAvailable: true,
      analysisStatus: "CANDIDATES_FOUND",
      evidenceSource: "CURRENT_RECORDED_RESOURCE_STATE",
      incident: {
        id: incident.id,
        incidentNumber: incident.incidentNumber,
        severity: "P1",
        status: "OPEN",
        originResourceId: paymentsId,
        snapshotCapturedAt: incident.impactSnapshot.capturedAt,
      },
      analysis: {
        primaryCandidate: {
          resourceId: ordersDbId,
          name: "Orders Database",
          status: "CRITICAL",
          distance: 1,
        },
      },
    });
    expect(rca1.body.data.evidenceLimitations.join(" ")).toContain(
      "Current-state analysis",
    );

    // 2. Infrastructure changes after incident creation: OrdersDB recovers, new CRITICAL cache added.
    await userA
      .patch(`/api/v1/resources/${ordersDbId}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "HEALTHY" });
    const secondaryDbId = await createResource(userA, {
      name: "Replica Cache",
      type: "DATABASE",
      status: "CRITICAL",
    });
    await linkDependency(userA, paymentsId, secondaryDbId);

    const rca2 = await userA.get(`/api/v1/incidents/${incident.id}/root-cause`);
    expect(rca2.status).toBe(200);
    expect(rca2.body.data.analysis.primaryCandidate.resourceId).toBe(secondaryDbId);

    // Historical incident snapshot and timeline must remain completely unmodified.
    const incAfter = await userA.get(`/api/v1/incidents/${incident.id}`);
    expect(incAfter.body.data.incident.impactSnapshot).toEqual(incident.impactSnapshot);
    expect(incAfter.body.data.incident.timeline).toHaveLength(1);

    // 3. Delete origin resource: incident stays intact and RCA returns explicit unavailable result (not 404).
    await userA
      .delete(`/api/v1/resources/${paymentsId}/dependencies/${ordersDbId}`)
      .set("X-Requested-With", "XMLHttpRequest");
    await userA
      .delete(`/api/v1/resources/${paymentsId}/dependencies/${secondaryDbId}`)
      .set("X-Requested-With", "XMLHttpRequest");
    const delOrigin = await userA
      .delete(`/api/v1/resources/${paymentsId}`)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(delOrigin.status).toBe(200);

    const deletedRca = await userA.get(`/api/v1/incidents/${incident.id}/root-cause`);
    expect(deletedRca.status).toBe(200);
    expect(deletedRca.body.data).toMatchObject({
      analysisScope: "CURRENT_INFRASTRUCTURE_STATE",
      analysisAvailable: false,
      analysisStatus: "ORIGIN_RESOURCE_DELETED",
      analysis: null,
      incident: {
        id: incident.id,
        incidentNumber: incident.incidentNumber,
      },
    });
    expect(deletedRca.body.data.evidenceLimitations.join(" ")).toContain("deleted");

    // Incident remains preserved in DB.
    const incPreserved = await IncidentModel.findById(incident.id).lean();
    expect(incPreserved).not.toBeNull();
  });

  it("handles database errors safely during incident root-cause lookup", async () => {
    const userA = await registerAgent("DB Error Inc", "inc-rca-err@example.com");
    const fakeId = new mongoose.Types.ObjectId().toString();

    vi.spyOn(IncidentModel, "findOne").mockImplementationOnce((() => ({
      select: () => ({
        lean: () => Promise.reject(new Error("mongodb+srv://user:secret@cluster/fail")),
      }),
    })) as unknown as typeof IncidentModel.findOne);

    const res = await userA.get(`/api/v1/incidents/${fakeId}/root-cause`);
    expect(res.status).toBe(500);
    expect(res.body.code).toBe("INTERNAL_SERVER_ERROR");
    expect(JSON.stringify(res.body)).not.toContain("mongodb+srv");
  });
});
