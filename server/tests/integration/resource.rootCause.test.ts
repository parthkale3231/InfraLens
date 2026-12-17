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
import { DependencyModel } from "../../src/models/dependency.model.js";
import { ResourceModel } from "../../src/models/resource.model.js";
import { UserModel } from "../../src/models/user.model.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";

const RCA_RES_TEST_DB = "infralens_resource_rca_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#RcaResPass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run resource RCA tests against SRV/Atlas URI");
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
    type: "EC2" | "RDS" | "DATABASE" | "REDIS" | "LOAD_BALANCER" | "API_SERVICE";
    status: "HEALTHY" | "WARNING" | "CRITICAL" | "UNKNOWN";
    environment: "DEVELOPMENT" | "TESTING" | "STAGING" | "PRODUCTION";
  }> = {},
): Promise<string> {
  const res = await agent
    .post("/api/v1/resources")
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({
      name: overrides.name ?? "api-service",
      provider: "AWS",
      type: overrides.type ?? "API_SERVICE",
      environment: overrides.environment ?? "PRODUCTION",
      region: "us-east-1",
      status: overrides.status ?? "HEALTHY",
      monthlyCostUsd: "40.00",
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

describe("Resource root cause analysis API integration (GET /api/v1/resources/:id/root-cause)", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: RCA_RES_TEST_DB });
  }, 120_000);

  beforeEach(async () => {
    vi.restoreAllMocks();
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected() && mongoUri) {
      await connectDatabase({ uri: mongoUri, dbName: RCA_RES_TEST_DB });
    }

    await Promise.all([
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

  it("enforces authentication, ID validation, and ownership isolation", async () => {
    const validMissingId = new mongoose.Types.ObjectId().toString();

    const unauth = await request(app).get(
      `/api/v1/resources/${validMissingId}/root-cause`,
    );
    expect(unauth.status).toBe(401);
    expect(unauth.body.code).toBe("UNAUTHORIZED");

    const userA = await registerAgent("Owner A", "rca-res-a@example.com");
    const userB = await registerAgent("Owner B", "rca-res-b@example.com");
    const resB = await createResource(userB, { name: "tenant-b-db" });

    const malformed = await userA.get("/api/v1/resources/invalid-object-id/root-cause");
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe("INVALID_ID");

    const notFound = await userA.get(`/api/v1/resources/${validMissingId}/root-cause`);
    expect(notFound.status).toBe(404);
    expect(notFound.body.code).toBe("RESOURCE_NOT_FOUND");

    const foreign = await userA.get(`/api/v1/resources/${resB}/root-cause`);
    expect(foreign.status).toBe(404);
    expect(foreign.body.code).toBe("RESOURCE_NOT_FOUND");
  });

  it("handles empty graphs, multiple ranked candidates, UNKNOWN evidence gaps, uppercase IDs, and remains strictly read-only", async () => {
    const userA = await registerAgent("SRE Owner", "sre-rca@example.com");
    const userB = await registerAgent("Other Owner", "other-rca@example.com");

    // Empty dependency graph check.
    const isolatedId = await createResource(userA, {
      name: "Isolated Edge",
      status: "HEALTHY",
    });
    const isolatedRes = await userA.get(
      `/api/v1/resources/${isolatedId.toUpperCase()}/root-cause`,
    );
    expect(isolatedRes.status).toBe(200);
    expect(isolatedRes.body.data).toMatchObject({
      analysisMethod: "RULE_BASED_DEPENDENCY_ANALYSIS",
      analysisStatus: "NO_DEPENDENCIES",
      evidenceSource: "CURRENT_RECORDED_RESOURCE_STATE",
      primaryCandidate: null,
      candidates: [],
      originRecommendations: [],
    });

    // Multi-tier topology with CRITICAL, WARNING, HEALTHY, and UNKNOWN dependencies.
    const gatewayId = await createResource(userA, {
      name: "API Gateway",
      type: "LOAD_BALANCER",
      status: "WARNING",
    });
    const checkoutId = await createResource(userA, {
      name: "Checkout Service",
      type: "API_SERVICE",
      status: "WARNING",
    });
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
    const telemetryId = await createResource(userA, {
      name: "Telemetry Broker",
      type: "REDIS",
      status: "UNKNOWN",
    });
    const healthyCacheId = await createResource(userA, {
      name: "Session Cache",
      type: "REDIS",
      status: "HEALTHY",
    });
    // Foreign tenant resource to confirm zero cross-owner graph leakage.
    await createResource(userB, {
      name: "Foreign Critical DB",
      type: "DATABASE",
      status: "CRITICAL",
    });

    await linkDependency(userA, gatewayId, checkoutId);
    await linkDependency(userA, checkoutId, paymentsId);
    await linkDependency(userA, checkoutId, healthyCacheId);
    await linkDependency(userA, paymentsId, ordersDbId);
    await linkDependency(userA, paymentsId, telemetryId);

    const rca1 = await userA.get(
      `/api/v1/resources/${gatewayId.toUpperCase()}/root-cause`,
    );
    const rca2 = await userA.get(`/api/v1/resources/${gatewayId}/root-cause`);

    expect(rca1.status).toBe(200);
    expect(rca2.status).toBe(200);

    const payload = rca1.body.data;
    expect(payload).toMatchObject({
      analysisMethod: "RULE_BASED_DEPENDENCY_ANALYSIS",
      analysisStatus: "CANDIDATES_FOUND",
      evidenceSource: "CURRENT_RECORDED_RESOURCE_STATE",
      origin: {
        id: gatewayId,
        name: "API Gateway",
        status: "WARNING",
      },
      summary: {
        reachableDependencies: 5,
        criticalDependencies: 2,
        warningDependencies: 1,
        healthyDependencies: 1,
        unknownDependencies: 1,
        totalCandidates: 3,
      },
    });

    expect(payload.candidates.map((c: { resourceId: string }) => c.resourceId)).toEqual([
      paymentsId,
      ordersDbId,
      checkoutId,
    ]);

    // Deterministic output across consecutive runs aside from analyzedAt.
    expect({ ...payload, analyzedAt: "fixed" }).toEqual({
      ...rca2.body.data,
      analyzedAt: "fixed",
    });
    expect(payload.evidenceLimitations.join(" ")).toContain("UNKNOWN");

    // Analysis must be read-only: statuses and edges remain untouched.
    const checkGateway = await ResourceModel.findById(gatewayId).lean();
    const checkPayments = await ResourceModel.findById(paymentsId).lean();
    expect(checkGateway?.status).toBe("WARNING");
    expect(checkPayments?.status).toBe("CRITICAL");
    expect(await DependencyModel.countDocuments({})).toBe(5);
  });

  it("handles database errors safely without leaking URIs or credentials", async () => {
    const userA = await registerAgent("DB Fail Owner", "db-fail-rca@example.com");
    const resId = await createResource(userA, { name: "protected-api" });

    vi.spyOn(ResourceModel, "find").mockImplementationOnce((() => ({
      select: () => ({
        lean: () => Promise.reject(new Error("mongodb+srv://user:secret@cluster/fail")),
      }),
    })) as unknown as typeof ResourceModel.find);

    const res = await userA.get(`/api/v1/resources/${resId}/root-cause`);
    expect(res.status).toBe(500);
    expect(res.body.code).toBe("INTERNAL_SERVER_ERROR");
    expect(JSON.stringify(res.body)).not.toContain("mongodb+srv");
  });
});
