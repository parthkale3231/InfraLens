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
import { DependencyModel } from "../../src/models/dependency.model.js";
import { IncidentModel } from "../../src/models/incident.model.js";
import { ResourceModel } from "../../src/models/resource.model.js";
import { UserModel } from "../../src/models/user.model.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";

const SIM_RCA_TEST_DB = "infralens_simulation_rca_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#SimRcaPass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run simulation RCA tests against SRV/Atlas URI");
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
    type: "DATABASE" | "REDIS" | "LOAD_BALANCER" | "API_SERVICE";
    status: "HEALTHY" | "WARNING" | "CRITICAL" | "UNKNOWN";
  }> = {},
): Promise<string> {
  const res = await agent
    .post("/api/v1/resources")
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({
      name: overrides.name ?? "api-svc",
      provider: "AWS",
      type: overrides.type ?? "API_SERVICE",
      environment: "PRODUCTION",
      region: "us-east-1",
      status: overrides.status ?? "HEALTHY",
      monthlyCostUsd: "60.00",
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

describe("Simulation-aware RootLens analysis API integration", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: SIM_RCA_TEST_DB });
  }, 120_000);

  beforeEach(async () => {
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected() && mongoUri) {
      await connectDatabase({ uri: mongoUri, dbName: SIM_RCA_TEST_DB });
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

  it("evaluates simulated RootLens evidence cleanly while keeping normal RootLens and DB states isolated", async () => {
    const userA = await registerAgent("Sim RCA A", "sim-rca-a@example.com");
    const userB = await registerAgent("Sim RCA B", "sim-rca-b@example.com");

    const gatewayId = await createResource(userA, {
      name: "Gateway",
      type: "LOAD_BALANCER",
      status: "HEALTHY",
    });
    const checkoutId = await createResource(userA, {
      name: "Checkout",
      type: "API_SERVICE",
      status: "WARNING", // Pre-existing manual warning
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
      .send({ resourceId: ordersDbId });
    expect(startRes.status).toBe(201);
    const simId = startRes.body.data.simulation.id as string;

    // 1. Investigating Payments identifies OrdersDB as SIMULATED_FAILURE without labeling it recorded CRITICAL.
    const paySimRca = await userA.get(
      `/api/v1/simulations/${simId.toUpperCase()}/root-cause/${paymentsId.toUpperCase()}`,
    );
    expect(paySimRca.status).toBe(200);
    expect(paySimRca.body.data.analysis).toMatchObject({
      evidenceSource: "SIMULATED_INFRASTRUCTURE_STATE",
      analysisStatus: "CANDIDATES_FOUND",
      primaryCandidate: {
        resourceId: ordersDbId,
        name: "OrdersDB",
        status: "CRITICAL",
        evidenceOrigin: "SIMULATED_FAILURE",
        distance: 1,
        relationship: "DIRECT",
        investigationPriority: "HIGH",
      },
    });
    expect(paySimRca.body.data.analysis.primaryCandidate.evidence[0]).toContain(
      "simulated CRITICAL",
    );
    expect(paySimRca.body.data.analysis.primaryCandidate.evidence[0]).not.toContain(
      "recorded CRITICAL",
    );

    // 2. Normal RootLens endpoint continues reading persisted DB statuses independently of simulation!
    const normalPayRca = await userA.get(`/api/v1/resources/${paymentsId}/root-cause`);
    expect(normalPayRca.status).toBe(200);
    expect(normalPayRca.body.data.evidenceSource).toBe("CURRENT_RECORDED_RESOURCE_STATE");
    expect(normalPayRca.body.data.analysisStatus).toBe("NO_UNHEALTHY_DEPENDENCIES");

    // 3. Investigating Gateway ranks OrdersDB (SIMULATED_FAILURE CRITICAL) before Checkout (RECORDED_HEALTH WARNING),
    // and never flags healthy Payments even though Payments has IMPACTED WARNING overlay!
    const gwSimRca = await userA.get(
      `/api/v1/simulations/${simId}/root-cause/${gatewayId}`,
    );
    expect(gwSimRca.status).toBe(200);
    expect(
      gwSimRca.body.data.analysis.candidates.map((c: Record<string, unknown>) => ({
        id: c["resourceId"],
        origin: c["evidenceOrigin"],
        status: c["status"],
      })),
    ).toEqual([
      { id: ordersDbId, origin: "SIMULATED_FAILURE", status: "CRITICAL" },
      { id: checkoutId, origin: "RECORDED_HEALTH", status: "WARNING" },
    ]);

    // 4. Investigating unrelated Catalog does NOT force simulated OrdersDB into candidates.
    const catSimRca = await userA.get(
      `/api/v1/simulations/${simId}/root-cause/${catalogId}`,
    );
    expect(catSimRca.status).toBe(200);
    expect(catSimRca.body.data.analysis.analysisStatus).toBe("NO_UNHEALTHY_DEPENDENCIES");

    // 5. Foreign user and invalid ID checks.
    expect(
      (await userB.get(`/api/v1/simulations/${simId}/root-cause/${paymentsId}`)).status,
    ).toBe(404);
    expect(
      (
        await userA.get(
          `/api/v1/simulations/${simId}/root-cause/${new mongoose.Types.ObjectId().toString()}`,
        )
      ).status,
    ).toBe(404);

    // 6. Recover simulation -> simulation-aware RCA on recovered simulation returns 409 SIMULATION_NOT_ACTIVE.
    expect(
      (
        await userA
          .post(`/api/v1/simulations/${simId}/recover`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ recoveryNote: "Recovered after test." })
      ).status,
    ).toBe(200);

    const recoveredRca = await userA.get(
      `/api/v1/simulations/${simId}/root-cause/${paymentsId}`,
    );
    expect(recoveredRca.status).toBe(409);
    expect(recoveredRca.body.code).toBe("SIMULATION_NOT_ACTIVE");
  });
});
