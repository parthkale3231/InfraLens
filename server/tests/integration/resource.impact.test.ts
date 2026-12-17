import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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

const IMPACT_TEST_DB = "infralens_impact_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#ImpactPass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run impact tests against SRV/Atlas URI");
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

describe("Failure impact analysis API integration (GET /api/v1/resources/:id/impact)", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: IMPACT_TEST_DB });
  }, 120_000);

  beforeEach(async () => {
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected()) {
      await connectDatabase({ uri: mongoUri, dbName: IMPACT_TEST_DB });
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
      mongod = null;
    }
  }, 30_000);

  it("computes multi-hop BFS impact without mutating resource statuses and isolates unrelated branches", async () => {
    const userA = await registerAgent("Impact Owner", "impacta@example.com");

    const createNode = async (name: string): Promise<string> => {
      const r = await userA
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name,
          provider: "AWS",
          type: "API_SERVICE",
          environment: "PRODUCTION",
          region: "us-east-1",
          status: "HEALTHY",
          monthlyCostUsd: "20.00",
        });
      expect(r.status).toBe(201);
      return r.body.data.resource.id as string;
    };

    const link = async (sourceId: string, targetId: string): Promise<void> => {
      const r = await userA
        .post(`/api/v1/resources/${sourceId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: targetId });
      expect(r.status).toBe(201);
    };

    const gatewayId = await createNode("API Gateway");
    const checkoutId = await createNode("Checkout Service");
    const catalogId = await createNode("Catalog Service");
    const paymentsId = await createNode("Payment Service");
    const ordersDbId = await createNode("Orders Database");
    const cacheId = await createNode("Catalog Cache");

    await link(gatewayId, checkoutId);
    await link(gatewayId, catalogId);
    await link(checkoutId, paymentsId);
    await link(paymentsId, ordersDbId);
    await link(catalogId, cacheId);

    const impact = await userA.get(
      `/api/v1/resources/${ordersDbId.toUpperCase()}/impact`,
    );

    expect(impact.status).toBe(200);
    expect(impact.body).toMatchObject({
      success: true,
      message: "Failure impact analysis completed",
      data: {
        origin: {
          id: ordersDbId,
          name: "Orders Database",
        },
        summary: {
          totalAffected: 3,
          directlyAffected: 1,
          indirectlyAffected: 2,
          maximumDepth: 3,
        },
        affectedResources: [
          {
            id: paymentsId,
            name: "Payment Service",
            distance: 1,
            impactType: "DIRECT",
          },
          {
            id: checkoutId,
            name: "Checkout Service",
            distance: 2,
            impactType: "INDIRECT",
          },
          {
            id: gatewayId,
            name: "API Gateway",
            distance: 3,
            impactType: "INDIRECT",
          },
        ],
      },
    });

    // Potential impact analysis must not alter persisted resource statuses.
    const unchanged = await ResourceModel.find({
      _id: { $in: [gatewayId, checkoutId, paymentsId, ordersDbId] },
    }).lean();
    for (const doc of unchanged) {
      expect(doc.status).toBe("HEALTHY");
    }
  });

  it("enforces auth, invalid ID, missing resource, and cross-user isolation on impact analysis", async () => {
    expect(
      (await request(app).get("/api/v1/resources/65f1a2b3c4d5e6f7a8b9c0d1/impact"))
        .status,
    ).toBe(401);

    const userA = await registerAgent("Impact A", "impa@example.com");
    const userB = await registerAgent("Impact B", "impb@example.com");

    const createRes = await userA
      .post("/api/v1/resources")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        name: "isolated-db",
        provider: "AWS",
        type: "RDS",
        environment: "PRODUCTION",
        region: "us-east-1",
      });
    const dbId = createRes.body.data.resource.id as string;

    const emptyImpact = await userA.get(`/api/v1/resources/${dbId}/impact`);
    expect(emptyImpact.status).toBe(200);
    expect(emptyImpact.body.data.summary.totalAffected).toBe(0);
    expect(emptyImpact.body.data.affectedResources).toEqual([]);

    const crossImpact = await userB.get(`/api/v1/resources/${dbId}/impact`);
    expect(crossImpact.status).toBe(404);
    expect(crossImpact.body.code).toBe("RESOURCE_NOT_FOUND");

    const badId = await userA.get("/api/v1/resources/bad-id/impact");
    expect(badId.status).toBe(400);
    expect(badId.body.code).toBe("INVALID_ID");
  });
});
