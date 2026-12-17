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

const TOPOLOGY_TEST_DB = "infralens_topology_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#TopologyPass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run topology tests against SRV/Atlas URI");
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

describe("Infrastructure topology API integration (GET /api/v1/resources/topology)", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: TOPOLOGY_TEST_DB });
  }, 120_000);

  beforeEach(async () => {
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected()) {
      await connectDatabase({ uri: mongoUri, dbName: TOPOLOGY_TEST_DB });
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

  it("rejects unauthenticated requests and returns empty topology for new accounts", async () => {
    expect((await request(app).get("/api/v1/resources/topology")).status).toBe(401);

    const agent = await registerAgent("Topo Empty", "topoempty@example.com");
    const res = await agent.get("/api/v1/resources/topology");

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      nodes: [],
      edges: [],
    });
  });

  it("returns owned nodes (including isolated nodes) and edges without layout coordinates or cross-user leaks", async () => {
    const userA = await registerAgent("Topo User A", "topoa@example.com");
    const userB = await registerAgent("Topo User B", "topob@example.com");

    const createRes = async (
      agent: ReturnType<typeof request.agent>,
      name: string,
      type: string,
    ): Promise<string> => {
      const r = await agent
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          name,
          provider: "AWS",
          type,
          environment: "PRODUCTION",
          region: "us-east-1",
          status: "HEALTHY",
          monthlyCostUsd: "10.00",
        });
      expect(r.status).toBe(201);
      return r.body.data.resource.id as string;
    };

    const gwId = await createRes(userA, "api-gateway", "LOAD_BALANCER");
    const svcId = await createRes(userA, "checkout-service", "API_SERVICE");
    const isolatedId = await createRes(userA, "isolated-bucket", "S3");
    const userBNodeId = await createRes(userB, "user-b-db", "RDS");

    expect(
      (
        await userA
          .post(`/api/v1/resources/${gwId}/dependencies`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ dependencyId: svcId })
      ).status,
    ).toBe(201);

    const topoA = await userA.get("/api/v1/resources/topology");
    expect(topoA.status).toBe(200);
    expect(topoA.body.data.nodes).toHaveLength(3);
    expect(topoA.body.data.edges).toHaveLength(1);

    const nodes = topoA.body.data.nodes as Array<Record<string, unknown>>;
    expect(nodes.map((n) => n["id"])).toEqual([gwId, svcId, isolatedId]);
    expect(nodes.map((n) => n["id"])).not.toContain(userBNodeId);

    for (const node of nodes) {
      expect(Object.keys(node).sort()).toEqual([
        "environment",
        "id",
        "label",
        "provider",
        "region",
        "status",
        "type",
      ]);
      expect("x" in node).toBe(false);
      expect("y" in node).toBe(false);
    }

    expect(topoA.body.data.edges[0]).toMatchObject({
      source: gwId,
      target: svcId,
    });
    expect(typeof topoA.body.data.edges[0].id).toBe("string");

    const topoB = await userB.get("/api/v1/resources/topology");
    expect(topoB.status).toBe(200);
    expect(topoB.body.data.nodes).toHaveLength(1);
    expect(topoB.body.data.nodes[0].id).toBe(userBNodeId);
    expect(topoB.body.data.edges).toEqual([]);
  });
});
