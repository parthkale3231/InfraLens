import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import app from "../../src/app.js";
import {
  connectDatabase,
  disconnectDatabase,
  isDatabaseConnected,
} from "../../src/config/database.js";
import { ResourceModel } from "../../src/models/resource.model.js";
import { UserModel } from "../../src/models/user.model.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";

const STATS_TEST_DB_NAME = "infralens_resource_stats_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#StatsPass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run stats tests against SRV/Atlas URI");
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
    .set("X-Requested-With", "XMLHttpRequest")
    .send({ name, email, password: TEST_PASSWORD });

  expect(res.status).toBe(201);
  return agent;
}

describe("Infrastructure resource analytics integration (GET /api/v1/resources/stats)", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: STATS_TEST_DB_NAME });
  }, 120_000);

  beforeEach(async () => {
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected()) {
      await connectDatabase({ uri: mongoUri, dbName: STATS_TEST_DB_NAME });
    }
    await Promise.all([ResourceModel.deleteMany({}), UserModel.deleteMany({})]);
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (mongod) {
      await mongod.stop();
      mongod = null;
    }
  }, 30_000);

  it("returns zeroed statistics safely for an empty inventory", async () => {
    const userA = await registerAgent("Stats Empty", "empty@example.com");

    const res = await userA.get("/api/v1/resources/stats");

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      message: "Infrastructure statistics retrieved",
      data: {
        totalResources: 0,
        healthyResources: 0,
        warningResources: 0,
        criticalResources: 0,
        unknownResources: 0,
        healthPercentage: 0,
        monthlyCostUsd: "0.00",
        annualCostUsd: "0.00",
        byProvider: {},
        byEnvironment: {},
        byType: {},
      },
    });
  });

  it("computes accurate counts, decimal costs, distributions, and health percentages with strict user isolation", async () => {
    const userA = await registerAgent("Stats Owner A", "statsa@example.com");
    const userB = await registerAgent("Stats Owner B", "statsb@example.com");

    // 2 HEALTHY, 1 WARNING => healthPercentage = 66.67; costs 19.99 + 0.10 + 10.20 = 30.29 / mo (363.48 / yr)
    const userAResources = [
      {
        name: "gateway-node",
        provider: "AWS",
        type: "EC2",
        environment: "PRODUCTION",
        region: "us-east-1",
        status: "HEALTHY",
        monthlyCostUsd: "19.99",
      },
      {
        name: "orders-db",
        provider: "AWS",
        type: "RDS",
        environment: "PRODUCTION",
        region: "us-east-1",
        status: "HEALTHY",
        monthlyCostUsd: "0.10",
      },
      {
        name: "session-cache",
        provider: "GCP",
        type: "REDIS",
        environment: "STAGING",
        region: "us-central1",
        status: "WARNING",
        monthlyCostUsd: "10.20",
      },
    ];

    for (const payload of userAResources) {
      const created = await userA
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send(payload);
      expect(created.status).toBe(201);
    }

    // User B resources must never bleed into User A's aggregation results.
    await userB.post("/api/v1/resources").set("X-Requested-With", "XMLHttpRequest").send({
      name: "user-b-cluster",
      provider: "AZURE",
      type: "KUBERNETES",
      environment: "DEVELOPMENT",
      region: "eastus",
      status: "CRITICAL",
      monthlyCostUsd: "999.99",
    });

    const statsA = await userA.get("/api/v1/resources/stats");
    expect(statsA.status).toBe(200);
    expect(statsA.body.data).toEqual({
      totalResources: 3,
      healthyResources: 2,
      warningResources: 1,
      criticalResources: 0,
      unknownResources: 0,
      healthPercentage: 66.67,
      monthlyCostUsd: "30.29",
      annualCostUsd: "363.48",
      byProvider: {
        AWS: 2,
        GCP: 1,
      },
      byEnvironment: {
        PRODUCTION: 2,
        STAGING: 1,
      },
      byType: {
        EC2: 1,
        RDS: 1,
        REDIS: 1,
      },
    });

    const statsB = await userB.get("/api/v1/resources/stats");
    expect(statsB.status).toBe(200);
    expect(statsB.body.data).toEqual({
      totalResources: 1,
      healthyResources: 0,
      warningResources: 0,
      criticalResources: 1,
      unknownResources: 0,
      healthPercentage: 0,
      monthlyCostUsd: "999.99",
      annualCostUsd: "11999.88",
      byProvider: { AZURE: 1 },
      byEnvironment: { DEVELOPMENT: 1 },
      byType: { KUBERNETES: 1 },
    });
  });
});
