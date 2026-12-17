import { MAX_INCIDENT_SNAPSHOT_AFFECTED_RESOURCES } from "@infralens/shared";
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
import * as dependencyService from "../../src/services/dependency.service.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";

const INCIDENT_TEST_DB = "infralens_incident_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#IncidentPass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run incident tests against SRV/Atlas URI");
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
    environment: "DEVELOPMENT" | "TESTING" | "STAGING" | "PRODUCTION";
    type: "EC2" | "RDS" | "REDIS" | "LOAD_BALANCER" | "API_SERVICE";
    status: "HEALTHY" | "WARNING" | "CRITICAL" | "UNKNOWN";
  }> = {},
): Promise<string> {
  const res = await agent
    .post("/api/v1/resources")
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({
      name: overrides.name ?? "orders-db",
      provider: "AWS",
      type: overrides.type ?? "RDS",
      environment: overrides.environment ?? "PRODUCTION",
      region: "us-east-1",
      status: overrides.status ?? "HEALTHY",
      monthlyCostUsd: "120.00",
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

describe("Incident management API integration", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: INCIDENT_TEST_DB });
  }, 120_000);

  beforeEach(async () => {
    vi.restoreAllMocks();
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected() && mongoUri) {
      await connectDatabase({ uri: mongoUri, dbName: INCIDENT_TEST_DB });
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

  it("enforces authentication and CSRF protection across incident endpoints", async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();

    const unauthList = await request(app).get("/api/v1/incidents");
    expect(unauthList.status).toBe(401);
    expect(unauthList.body.code).toBe("UNAUTHORIZED");

    const unauthCreate = await request(app)
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Unauthenticated outage",
        description: "Should be rejected by requireAuth middleware.",
        severity: "P1",
        originResourceId: fakeId,
      });
    expect(unauthCreate.status).toBe(401);

    const userA = await registerAgent("Auth Owner", "auth-inc@example.com");
    const resourceId = await createResource(userA);

    const noCsrfCreate = await userA.post("/api/v1/incidents").send({
      title: "Database outage without CSRF header",
      description: "Missing X-Requested-With header must be blocked.",
      severity: "P1",
      originResourceId: resourceId,
    });
    expect(noCsrfCreate.status).toBe(403);
    expect(noCsrfCreate.body.code).toBe("CSRF_HEADER_MISSING");

    const noCsrfPatch = await userA
      .patch(`/api/v1/incidents/${fakeId}/status`)
      .send({ status: "INVESTIGATING" });
    expect(noCsrfPatch.status).toBe(403);

    const noCsrfNote = await userA
      .post(`/api/v1/incidents/${fakeId}/notes`)
      .send({ message: "Investigation update" });
    expect(noCsrfNote.status).toBe(403);
  });

  it("validates creation inputs, rejects forged protected fields, and blocks foreign or missing resources", async () => {
    const userA = await registerAgent("Owner A", "inc-owner-a@example.com");
    const userB = await registerAgent("Owner B", "inc-owner-b@example.com");
    const resourceA = await createResource(userA, { name: "owner-a-db" });
    const resourceB = await createResource(userB, { name: "owner-b-db" });
    const missingId = new mongoose.Types.ObjectId().toString();

    const invalidSeverity = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Invalid severity incident",
        description: "Severity P0 does not exist in schema.",
        severity: "P0",
        originResourceId: resourceA,
      });
    expect(invalidSeverity.status).toBe(400);
    expect(invalidSeverity.body.code).toBe("VALIDATION_ERROR");

    const invalidResourceId = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Invalid resource identifier",
        description: "Non-hex originResourceId must fail validation.",
        severity: "P2",
        originResourceId: "bad-resource-id",
      });
    expect(invalidResourceId.status).toBe(400);
    expect(invalidResourceId.body.code).toBe("VALIDATION_ERROR");

    const forgedOwner = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Forged owner incident",
        description: "Client cannot specify ownerId.",
        severity: "P2",
        originResourceId: resourceA,
        ownerId: new mongoose.Types.ObjectId().toString(),
      });
    expect(forgedOwner.status).toBe(400);
    expect(forgedOwner.body.code).toBe("VALIDATION_ERROR");

    const forgedNumber = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Forged incident number",
        description: "Client cannot supply incidentNumber.",
        severity: "P2",
        originResourceId: resourceA,
        incidentNumber: "INC-9999",
      });
    expect(forgedNumber.status).toBe(400);
    expect(forgedNumber.body.code).toBe("VALIDATION_ERROR");

    for (const forgedPayload of [
      { source: "SIMULATION" },
      { timeline: [] },
      { openedAt: new Date().toISOString() },
    ]) {
      const forgedRes = await userA
        .post("/api/v1/incidents")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          title: "Forged protected property",
          description: "Client cannot inject system-managed incident fields.",
          severity: "P2",
          originResourceId: resourceA,
          ...forgedPayload,
        });
      expect(forgedRes.status).toBe(400);
      expect(forgedRes.body.code).toBe("VALIDATION_ERROR");
    }

    const missingResource = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Missing resource outage",
        description: "Resource does not exist in MongoDB.",
        severity: "P1",
        originResourceId: missingId,
      });
    expect(missingResource.status).toBe(404);
    expect(missingResource.body.code).toBe("RESOURCE_NOT_FOUND");

    const foreignResource = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Cross-tenant outage attempt",
        description: "User A must not see or target User B resources.",
        severity: "P1",
        originResourceId: resourceB,
      });
    expect(foreignResource.status).toBe(404);
    expect(foreignResource.body.code).toBe("RESOURCE_NOT_FOUND");
    expect(await IncidentModel.countDocuments({})).toBe(0);
  });

  it("generates unique sequential incident numbers per owner under concurrent creation", async () => {
    const userA = await registerAgent("Seq Owner A", "seq-a@example.com");
    const userB = await registerAgent("Seq Owner B", "seq-b@example.com");
    const resA = await createResource(userA, { name: "seq-db-a" });
    const resB = await createResource(userB, { name: "seq-db-b" });

    const concurrentA = await Promise.all(
      [1, 2, 3, 4].map((index) =>
        userA
          .post("/api/v1/incidents")
          .set("X-Requested-With", "XMLHttpRequest")
          .send({
            title: `Concurrent outage ${index}`,
            description: `Concurrent database error batch item ${index}.`,
            severity: "P2",
            originResourceId: index % 2 === 0 ? resA.toUpperCase() : resA,
          }),
      ),
    );

    for (const response of concurrentA) {
      expect(response.status).toBe(201);
      expect(response.body.data.incident.source).toBe("MANUAL");
      expect(response.body.data.incident.status).toBe("OPEN");
      expect(response.body.data.incident.originResourceId).toBe(resA);
    }

    const numbersA = concurrentA
      .map((response) => response.body.data.incident.incidentNumber as string)
      .sort();
    expect(numbersA).toEqual(["INC-0001", "INC-0002", "INC-0003", "INC-0004"]);

    // Owner B sequence starts independently at INC-0001.
    const resBIncident = await userB
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Owner B first incident",
        description: "Independent incident numbering per owner workspace.",
        severity: "P3",
        originResourceId: resB,
      });

    expect(resBIncident.status).toBe(201);
    expect(resBIncident.body.data.incident.incidentNumber).toBe("INC-0001");
  });

  it("captures an immutable BFS impact snapshot preserved across graph edits and resource deletion without mutating health statuses", async () => {
    const userA = await registerAgent("Snapshot Owner", "snapshot@example.com");

    const ordersDbId = await createResource(userA, {
      name: "Orders Database",
      type: "RDS",
      status: "HEALTHY",
    });
    const paymentSvcId = await createResource(userA, {
      name: "Payment Service",
      type: "API_SERVICE",
      status: "HEALTHY",
    });
    const checkoutSvcId = await createResource(userA, {
      name: "Checkout Service",
      type: "API_SERVICE",
      status: "HEALTHY",
    });
    const gatewayId = await createResource(userA, {
      name: "API Gateway",
      type: "LOAD_BALANCER",
      status: "HEALTHY",
    });
    const cacheId = await createResource(userA, {
      name: "Session Cache",
      type: "REDIS",
      status: "HEALTHY",
    });

    await linkDependency(userA, paymentSvcId, ordersDbId);
    await linkDependency(userA, checkoutSvcId, paymentSvcId);
    await linkDependency(userA, gatewayId, checkoutSvcId);
    await linkDependency(userA, gatewayId, cacheId);

    const createRes = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Production database unavailable",
        description: "Orders database is unavailable and payment requests are failing.",
        severity: "P1",
        originResourceId: ordersDbId,
      });

    expect(createRes.status).toBe(201);
    const created = createRes.body.data.incident;
    expect(created.incidentNumber).toBe("INC-0001");
    expect(created.originResourceSnapshot).toEqual({
      id: ordersDbId,
      name: "Orders Database",
      environment: "PRODUCTION",
      type: "RDS",
      provider: "AWS",
    });
    expect(created.impactSnapshot).toMatchObject({
      originResourceId: ordersDbId,
      originResourceName: "Orders Database",
      originEnvironment: "PRODUCTION",
      originResourceType: "RDS",
      originProvider: "AWS",
      totalAffected: 3,
      directlyAffected: 1,
      indirectlyAffected: 2,
      maximumDepth: 3,
      affectedResources: [
        {
          resourceId: paymentSvcId,
          name: "Payment Service",
          distance: 1,
          impactType: "DIRECT",
        },
        {
          resourceId: checkoutSvcId,
          name: "Checkout Service",
          distance: 2,
          impactType: "INDIRECT",
        },
        {
          resourceId: gatewayId,
          name: "API Gateway",
          distance: 3,
          impactType: "INDIRECT",
        },
      ],
    });

    // Manual incident creation must not mutate resource health statuses.
    const dbResourceAfter = await ResourceModel.findById(ordersDbId).lean();
    expect(dbResourceAfter?.status).toBe("HEALTHY");

    // Mutate infrastructure: rename affected AND origin resources, add new edges,
    // remove existing edges, change status, and delete resources.
    const renameAffected = await userA
      .patch(`/api/v1/resources/${paymentSvcId}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ name: "Renamed Payment Service", status: "CRITICAL" });
    expect(renameAffected.status).toBe(200);

    const renameOrigin = await userA
      .patch(`/api/v1/resources/${ordersDbId}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ name: "Renamed Orders Database", status: "CRITICAL" });
    expect(renameOrigin.status).toBe(200);

    // Add a brand new dependency after incident creation (Session Cache -> Orders DB).
    await linkDependency(userA, cacheId, ordersDbId);

    await userA
      .delete(`/api/v1/resources/${gatewayId}/dependencies/${checkoutSvcId}`)
      .set("X-Requested-With", "XMLHttpRequest");
    await userA
      .delete(`/api/v1/resources/${checkoutSvcId}/dependencies/${paymentSvcId}`)
      .set("X-Requested-With", "XMLHttpRequest");
    await userA
      .delete(`/api/v1/resources/${paymentSvcId}/dependencies/${ordersDbId}`)
      .set("X-Requested-With", "XMLHttpRequest");
    await userA
      .delete(`/api/v1/resources/${cacheId}/dependencies/${ordersDbId}`)
      .set("X-Requested-With", "XMLHttpRequest");
    const deleteOriginRes = await userA
      .delete(`/api/v1/resources/${ordersDbId}`)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(deleteOriginRes.status).toBe(200);

    // Historical snapshot remains intact despite renames, edge edits, and origin deletion.
    const fetched = await userA.get(`/api/v1/incidents/${created.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.data.incident.originResourceSnapshot.name).toBe(
      "Orders Database",
    );
    expect(fetched.body.data.incident.impactSnapshot.affectedResources).toEqual(
      created.impactSnapshot.affectedResources,
    );
  });

  it("supports search, filtering, pagination, sorting, and strict cross-user isolation", async () => {
    const userA = await registerAgent("Query Owner A", "query-a@example.com");
    const userB = await registerAgent("Query Owner B", "query-b@example.com");

    const dbId = await createResource(userA, { name: "primary-db" });
    const apiId = await createResource(userA, { name: "public-api" });
    const bDbId = await createResource(userB, { name: "tenant-b-db" });

    const createOne = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Database connection exhaustion (prod)+",
        description: "Primary DB connections exceeded pool limit.",
        severity: "P1",
        originResourceId: dbId,
      });
    const inc1Id = createOne.body.data.incident.id as string;

    const createTwo = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "API latency spike",
        description: "Public API p95 latency doubled in us-east-1.",
        severity: "P3",
        originResourceId: apiId,
      });
    const inc2Id = createTwo.body.data.incident.id as string;

    const createThree = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Database replica lag",
        description: "Replica lagging by 45 seconds behind primary.",
        severity: "P2",
        originResourceId: dbId,
      });
    expect(createThree.status).toBe(201);

    await userA
      .patch(`/api/v1/incidents/${inc2Id}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING" });

    // Create User B incident to ensure strict isolation.
    const incB = await userB
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Database failure in tenant B",
        description: "Should never appear in tenant A queries.",
        severity: "P1",
        originResourceId: bDbId,
      });
    expect(incB.status).toBe(201);

    // Search with regex metacharacters works safely.
    const specialSearch = await userA
      .get("/api/v1/incidents")
      .query({ search: "(prod)+" });
    expect(specialSearch.status).toBe(200);
    expect(specialSearch.body.data.incidents).toHaveLength(1);
    expect(specialSearch.body.data.incidents[0].id).toBe(inc1Id);

    // Search by incidentNumber works.
    const byNumber = await userA.get("/api/v1/incidents").query({ search: "INC-0002" });
    expect(byNumber.status).toBe(200);
    expect(byNumber.body.data.incidents).toHaveLength(1);
    expect(byNumber.body.data.incidents[0].id).toBe(inc2Id);

    // Filter by originResourceId & status & pagination.
    const filtered = await userA.get("/api/v1/incidents").query({
      originResourceId: dbId.toUpperCase(),
      status: "OPEN",
      page: 1,
      limit: 1,
      sortOrder: "asc",
    });
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.incidents).toHaveLength(1);
    expect(filtered.body.data.incidents[0].incidentNumber).toBe("INC-0001");
    expect(filtered.body.data.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
      hasNextPage: true,
      hasPreviousPage: false,
    });

    // User B cannot retrieve User A's incident.
    const crossTenantGet = await userB.get(`/api/v1/incidents/${inc1Id}`);
    expect(crossTenantGet.status).toBe(404);
    expect(crossTenantGet.body.code).toBe("INCIDENT_NOT_FOUND");
  });

  it("refuses truncation when impact snapshot exceeds storage limits, blocks incident on impact failure, and releases owner lock", async () => {
    const userA = await registerAgent("Limit Owner", "limit@example.com");
    const resourceId = await createResource(userA, { name: "critical-core" });

    // 1. Oversized impact snapshot rejects with 422 instead of truncating.
    vi.spyOn(dependencyService, "getFailureImpactAnalysis").mockResolvedValueOnce({
      origin: { id: resourceId, name: "critical-core" },
      summary: {
        totalAffected: MAX_INCIDENT_SNAPSHOT_AFFECTED_RESOURCES + 1,
        directlyAffected: MAX_INCIDENT_SNAPSHOT_AFFECTED_RESOURCES + 1,
        indirectlyAffected: 0,
        maximumDepth: 1,
      },
      affectedResources: Array.from(
        { length: MAX_INCIDENT_SNAPSHOT_AFFECTED_RESOURCES + 1 },
        (_, i) => ({
          id: new mongoose.Types.ObjectId().toString(),
          name: `node-${i}`,
          distance: 1,
          impactType: "DIRECT" as const,
        }),
      ),
    });

    const tooLarge = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Oversized blast radius incident",
        description: "Snapshot exceeding cap must be rejected explicitly.",
        severity: "P1",
        originResourceId: resourceId,
      });
    expect(tooLarge.status).toBe(422);
    expect(tooLarge.body.code).toBe("IMPACT_SNAPSHOT_LIMIT_EXCEEDED");
    expect(await IncidentModel.countDocuments({})).toBe(0);

    // 2. Database error inside lock does not create incident, leak secrets, or strand owner lock.
    vi.spyOn(dependencyService, "getFailureImpactAnalysis").mockRejectedValueOnce(
      new Error("mongodb+srv://user:secret@cluster/failure"),
    );

    const dbFail = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Database failure during impact capture",
        description: "Must return safe 500 without leaking URI.",
        severity: "P1",
        originResourceId: resourceId,
      });
    expect(dbFail.status).toBe(500);
    expect(dbFail.body.code).toBe("INTERNAL_SERVER_ERROR");
    expect(JSON.stringify(dbFail.body)).not.toContain("mongodb+srv");
    expect(await IncidentModel.countDocuments({})).toBe(0);

    // 3. Subsequent create succeeds, proving withOwnerLock was released cleanly.
    const recovery = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Recovered incident creation",
        description: "Owner lock released cleanly after prior errors.",
        severity: "P2",
        originResourceId: resourceId,
      });
    expect(recovery.status).toBe(201);
    expect(recovery.body.data.incident.incidentNumber).toBe("INC-0001");
  });

  it("handles 500 vs 501 real affected resources without truncation and handles persistence/counter failures safely", async () => {
    const userA = await registerAgent("Scale Owner", "scale-500@example.com");
    const meRes = await userA.get("/api/v1/auth/me");
    const ownerObjId = new mongoose.Types.ObjectId(meRes.body.data.user.id as string);

    const originId = await createResource(userA, { name: "scale-origin-db" });
    const originObjId = new mongoose.Types.ObjectId(originId);

    // Seed 500 real dependent resources + edges directly in MongoMemoryServer.
    const depResources = await ResourceModel.insertMany(
      Array.from({ length: MAX_INCIDENT_SNAPSHOT_AFFECTED_RESOURCES }, (_, idx) => ({
        ownerId: ownerObjId,
        name: `scale-svc-${String(idx + 1).padStart(3, "0")}`,
        normalizedName: `scale-svc-${String(idx + 1).padStart(3, "0")}`,
        provider: "AWS",
        type: "API_SERVICE",
        environment: "PRODUCTION",
        region: "us-east-1",
        status: "HEALTHY",
        monthlyCostCents: 1000,
      })),
    );
    await DependencyModel.insertMany(
      depResources.map((doc) => ({
        ownerId: ownerObjId,
        sourceResourceId: doc._id,
        targetResourceId: originObjId,
      })),
    );

    // Exactly 500 affected resources must succeed without truncation.
    const atLimit = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Full 500 affected snapshot",
        description: "Boundary check at exactly 500 downstream dependents.",
        severity: "P1",
        originResourceId: originId,
      });
    expect(atLimit.status).toBe(201);
    expect(atLimit.body.data.incident.incidentNumber).toBe("INC-0001");
    expect(atLimit.body.data.incident.impactSnapshot.totalAffected).toBe(500);
    expect(atLimit.body.data.incident.impactSnapshot.affectedResources).toHaveLength(500);

    // Adding the 501st dependent must reject cleanly with 422 and zero extra incident docs.
    const extraSvcId = await createResource(userA, { name: "scale-svc-501" });
    await linkDependency(userA, extraSvcId, originId);

    const overLimit = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Over 500 affected snapshot",
        description: "501 downstream dependents must be rejected explicitly.",
        severity: "P1",
        originResourceId: originId,
      });
    expect(overLimit.status).toBe(422);
    expect(overLimit.body.code).toBe("IMPACT_SNAPSHOT_LIMIT_EXCEEDED");
    expect(await IncidentModel.countDocuments({ ownerId: ownerObjId })).toBe(1);

    // Counter formatting beyond INC-9999 and intentional counter gap after failed IncidentModel.create.
    await CounterModel.updateOne(
      { ownerId: ownerObjId, scope: "incident" },
      { $set: { seq: 9999 } },
    );

    const isolatedOrigin = await createResource(userA, { name: "isolated-origin" });
    const over9999 = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Ten thousandth incident formatting",
        description: "Counter beyond INC-9999 formats cleanly without truncation.",
        severity: "P3",
        originResourceId: isolatedOrigin,
      });
    expect(over9999.status).toBe(201);
    expect(over9999.body.data.incident.incidentNumber).toBe("INC-10000");

    // Persistence failure after counter increment permits gap and releases lock.
    vi.spyOn(IncidentModel, "create").mockRejectedValueOnce(
      new Error("Simulated persistence error after counter increment"),
    );
    const persistFail = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Failed persistence creates permitted gap",
        description: "Lock releases and counter advances past failed write.",
        severity: "P2",
        originResourceId: isolatedOrigin,
      });
    expect(persistFail.status).toBe(500);

    // Next create gets INC-10002 (INC-10001 skipped cleanly, lock released).
    const afterGap = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Post-gap incident creation",
        description: "Verifies sequence gap tolerance and owner lock recovery.",
        severity: "P2",
        originResourceId: isolatedOrigin,
      });
    expect(afterGap.status).toBe(201);
    expect(afterGap.body.data.incident.incidentNumber).toBe("INC-10002");

    // Counter failure releases lock and rejects safely.
    vi.spyOn(CounterModel, "findOneAndUpdate").mockRejectedValueOnce(
      new Error("mongodb+srv://user:secret@cluster/counter-fail"),
    );
    const counterFail = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Counter failure check",
        description: "Must return safe 500 without leaking credentials.",
        severity: "P2",
        originResourceId: isolatedOrigin,
      });
    expect(counterFail.status).toBe(500);
    expect(JSON.stringify(counterFail.body)).not.toContain("mongodb+srv");
  });
});
