import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import app from "../../src/app.js";
import {
  connectDatabase,
  disconnectDatabase,
  isDatabaseConnected,
} from "../../src/config/database.js";
import { env } from "../../src/config/env.js";
import { CounterModel } from "../../src/models/counter.model.js";
import { IncidentModel } from "../../src/models/incident.model.js";
import { ResourceModel } from "../../src/models/resource.model.js";
import { UserModel } from "../../src/models/user.model.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";

const INCIDENT_STATS_TEST_DB = "infralens_incident_stats_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#IncStatsPass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run incident stats tests against SRV/Atlas URI");
  }

  const parsed = new URL(uri);
  if (parsed.protocol !== "mongodb:" || !LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(`Refusing non-local MongoDB host: ${parsed.hostname}`);
  }
}

async function registerAgent(
  name: string,
  email: string,
): Promise<{ agent: ReturnType<typeof request.agent>; userId: string }> {
  const agent = request.agent(app);
  const res = await agent
    .post("/api/v1/auth/register")
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({ name, email, password: TEST_PASSWORD });

  expect(res.status).toBe(201);
  return {
    agent,
    userId: res.body.data.user.id as string,
  };
}

async function createResource(
  agent: ReturnType<typeof request.agent>,
  name: string,
): Promise<string> {
  const res = await agent
    .post("/api/v1/resources")
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({
      name,
      provider: "AWS",
      type: "API_SERVICE",
      environment: "PRODUCTION",
      region: "us-east-1",
      status: "HEALTHY",
      monthlyCostUsd: "50.00",
    });

  expect(res.status).toBe(201);
  return res.body.data.resource.id as string;
}

describe("Incident analytics and MTTR API integration (GET /api/v1/incidents/stats)", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: INCIDENT_STATS_TEST_DB });
  }, 120_000);

  beforeEach(async () => {
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected() && mongoUri) {
      await connectDatabase({ uri: mongoUri, dbName: INCIDENT_STATS_TEST_DB });
    }

    await Promise.all([
      IncidentModel.deleteMany({}),
      CounterModel.deleteMany({}),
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

  it("returns zeroed analytics and null MTTR when no incidents exist", async () => {
    const { agent } = await registerAgent("Empty Stats", "empty-inc-stats@example.com");

    const res = await agent.get("/api/v1/incidents/stats");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      totalIncidents: 0,
      activeIncidents: 0,
      openIncidents: 0,
      investigatingIncidents: 0,
      mitigatedIncidents: 0,
      resolvedIncidents: 0,
      activeCriticalIncidents: 0,
      severityDistribution: {
        P1: 0,
        P2: 0,
        P3: 0,
        P4: 0,
      },
      meanTimeToResolutionMs: null,
    });
  });

  it("computes deterministic MTTR, severity distribution, active critical counts, and reopened incident effects with tenant isolation", async () => {
    const userA = await registerAgent("Stats Owner A", "inc-stats-a@example.com");
    const userB = await registerAgent("Stats Owner B", "inc-stats-b@example.com");

    const resA = await createResource(userA.agent, "checkout-api");
    const resB = await createResource(userB.agent, "tenant-b-api");

    const ownerObjIdA = new mongoose.Types.ObjectId(userA.userId);
    const originObjIdA = new mongoose.Types.ObjectId(resA);
    const ownerObjIdB = new mongoose.Types.ObjectId(userB.userId);
    const originObjIdB = new mongoose.Types.ObjectId(resB);

    const buildSnapshot = (id: string, name: string) => ({
      originResourceSnapshot: {
        id,
        name,
        environment: "PRODUCTION" as const,
        type: "API_SERVICE" as const,
        provider: "AWS" as const,
      },
      impactSnapshot: {
        capturedAt: new Date("2026-01-01T00:00:00.000Z"),
        originResourceId: id,
        originResourceName: name,
        originEnvironment: "PRODUCTION" as const,
        originResourceType: "API_SERVICE" as const,
        originProvider: "AWS" as const,
        totalAffected: 0,
        directlyAffected: 0,
        indirectlyAffected: 0,
        maximumDepth: 0,
        affectedResources: [],
      },
    });

    const tAOpen = new Date("2026-06-01T10:00:00.000Z");
    const tAResolve = new Date("2026-06-01T10:30:00.000Z"); // Duration: 30m = 1,800,000 ms
    const tBOpen = new Date("2026-06-01T11:00:00.000Z");
    const tBResolve = new Date("2026-06-01T12:30:00.000Z"); // Duration: 90m = 5,400,000 ms

    // Insert deterministic fixtures directly to assert exact millisecond MTTR aggregation:
    // (1,800,000 + 5,400,000) / 2 = 3,600,000 ms (60 minutes).
    const docs = await IncidentModel.insertMany([
      // 1. Incident A (Resolved P1): 30 minutes = 1,800,000 ms duration
      {
        ownerId: ownerObjIdA,
        incidentNumber: "INC-0001",
        title: "Resolved P1 Outage",
        description: "Deterministic resolved incident A.",
        severity: "P1",
        status: "RESOLVED",
        source: "MANUAL",
        originResourceId: originObjIdA,
        ...buildSnapshot(resA, "checkout-api"),
        timeline: [
          {
            id: new mongoose.Types.ObjectId().toString(),
            type: "INCIDENT_CREATED",
            timestamp: tAOpen,
            actorId: ownerObjIdA,
            message: "Incident INC-0001 opened",
            newStatus: "OPEN",
          },
        ],
        openedAt: tAOpen,
        resolvedAt: tAResolve,
        resolutionSummary: "Restored primary service.",
        reopenedCount: 0,
      },
      // 2. Incident B (Resolved P2): 90 minutes = 5,400,000 ms duration
      {
        ownerId: ownerObjIdA,
        incidentNumber: "INC-0002",
        title: "Resolved P2 Outage",
        description: "Deterministic resolved incident B.",
        severity: "P2",
        status: "RESOLVED",
        source: "MANUAL",
        originResourceId: originObjIdA,
        ...buildSnapshot(resA, "checkout-api"),
        timeline: [
          {
            id: new mongoose.Types.ObjectId().toString(),
            type: "INCIDENT_CREATED",
            timestamp: tBOpen,
            actorId: ownerObjIdA,
            message: "Incident INC-0002 opened",
            newStatus: "OPEN",
          },
        ],
        openedAt: tBOpen,
        resolvedAt: tBResolve,
        resolutionSummary: "Rolled back faulty deployment.",
        reopenedCount: 0,
      },
      // 3. Active OPEN P1 incident
      {
        ownerId: ownerObjIdA,
        incidentNumber: "INC-0003",
        title: "Active P1 Open Outage",
        description: "Active P1 open incident.",
        severity: "P1",
        status: "OPEN",
        source: "MANUAL",
        originResourceId: originObjIdA,
        ...buildSnapshot(resA, "checkout-api"),
        timeline: [
          {
            id: new mongoose.Types.ObjectId().toString(),
            type: "INCIDENT_CREATED",
            timestamp: tAOpen,
            actorId: ownerObjIdA,
            message: "Incident INC-0003 opened",
            newStatus: "OPEN",
          },
        ],
        openedAt: tAOpen,
        reopenedCount: 0,
      },
      // 4. Incident C: Active INVESTIGATING P3 incident (must be excluded from MTTR)
      {
        ownerId: ownerObjIdA,
        incidentNumber: "INC-0004",
        title: "Active P3 Investigating",
        description: "Active P3 investigating incident C.",
        severity: "P3",
        status: "INVESTIGATING",
        source: "MANUAL",
        originResourceId: originObjIdA,
        ...buildSnapshot(resA, "checkout-api"),
        timeline: [
          {
            id: new mongoose.Types.ObjectId().toString(),
            type: "INCIDENT_CREATED",
            timestamp: tBOpen,
            actorId: ownerObjIdA,
            message: "Incident INC-0004 opened",
            newStatus: "OPEN",
          },
        ],
        openedAt: tBOpen,
        investigationStartedAt: new Date(tBOpen.getTime() + 600_000),
        reopenedCount: 0,
      },
      // 5. Active MITIGATED P1 incident
      {
        ownerId: ownerObjIdA,
        incidentNumber: "INC-0005",
        title: "Active P1 Mitigated",
        description: "Active P1 mitigated incident.",
        severity: "P1",
        status: "MITIGATED",
        source: "MANUAL",
        originResourceId: originObjIdA,
        ...buildSnapshot(resA, "checkout-api"),
        timeline: [
          {
            id: new mongoose.Types.ObjectId().toString(),
            type: "INCIDENT_CREATED",
            timestamp: tAOpen,
            actorId: ownerObjIdA,
            message: "Incident INC-0005 opened",
            newStatus: "OPEN",
          },
        ],
        openedAt: tAOpen,
        mitigatedAt: tAResolve,
        reopenedCount: 0,
      },
      // 6. User B resolved P4 incident (must not bleed into User A stats)
      {
        ownerId: ownerObjIdB,
        incidentNumber: "INC-0001",
        title: "Tenant B Incident",
        description: "Belongs strictly to tenant B.",
        severity: "P4",
        status: "RESOLVED",
        source: "MANUAL",
        originResourceId: originObjIdB,
        ...buildSnapshot(resB, "tenant-b-api"),
        timeline: [
          {
            id: new mongoose.Types.ObjectId().toString(),
            type: "INCIDENT_CREATED",
            timestamp: tAOpen,
            actorId: ownerObjIdB,
            message: "Incident INC-0001 opened",
            newStatus: "OPEN",
          },
        ],
        openedAt: tAOpen,
        resolvedAt: new Date(tAOpen.getTime() + 9_999_000),
        resolutionSummary: "Tenant B fix.",
        reopenedCount: 0,
      },
    ]);

    const inc1Id = docs[0]!._id.toString();

    // Verify User A stats: (1,800,000 + 5,400,000) / 2 = 3,600,000 ms (60 minutes)
    const statsBeforeReopen = await userA.agent.get("/api/v1/incidents/stats");
    expect(statsBeforeReopen.status).toBe(200);
    expect(statsBeforeReopen.body.data).toEqual({
      totalIncidents: 5,
      activeIncidents: 3,
      openIncidents: 1,
      investigatingIncidents: 1,
      mitigatedIncidents: 1,
      resolvedIncidents: 2,
      activeCriticalIncidents: 2, // INC-0003 (OPEN P1) + INC-0005 (MITIGATED P1)
      severityDistribution: {
        P1: 3,
        P2: 1,
        P3: 1,
        P4: 0,
      },
      meanTimeToResolutionMs: 3_600_000,
    });

    // Reopen resolved P1 incident INC-0001 -> must become active & excluded from MTTR.
    const reopenRes = await userA.agent
      .patch(`/api/v1/incidents/${inc1Id}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        status: "INVESTIGATING",
        reason: "Symptoms recurred after traffic ramp.",
      });
    expect(reopenRes.status).toBe(200);

    const statsWhileReopened = await userA.agent.get("/api/v1/incidents/stats");
    expect(statsWhileReopened.status).toBe(200);
    expect(statsWhileReopened.body.data).toEqual({
      totalIncidents: 5,
      activeIncidents: 4,
      openIncidents: 1,
      investigatingIncidents: 2,
      mitigatedIncidents: 1,
      resolvedIncidents: 1,
      activeCriticalIncidents: 3, // INC-0001 reopened + INC-0003 + INC-0005
      severityDistribution: {
        P1: 3,
        P2: 1,
        P3: 1,
        P4: 0,
      },
      meanTimeToResolutionMs: 5_400_000, // Only INC-0002 (90m) remains resolved
    });

    // Mitigate and re-resolve INC-0001 -> uses updated resolvedAt minus original tAOpen!
    await userA.agent
      .patch(`/api/v1/incidents/${inc1Id}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "MITIGATED" });
    await userA.agent
      .patch(`/api/v1/incidents/${inc1Id}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        status: "RESOLVED",
        resolutionSummary: "Permanent configuration patch applied.",
      });

    // Verify original openedAt stayed tAOpen and fix new resolvedAt to 120 minutes (7,200,000 ms) after tAOpen:
    // (7,200,000 + 5,400,000) / 2 = 6,300,000 ms
    const beforeFixedTime = await IncidentModel.findById(inc1Id).lean();
    expect(beforeFixedTime?.openedAt.toISOString()).toBe(tAOpen.toISOString());

    await IncidentModel.updateOne(
      { _id: inc1Id },
      { $set: { resolvedAt: new Date(tAOpen.getTime() + 7_200_000) } },
    );

    const statsAfterReresolve = await userA.agent.get("/api/v1/incidents/stats");
    expect(statsAfterReresolve.status).toBe(200);
    expect(statsAfterReresolve.body.data).toEqual({
      totalIncidents: 5,
      activeIncidents: 3,
      openIncidents: 1,
      investigatingIncidents: 1,
      mitigatedIncidents: 1,
      resolvedIncidents: 2,
      activeCriticalIncidents: 2,
      severityDistribution: {
        P1: 3,
        P2: 1,
        P3: 1,
        P4: 0,
      },
      meanTimeToResolutionMs: 6_300_000,
    });
  });
});
