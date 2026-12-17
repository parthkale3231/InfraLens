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

const SIM_TEST_DB = "infralens_simulation_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#SimPass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run simulation tests against SRV/Atlas URI");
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
    type: "RDS" | "DATABASE" | "REDIS" | "LOAD_BALANCER" | "API_SERVICE";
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
      type: overrides.type ?? "DATABASE",
      environment: "PRODUCTION",
      region: "us-east-1",
      status: overrides.status ?? "HEALTHY",
      monthlyCostUsd: "80.00",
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

describe("Failure Simulation lifecycle, concurrency, isolation, and analytics integration", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: SIM_TEST_DB });
  }, 120_000);

  beforeEach(async () => {
    vi.restoreAllMocks();
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected() && mongoUri) {
      await connectDatabase({ uri: mongoUri, dbName: SIM_TEST_DB });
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

  it("enforces authentication, CSRF protection, ID validation, and cross-tenant isolation", async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();

    expect((await request(app).get("/api/v1/simulations/active")).status).toBe(401);
    expect((await request(app).get("/api/v1/simulations")).status).toBe(401);
    expect(
      (
        await request(app)
          .post("/api/v1/simulations")
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ resourceId: fakeId })
      ).status,
    ).toBe(401);

    const userA = await registerAgent("Sim Auth A", "sim-auth-a@example.com");
    const userB = await registerAgent("Sim Auth B", "sim-auth-b@example.com");
    const resA = await createResource(userA, { name: "a-db" });
    const resB = await createResource(userB, { name: "b-db" });

    // Missing CSRF header rejected on mutations.
    const noCsrfStart = await userA
      .post("/api/v1/simulations")
      .send({ resourceId: resA });
    expect(noCsrfStart.status).toBe(403);
    expect(noCsrfStart.body.code).toBe("CSRF_HEADER_MISSING");

    const noCsrfRecover = await userA
      .post(`/api/v1/simulations/${fakeId}/recover`)
      .send({ recoveryNote: "Recovered" });
    expect(noCsrfRecover.status).toBe(403);

    // Malformed identifiers & forged fields rejected.
    expect((await userA.get("/api/v1/simulations/bad-id")).status).toBe(400);
    expect(
      (
        await userA
          .post("/api/v1/simulations")
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ resourceId: resA, source: "MANUAL" })
      ).status,
    ).toBe(400);

    // Foreign resource target rejected with 404.
    const foreignTarget = await userA
      .post("/api/v1/simulations")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ resourceId: resB });
    expect(foreignTarget.status).toBe(404);
    expect(foreignTarget.body.code).toBe("RESOURCE_NOT_FOUND");

    // Empty active simulation returns 200 with nulls.
    const emptyActive = await userA.get("/api/v1/simulations/active");
    expect(emptyActive.status).toBe(200);
    expect(emptyActive.body.data).toEqual({ simulation: null, overlay: null });
  });

  it("creates simulation-tagged incidents atomically, builds non-destructive overlays, blocks target deletion, and isolates manual MTTR", async () => {
    const userA = await registerAgent("SRE Sim", "sre-sim@example.com");

    const gatewayId = await createResource(userA, {
      name: "Gateway",
      type: "LOAD_BALANCER",
      status: "CRITICAL", // Must NOT be downgraded to WARNING in overlay
    });
    const checkoutId = await createResource(userA, {
      name: "Checkout",
      type: "API_SERVICE",
      status: "HEALTHY",
    });
    const paymentsId = await createResource(userA, {
      name: "Payments",
      type: "API_SERVICE",
      status: "HEALTHY",
    });
    const ordersDbId = await createResource(userA, {
      name: "OrdersDB",
      type: "DATABASE",
      status: "HEALTHY",
    });
    const catalogId = await createResource(userA, {
      name: "Catalog",
      type: "API_SERVICE",
      status: "HEALTHY",
    });
    const redisId = await createResource(userA, {
      name: "Redis",
      type: "REDIS",
      status: "HEALTHY",
    });

    await linkDependency(userA, gatewayId, checkoutId);
    await linkDependency(userA, gatewayId, catalogId);
    await linkDependency(userA, checkoutId, paymentsId);
    await linkDependency(userA, paymentsId, ordersDbId);
    await linkDependency(userA, catalogId, redisId);

    const startRes = await userA
      .post("/api/v1/simulations")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        resourceId: ordersDbId.toUpperCase(),
        severity: "P1",
      });

    expect(startRes.status).toBe(201);
    const { simulation, overlay, incident } = startRes.body.data;

    expect(simulation).toMatchObject({
      status: "ACTIVE",
      type: "RESOURCE_FAILURE",
      targetResourceId: ordersDbId,
      incidentNumber: "INC-0001",
      incidentStatus: "OPEN",
      incidentSeverity: "P1",
      impactSummary: {
        totalAffected: 3,
        directlyAffected: 1,
        indirectlyAffected: 2,
        maximumDepth: 3,
      },
    });
    expect(incident).toMatchObject({
      source: "SIMULATION",
      status: "OPEN",
      title: "[Simulation] OrdersDB failure",
      originResourceId: ordersDbId,
    });

    // Recorded DB statuses must remain completely unchanged.
    const ordersDbDoc = await ResourceModel.findById(ordersDbId).lean();
    const paymentsDoc = await ResourceModel.findById(paymentsId).lean();
    expect(ordersDbDoc?.status).toBe("HEALTHY");
    expect(paymentsDoc?.status).toBe("HEALTHY");

    // Overlay validates FAILED, IMPACTED, UNAFFECTED, and preserves CRITICAL Gateway.
    const overlayById = new Map(
      (overlay.resources as Array<Record<string, unknown>>).map((r) => [
        r["resourceId"],
        r,
      ]),
    );
    expect(overlayById.get(ordersDbId)).toMatchObject({
      recordedStatus: "HEALTHY",
      simulationState: "FAILED",
      effectiveStatus: "CRITICAL",
      dependencyDistance: 0,
    });
    expect(overlayById.get(paymentsId)).toMatchObject({
      recordedStatus: "HEALTHY",
      simulationState: "IMPACTED",
      effectiveStatus: "WARNING",
      dependencyDistance: 1,
      impactType: "DIRECT",
    });
    expect(overlayById.get(checkoutId)).toMatchObject({
      simulationState: "IMPACTED",
      effectiveStatus: "WARNING",
      dependencyDistance: 2,
      impactType: "INDIRECT",
    });
    expect(overlayById.get(gatewayId)).toMatchObject({
      recordedStatus: "CRITICAL",
      simulationState: "IMPACTED",
      effectiveStatus: "CRITICAL", // Not downgraded!
      dependencyDistance: 3,
    });
    expect(overlayById.get(catalogId)).toMatchObject({
      recordedStatus: "HEALTHY",
      simulationState: "UNAFFECTED",
      effectiveStatus: "HEALTHY",
    });
    expect(overlayById.get(redisId)).toMatchObject({
      simulationState: "UNAFFECTED",
      effectiveStatus: "HEALTHY",
    });

    // Duplicate active simulation rejected with 409 ACTIVE_SIMULATION_EXISTS.
    const dupActive = await userA
      .post("/api/v1/simulations")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ resourceId: redisId });
    expect(dupActive.status).toBe(409);
    expect(dupActive.body.code).toBe("ACTIVE_SIMULATION_EXISTS");

    // Target resource deletion blocked while active simulation targets it (even after removing edges).
    await userA
      .delete(`/api/v1/resources/${paymentsId}/dependencies/${ordersDbId}`)
      .set("X-Requested-With", "XMLHttpRequest");
    const blockedDelete = await userA
      .delete(`/api/v1/resources/${ordersDbId}`)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(blockedDelete.status).toBe(409);
    expect(blockedDelete.body.code).toBe("RESOURCE_IN_ACTIVE_SIMULATION");

    // Create a manual resolved incident on Redis and resolve the simulation incident too:
    // verify ?source filtering and that operational MTTR excludes SIMULATION incidents.
    const manualInc = await userA
      .post("/api/v1/incidents")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Real Redis issue",
        description: "Actual manual operational incident on Redis.",
        severity: "P2",
        originResourceId: redisId,
      });
    const manualId = manualInc.body.data.incident.id as string;
    await userA
      .patch(`/api/v1/incidents/${manualId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING" });
    await userA
      .patch(`/api/v1/incidents/${manualId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "MITIGATED" });
    await userA
      .patch(`/api/v1/incidents/${manualId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "RESOLVED", resolutionSummary: "Redis memory scaled cleanly." });

    const onlySim = await userA.get("/api/v1/incidents").query({ source: "SIMULATION" });
    expect(onlySim.status).toBe(200);
    expect(onlySim.body.data.incidents).toHaveLength(1);
    expect(onlySim.body.data.incidents[0].source).toBe("SIMULATION");

    const onlyManualStats = await userA.get("/api/v1/incidents/stats");
    expect(onlyManualStats.status).toBe(200);
    expect(onlyManualStats.body.data.totalIncidents).toBe(1);
    expect(onlyManualStats.body.data.resolvedIncidents).toBe(1);

    const simStats = await userA
      .get("/api/v1/incidents/stats")
      .query({ source: "SIMULATION" });
    expect(simStats.status).toBe(200);
    expect(simStats.body.data.totalIncidents).toBe(1);
    expect(simStats.body.data.openIncidents).toBe(1);
  });

  it("enforces one-active-simulation concurrently per user, allows concurrent multi-user simulations, and releases lock on DB errors", async () => {
    const userA = await registerAgent("Race A", "sim-race-a@example.com");
    const userB = await registerAgent("Race B", "sim-race-b@example.com");
    const resA1 = await createResource(userA, { name: "race-a1" });
    const resA2 = await createResource(userA, { name: "race-a2" });
    const resB = await createResource(userB, { name: "race-b1" });

    // 1. Concurrent starts for same user -> exactly one 201 and one 409, plus independent User B -> 201.
    const [aTry1, aTry2, bTry] = await Promise.all([
      userA
        .post("/api/v1/simulations")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ resourceId: resA1 }),
      userA
        .post("/api/v1/simulations")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ resourceId: resA2 }),
      userB
        .post("/api/v1/simulations")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ resourceId: resB }),
    ]);

    expect([aTry1.status, aTry2.status].sort()).toEqual([201, 409]);
    expect(bTry.status).toBe(201);
    const aWinner = aTry1.status === 201 ? aTry1 : aTry2;
    const simAId = aWinner.body.data.simulation.id as string;
    const simBId = bTry.body.data.simulation.id as string;

    // Cross-user isolation on GET /:id.
    expect((await userB.get(`/api/v1/simulations/${simAId}`)).status).toBe(404);
    expect((await userA.get(`/api/v1/simulations/${simBId}`)).status).toBe(404);

    // 2. Database error during simulation creation leaves zero orphans and releases lock.
    const userC = await registerAgent("Fail C", "sim-fail-c@example.com");
    const resC = await createResource(userC, { name: "fail-c-db" });

    vi.spyOn(dependencyService, "getFailureImpactAnalysis").mockRejectedValueOnce(
      new Error("mongodb+srv://user:secret@cluster/fail"),
    );

    const dbFail = await userC
      .post("/api/v1/simulations")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ resourceId: resC });
    expect(dbFail.status).toBe(500);
    expect(JSON.stringify(dbFail.body)).not.toContain("mongodb+srv");
    expect(
      (await userC.get("/api/v1/simulations/active")).body.data.simulation,
    ).toBeNull();

    // Lock released: subsequent creation succeeds.
    const recoverCreate = await userC
      .post("/api/v1/simulations")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ resourceId: resC });
    expect(recoverCreate.status).toBe(201);
  });

  it("aborts cleanly on pre-creation overlay resource query failure, performs no post-create graph reads, and keeps list projection lightweight", async () => {
    const userA = await registerAgent("PreFetch Owner", "prefetch@example.com");
    const targetId = await createResource(userA, {
      name: "prefetch-db",
      status: "HEALTHY",
    });
    const callerId = await createResource(userA, {
      name: "prefetch-api",
      type: "API_SERVICE",
      status: "HEALTHY",
    });
    await linkDependency(userA, callerId, targetId);

    // 1. Pre-creation overlay ResourceModel.find rejection aborts cleanly before persistence.
    vi.spyOn(ResourceModel, "find").mockImplementationOnce((() => ({
      select: () => ({
        lean: () =>
          Promise.reject(new Error("mongodb+srv://user:PreFetchSecret@cluster/fail")),
      }),
    })) as unknown as typeof ResourceModel.find);

    const failRes = await userA
      .post("/api/v1/simulations")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ resourceId: targetId });

    expect(failRes.status).toBe(500);
    expect(failRes.body.code).toBe("INTERNAL_SERVER_ERROR");
    expect(JSON.stringify(failRes.body)).not.toContain("PreFetchSecret");
    expect(await IncidentModel.countDocuments({ source: "SIMULATION" })).toBe(0);
    expect(
      (await userA.get("/api/v1/simulations/active")).body.data.simulation,
    ).toBeNull();

    vi.restoreAllMocks();

    // 2. Subsequent creation succeeds, returns full overlay, preserves DB health, and avoids post-create ResourceModel reads.
    const callOrder: string[] = [];
    const origFind = ResourceModel.find.bind(ResourceModel);
    const origCreate = IncidentModel.create.bind(IncidentModel);
    vi.spyOn(ResourceModel, "find").mockImplementation(((
      ...args: Parameters<typeof origFind>
    ) => {
      callOrder.push("ResourceModel.find");
      return origFind(...args);
    }) as unknown as typeof ResourceModel.find);
    vi.spyOn(IncidentModel, "create").mockImplementation(((
      ...args: Parameters<typeof origCreate>
    ) => {
      callOrder.push("IncidentModel.create");
      return origCreate(...args);
    }) as unknown as typeof IncidentModel.create);

    const okRes = await userA
      .post("/api/v1/simulations")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ resourceId: targetId });

    vi.restoreAllMocks();

    expect(okRes.status).toBe(201);
    expect(okRes.body.data.overlay.summary).toEqual({
      totalResources: 2,
      failedCount: 1,
      impactedCount: 1,
      unaffectedCount: 0,
    });
    expect(callOrder[callOrder.length - 1]).toBe("IncidentModel.create");
    expect((await ResourceModel.findById(targetId).lean())?.status).toBe("HEALTHY");

    // Duplicate active protection still holds cleanly.
    const dupRes = await userA
      .post("/api/v1/simulations")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ resourceId: callerId });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.code).toBe("ACTIVE_SIMULATION_EXISTS");

    // Paginated simulation listing returns summary without affectedResources or timeline bloat.
    const listRes = await userA.get("/api/v1/simulations");
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.simulations).toHaveLength(1);
    expect(listRes.body.data.simulations[0]).toMatchObject({
      incidentNumber: "INC-0001",
      status: "ACTIVE",
      impactSummary: { totalAffected: 1, directlyAffected: 1 },
    });
    expect(listRes.body.data.simulations[0]).not.toHaveProperty("timeline");
    expect(listRes.body.data.simulations[0]).not.toHaveProperty("impactSnapshot");
  });
});
