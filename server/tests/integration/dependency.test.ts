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
import { logger } from "../../src/config/logger.js";
import { DependencyModel } from "../../src/models/dependency.model.js";
import { ResourceModel } from "../../src/models/resource.model.js";
import { UserModel } from "../../src/models/user.model.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";
import { hasCycleThroughNode, type GraphEdge } from "../../src/utils/dependencyGraph.js";

const DEPENDENCY_TEST_DB = "infralens_dependency_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#DependencyPass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run dependency tests against SRV/Atlas URI");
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
  }> = {},
): Promise<string> {
  const res = await agent
    .post("/api/v1/resources")
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({
      name: overrides.name ?? "service-a",
      provider: "AWS",
      type: overrides.type ?? "API_SERVICE",
      environment: overrides.environment ?? "PRODUCTION",
      region: "us-east-1",
      status: "HEALTHY",
      monthlyCostUsd: "25.00",
    });

  expect(res.status).toBe(201);
  return res.body.data.resource.id as string;
}

async function loadOwnerGraphEdges(ownerId: string): Promise<GraphEdge[]> {
  const docs = await DependencyModel.find({ ownerId }).lean();
  return docs.map((doc) => ({
    id: doc._id.toString(),
    sourceId: doc.sourceResourceId.toString(),
    targetId: doc.targetResourceId.toString(),
  }));
}

describe("Infrastructure dependencies API integration", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: DEPENDENCY_TEST_DB });
  }, 120_000);

  beforeEach(async () => {
    vi.restoreAllMocks();
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected()) {
      await connectDatabase({ uri: mongoUri, dbName: DEPENDENCY_TEST_DB });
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

  describe("CRUD and lifecycle consistency guards", () => {
    it("creates, retrieves, and removes directed dependencies without deleting resources", async () => {
      const userA = await registerAgent("Dep Owner", "depa@example.com");

      const apiId = await createResource(userA, { name: "api-service" });
      const dbId = await createResource(userA, { name: "orders-db", type: "RDS" });

      const created = await userA
        .post(`/api/v1/resources/${apiId}/dependencies`)
        .set("Origin", env.CLIENT_URL)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: dbId });

      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        success: true,
        message: "Dependency created successfully",
        data: {
          dependency: {
            sourceResourceId: apiId,
            targetResourceId: dbId,
          },
        },
      });

      const apiDeps = await userA.get(`/api/v1/resources/${apiId}/dependencies`);
      expect(apiDeps.status).toBe(200);
      expect(apiDeps.body.data).toMatchObject({
        resource: { id: apiId, name: "api-service" },
        dependencyCount: 1,
        dependentCount: 0,
        dependents: [],
      });
      expect(apiDeps.body.data.dependencies[0].id).toBe(dbId);

      const dbDeps = await userA.get(`/api/v1/resources/${dbId}/dependencies`);
      expect(dbDeps.status).toBe(200);
      expect(dbDeps.body.data).toMatchObject({
        resource: { id: dbId, name: "orders-db" },
        dependencyCount: 0,
        dependentCount: 1,
        dependencies: [],
      });
      expect(dbDeps.body.data.dependents[0].id).toBe(apiId);

      const removed = await userA
        .delete(`/api/v1/resources/${apiId}/dependencies/${dbId}`)
        .set("X-Requested-With", "XMLHttpRequest");
      expect(removed.status).toBe(200);

      const repeatRemove = await userA
        .delete(`/api/v1/resources/${apiId}/dependencies/${dbId}`)
        .set("X-Requested-With", "XMLHttpRequest");
      expect(repeatRemove.status).toBe(404);
      expect(repeatRemove.body.code).toBe("DEPENDENCY_NOT_FOUND");

      expect((await userA.get(`/api/v1/resources/${apiId}`)).status).toBe(200);
      expect((await userA.get(`/api/v1/resources/${dbId}`)).status).toBe(200);
    });

    it("blocks resource deletion and environment changes while dependencies exist and allows them once removed", async () => {
      const userA = await registerAgent("Guard Owner", "guard@example.com");

      const apiId = await createResource(userA, { name: "api-service" });
      const dbId = await createResource(userA, { name: "orders-db", type: "RDS" });

      expect(
        (
          await userA
            .post(`/api/v1/resources/${apiId}/dependencies`)
            .set("X-Requested-With", "XMLHttpRequest")
            .send({ dependencyId: dbId })
        ).status,
      ).toBe(201);

      const deleteApiBlocked = await userA
        .delete(`/api/v1/resources/${apiId}`)
        .set("X-Requested-With", "XMLHttpRequest");
      expect(deleteApiBlocked.status).toBe(409);
      expect(deleteApiBlocked.body.code).toBe("RESOURCE_HAS_DEPENDENCIES");

      const deleteDbBlocked = await userA
        .delete(`/api/v1/resources/${dbId}`)
        .set("X-Requested-With", "XMLHttpRequest");
      expect(deleteDbBlocked.status).toBe(409);
      expect(deleteDbBlocked.body.code).toBe("RESOURCE_HAS_DEPENDENCIES");

      const envBlocked = await userA
        .patch(`/api/v1/resources/${apiId}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ environment: "STAGING" });
      expect(envBlocked.status).toBe(409);
      expect(envBlocked.body.code).toBe("RESOURCE_HAS_DEPENDENCIES");

      // Non-environment updates remain permitted.
      const statusAllowed = await userA
        .patch(`/api/v1/resources/${apiId}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ status: "WARNING" });
      expect(statusAllowed.status).toBe(200);

      // Remove edge, then delete both resources cleanly.
      expect(
        (
          await userA
            .delete(`/api/v1/resources/${apiId}/dependencies/${dbId}`)
            .set("X-Requested-With", "XMLHttpRequest")
        ).status,
      ).toBe(200);

      expect(
        (
          await userA
            .delete(`/api/v1/resources/${apiId}`)
            .set("X-Requested-With", "XMLHttpRequest")
        ).status,
      ).toBe(200);
      expect(
        (
          await userA
            .delete(`/api/v1/resources/${dbId}`)
            .set("X-Requested-With", "XMLHttpRequest")
        ).status,
      ).toBe(200);
    });
  });

  describe("Validation, business rules, and cycle prevention", () => {
    it("rejects self, cross-environment, malformed ObjectId, extra fields, and nonexistent resources", async () => {
      const userA = await registerAgent("Rules Owner", "rules@example.com");

      const aId = await createResource(userA, { name: "node-a" });
      const bId = await createResource(userA, { name: "node-b" });
      const stagingId = await createResource(userA, {
        name: "staging-node",
        environment: "STAGING",
      });

      const selfRes = await userA
        .post(`/api/v1/resources/${aId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: aId });
      expect(selfRes.status).toBe(400);
      expect(selfRes.body.code).toBe("SELF_DEPENDENCY");

      const crossEnvRes = await userA
        .post(`/api/v1/resources/${aId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: stagingId });
      expect(crossEnvRes.status).toBe(400);
      expect(crossEnvRes.body.code).toBe("CROSS_ENVIRONMENT_DEPENDENCY");

      const badParam = await userA
        .post("/api/v1/resources/not-an-id/dependencies")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: bId });
      expect(badParam.status).toBe(400);
      expect(badParam.body.code).toBe("INVALID_ID");

      const badBody = await userA
        .post(`/api/v1/resources/${aId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: "bad-id" });
      expect(badBody.status).toBe(400);
      expect(badBody.body.code).toBe("VALIDATION_ERROR");

      const forgedOwner = await userA
        .post(`/api/v1/resources/${aId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: bId, ownerId: "65f1a2b3c4d5e6f7a8b9c0d1" });
      expect(forgedOwner.status).toBe(400);
      expect(forgedOwner.body.code).toBe("VALIDATION_ERROR");

      const missingTarget = await userA
        .post(`/api/v1/resources/${aId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: "65f1a2b3c4d5e6f7a8b9c0d1" });
      expect(missingTarget.status).toBe(404);
      expect(missingTarget.body.code).toBe("RESOURCE_NOT_FOUND");
    });

    it("normalizes uppercase and mixed-case ObjectIds across dependency endpoints and self-dependency checks", async () => {
      const userA = await registerAgent("Case Owner", "caseid@example.com");

      const aId = await createResource(userA, { name: "case-a" });
      const bId = await createResource(userA, { name: "case-b" });

      // Differently cased versions of the same ObjectId must still trigger SELF_DEPENDENCY.
      const mixedSelf = await userA
        .post(`/api/v1/resources/${aId.toUpperCase()}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: aId.toLowerCase() });
      expect(mixedSelf.status).toBe(400);
      expect(mixedSelf.body.code).toBe("SELF_DEPENDENCY");

      // Uppercase source and target IDs succeed and normalize to canonical lowercase.
      const upperCreate = await userA
        .post(`/api/v1/resources/${aId.toUpperCase()}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: bId.toUpperCase() });
      expect(upperCreate.status).toBe(201);
      expect(upperCreate.body.data.dependency).toMatchObject({
        sourceResourceId: aId.toLowerCase(),
        targetResourceId: bId.toLowerCase(),
      });

      const mixedGet = await userA.get(
        `/api/v1/resources/${aId.toUpperCase()}/dependencies`,
      );
      expect(mixedGet.status).toBe(200);
      expect(mixedGet.body.data.dependencyCount).toBe(1);

      const upperDelete = await userA
        .delete(
          `/api/v1/resources/${aId.toUpperCase()}/dependencies/${bId.toUpperCase()}`,
        )
        .set("X-Requested-With", "XMLHttpRequest");
      expect(upperDelete.status).toBe(200);
    });

    it("rejects duplicate and circular dependencies", async () => {
      const userA = await registerAgent("Cycle Owner", "cycle@example.com");

      const aId = await createResource(userA, { name: "node-a" });
      const bId = await createResource(userA, { name: "node-b" });
      const cId = await createResource(userA, { name: "node-c" });

      expect(
        (
          await userA
            .post(`/api/v1/resources/${aId}/dependencies`)
            .set("X-Requested-With", "XMLHttpRequest")
            .send({ dependencyId: bId })
        ).status,
      ).toBe(201);

      expect(
        (
          await userA
            .post(`/api/v1/resources/${bId}/dependencies`)
            .set("X-Requested-With", "XMLHttpRequest")
            .send({ dependencyId: cId })
        ).status,
      ).toBe(201);

      const dupRes = await userA
        .post(`/api/v1/resources/${aId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: bId });
      expect(dupRes.status).toBe(409);
      expect(dupRes.body.code).toBe("DUPLICATE_DEPENDENCY");

      const cycleRes = await userA
        .post(`/api/v1/resources/${cId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: aId });
      expect(cycleRes.status).toBe(409);
      expect(cycleRes.body.code).toBe("CIRCULAR_DEPENDENCY");
    });
  });

  describe("Authentication, CSRF, and cross-user isolation", () => {
    it("enforces authentication, CSRF protection, and strict cross-user ownership isolation", async () => {
      const fakeId = "65f1a2b3c4d5e6f7a8b9c0d1";
      expect(
        (
          await request(app)
            .post(`/api/v1/resources/${fakeId}/dependencies`)
            .set("X-Requested-With", "XMLHttpRequest")
            .send({ dependencyId: "65f1a2b3c4d5e6f7a8b9c0d2" })
        ).status,
      ).toBe(401);

      const userA = await registerAgent("User A", "crossa@example.com");
      const userB = await registerAgent("User B", "crossb@example.com");

      const a1 = await createResource(userA, { name: "a-one" });
      const a2 = await createResource(userA, { name: "a-two" });
      const b1 = await createResource(userB, { name: "b-one" });

      const noHeader = await userA
        .post(`/api/v1/resources/${a1}/dependencies`)
        .send({ dependencyId: a2 });
      expect(noHeader.status).toBe(403);
      expect(noHeader.body.code).toBe("CSRF_HEADER_MISSING");

      expect(
        (
          await userA
            .post(`/api/v1/resources/${a1}/dependencies`)
            .set("X-Requested-With", "XMLHttpRequest")
            .send({ dependencyId: a2 })
        ).status,
      ).toBe(201);

      const crossCreateTarget = await userB
        .post(`/api/v1/resources/${b1}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: a1 });
      expect(crossCreateTarget.status).toBe(404);

      const crossCreateSource = await userB
        .post(`/api/v1/resources/${a1}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: b1 });
      expect(crossCreateSource.status).toBe(404);

      expect((await userB.get(`/api/v1/resources/${a1}/dependencies`)).status).toBe(404);

      const crossDelete = await userB
        .delete(`/api/v1/resources/${a1}/dependencies/${a2}`)
        .set("X-Requested-With", "XMLHttpRequest");
      expect(crossDelete.status).toBe(404);
    });
  });

  describe("Concurrency and race-condition safeguards", () => {
    it("serializes duplicate, opposing-edge, and three-node cycle races leaving consistent DB state", async () => {
      const userA = await registerAgent("Race Owner", "deprace@example.com");
      const ownerDoc = await UserModel.findOne({ email: "deprace@example.com" }).lean();
      const ownerId = ownerDoc!._id.toString();

      // A. Duplicate X -> Y
      const xId = await createResource(userA, { name: "race-x" });
      const yId = await createResource(userA, { name: "race-y" });
      const [dup1, dup2] = await Promise.all([
        userA
          .post(`/api/v1/resources/${xId}/dependencies`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ dependencyId: yId }),
        userA
          .post(`/api/v1/resources/${xId}/dependencies`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ dependencyId: yId }),
      ]);
      expect([dup1.status, dup2.status].sort((a, b) => a - b)).toEqual([201, 409]);
      expect(
        await DependencyModel.countDocuments({
          sourceResourceId: xId,
          targetResourceId: yId,
        }),
      ).toBe(1);

      // B. Simultaneous opposing edges P -> Q and Q -> P: exactly 1 survives, 0 cycles.
      const pId = await createResource(userA, { name: "race-p" });
      const qId = await createResource(userA, { name: "race-q" });
      const [opp1, opp2] = await Promise.all([
        userA
          .post(`/api/v1/resources/${pId}/dependencies`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ dependencyId: qId }),
        userA
          .post(`/api/v1/resources/${qId}/dependencies`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ dependencyId: pId }),
      ]);
      expect([opp1.status, opp2.status].sort((a, b) => a - b)).toEqual([201, 409]);
      expect(
        await DependencyModel.countDocuments({
          $or: [
            { sourceResourceId: pId, targetResourceId: qId },
            { sourceResourceId: qId, targetResourceId: pId },
          ],
        }),
      ).toBe(1);

      // C. Simultaneous 3-node cycle A -> B, B -> C, C -> A: 2 succeed, 1 rejected with 409.
      const aId = await createResource(userA, { name: "tri-a" });
      const bId = await createResource(userA, { name: "tri-b" });
      const cId = await createResource(userA, { name: "tri-c" });
      const [t1, t2, t3] = await Promise.all([
        userA
          .post(`/api/v1/resources/${aId}/dependencies`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ dependencyId: bId }),
        userA
          .post(`/api/v1/resources/${bId}/dependencies`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ dependencyId: cId }),
        userA
          .post(`/api/v1/resources/${cId}/dependencies`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ dependencyId: aId }),
      ]);
      expect([t1.status, t2.status, t3.status].sort((a, b) => a - b)).toEqual([
        201, 201, 409,
      ]);

      const edges = await loadOwnerGraphEdges(ownerId);
      expect(hasCycleThroughNode(edges, aId)).toBe(false);
      expect(hasCycleThroughNode(edges, bId)).toBe(false);
      expect(hasCycleThroughNode(edges, cId)).toBe(false);
    });

    it("prevents orphaned edges under synchronized resource deletion and environment update races", async () => {
      const userA = await registerAgent("Barrier Owner", "barrier@example.com");
      const aId = await createResource(userA, { name: "barrier-a" });
      const bId = await createResource(userA, { name: "barrier-b" });

      // Synchronize inside DependencyModel.create while DELETE A and PATCH A(STAGING) arrive.
      let enteredCreateResolve: (() => void) | undefined;
      const enteredCreate = new Promise<void>((resolve) => {
        enteredCreateResolve = resolve;
      });
      let releaseCreateResolve: (() => void) | undefined;
      const releaseCreate = new Promise<void>((resolve) => {
        releaseCreateResolve = resolve;
      });

      const originalCreate = DependencyModel.create.bind(DependencyModel);
      const createSpy = vi
        .spyOn(DependencyModel, "create")
        .mockImplementationOnce((async (...args: Parameters<typeof originalCreate>) => {
          enteredCreateResolve?.();
          await releaseCreate;
          return originalCreate(...args);
        }) as unknown as typeof DependencyModel.create);

      const createReq = userA
        .post(`/api/v1/resources/${aId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: bId })
        .then((res) => res);

      await enteredCreate;

      const deleteReq = userA
        .delete(`/api/v1/resources/${aId}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .then((res) => res);

      const patchEnvReq = userA
        .patch(`/api/v1/resources/${aId}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ environment: "STAGING" })
        .then((res) => res);

      releaseCreateResolve?.();
      const [createRes, deleteRes, patchRes] = await Promise.all([
        createReq,
        deleteReq,
        patchEnvReq,
      ]);

      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(createRes.status).toBe(201);
      expect(deleteRes.status).toBe(409);
      expect(deleteRes.body.code).toBe("RESOURCE_HAS_DEPENDENCIES");
      expect(patchRes.status).toBe(409);
      expect(patchRes.body.code).toBe("RESOURCE_HAS_DEPENDENCIES");

      const persistedResource = await ResourceModel.findById(aId).lean();
      expect(persistedResource?.environment).toBe("PRODUCTION");
      expect(
        await DependencyModel.countDocuments({
          sourceResourceId: aId,
          targetResourceId: bId,
        }),
      ).toBe(1);
    });

    it("handles concurrent deletion of the same dependency cleanly", async () => {
      const userA = await registerAgent("Del Race", "delrace@example.com");
      const aId = await createResource(userA, { name: "del-a" });
      const bId = await createResource(userA, { name: "del-b" });

      expect(
        (
          await userA
            .post(`/api/v1/resources/${aId}/dependencies`)
            .set("X-Requested-With", "XMLHttpRequest")
            .send({ dependencyId: bId })
        ).status,
      ).toBe(201);

      const [d1, d2] = await Promise.all([
        userA
          .delete(`/api/v1/resources/${aId}/dependencies/${bId}`)
          .set("X-Requested-With", "XMLHttpRequest"),
        userA
          .delete(`/api/v1/resources/${aId}/dependencies/${bId}`)
          .set("X-Requested-With", "XMLHttpRequest"),
      ]);

      expect([d1.status, d2.status].sort((a, b) => a - b)).toEqual([200, 404]);
      expect(
        await DependencyModel.countDocuments({
          sourceResourceId: aId,
          targetResourceId: bId,
        }),
      ).toBe(0);
    });

    it("rolls back only the newly created edge if post-insert validation detects an external cycle", async () => {
      const userA = await registerAgent("Rollback Owner", "rollback@example.com");
      const aId = await createResource(userA, { name: "rb-a" });
      const bId = await createResource(userA, { name: "rb-b" });
      const cId = await createResource(userA, { name: "rb-c" });

      // Pre-existing valid edge A -> B
      expect(
        (
          await userA
            .post(`/api/v1/resources/${aId}/dependencies`)
            .set("X-Requested-With", "XMLHttpRequest")
            .send({ dependencyId: bId })
        ).status,
      ).toBe(201);

      // Simulate an external writer inserting C -> A between pre-check and post-check when creating B -> C.
      const originalFind = DependencyModel.find.bind(DependencyModel);
      let findCallCount = 0;
      vi.spyOn(DependencyModel, "find").mockImplementation(((
        ...args: Parameters<typeof originalFind>
      ) => {
        findCallCount += 1;
        if (findCallCount === 2) {
          return {
            select: () => ({
              lean: async () => {
                const realEdges = await originalFind(...args)
                  .select("_id sourceResourceId targetResourceId")
                  .lean();
                return [
                  ...realEdges,
                  {
                    _id: new mongoose.Types.ObjectId(),
                    sourceResourceId: cId,
                    targetResourceId: aId,
                  },
                ];
              },
            }),
          };
        }
        return originalFind(...args);
      }) as unknown as typeof DependencyModel.find);

      const failedRes = await userA
        .post(`/api/v1/resources/${bId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: cId });

      expect(failedRes.status).toBe(409);
      expect(failedRes.body.code).toBe("CIRCULAR_DEPENDENCY");

      // Only B -> C was rolled back; pre-existing A -> B remains intact.
      expect(
        await DependencyModel.countDocuments({
          sourceResourceId: aId,
          targetResourceId: bId,
        }),
      ).toBe(1);
      expect(
        await DependencyModel.countDocuments({
          sourceResourceId: bId,
          targetResourceId: cId,
        }),
      ).toBe(0);
    });

    it("rolls back newly inserted edge on post-insert resource or dependency query failure without harming existing edges or lock release", async () => {
      const userA = await registerAgent("Query Fail", "qfail@example.com");
      const aId = await createResource(userA, { name: "qf-a" });
      const bId = await createResource(userA, { name: "qf-b" });
      const cId = await createResource(userA, { name: "qf-c" });
      const dId = await createResource(userA, { name: "qf-d" });

      // Pre-existing valid edge A -> B must remain untouched across failures.
      expect(
        (
          await userA
            .post(`/api/v1/resources/${aId}/dependencies`)
            .set("X-Requested-With", "XMLHttpRequest")
            .send({ dependencyId: bId })
        ).status,
      ).toBe(201);

      // 1. Post-insert ResourceModel.find failure rolls back B -> C.
      const originalResourceFind = ResourceModel.find.bind(ResourceModel);
      let resFindCalls = 0;
      const resFindSpy = vi.spyOn(ResourceModel, "find").mockImplementation(((
        ...args: Parameters<typeof originalResourceFind>
      ) => {
        resFindCalls += 1;
        if (resFindCalls === 2) {
          return {
            select: () => ({
              lean: () =>
                Promise.reject(new Error("Simulated post-insert resource fail")),
            }),
          };
        }
        return originalResourceFind(...args);
      }) as unknown as typeof ResourceModel.find);

      const resFailResp = await userA
        .post(`/api/v1/resources/${bId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: cId });
      resFindSpy.mockRestore();

      expect(resFailResp.status).toBe(500);
      expect(resFailResp.body.code).toBe("INTERNAL_SERVER_ERROR");
      expect(
        await DependencyModel.countDocuments({
          sourceResourceId: aId,
          targetResourceId: bId,
        }),
      ).toBe(1);
      expect(
        await DependencyModel.countDocuments({
          sourceResourceId: bId,
          targetResourceId: cId,
        }),
      ).toBe(0);

      // 2. Post-insert DependencyModel.find failure rolls back B -> C.
      const originalDepFind = DependencyModel.find.bind(DependencyModel);
      let depFindCalls = 0;
      const depFindSpy = vi.spyOn(DependencyModel, "find").mockImplementation(((
        ...args: Parameters<typeof originalDepFind>
      ) => {
        depFindCalls += 1;
        if (depFindCalls === 2) {
          return {
            select: () => ({
              lean: () =>
                Promise.reject(new Error("Simulated post-insert dependency fail")),
            }),
          };
        }
        return originalDepFind(...args);
      }) as unknown as typeof DependencyModel.find);

      const depFailResp = await userA
        .post(`/api/v1/resources/${bId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: cId });
      depFindSpy.mockRestore();

      expect(depFailResp.status).toBe(500);
      expect(depFailResp.body.code).toBe("INTERNAL_SERVER_ERROR");
      expect(
        await DependencyModel.countDocuments({
          sourceResourceId: bId,
          targetResourceId: cId,
        }),
      ).toBe(0);

      // 3. Subsequent operation for the same owner succeeds (proves owner lock was released).
      const followUp = await userA
        .post(`/api/v1/resources/${cId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: dId });
      expect(followUp.status).toBe(201);
    });

    it("preserves original error and releases owner lock when compensating rollback deleteOne fails", async () => {
      const userA = await registerAgent("Rollback Fail", "rbfail@example.com");
      const aId = await createResource(userA, { name: "rbf-a" });
      const bId = await createResource(userA, { name: "rbf-b" });
      const cId = await createResource(userA, { name: "rbf-c" });

      const originalResourceFind = ResourceModel.find.bind(ResourceModel);
      let resFindCalls = 0;
      vi.spyOn(ResourceModel, "find").mockImplementation(((
        ...args: Parameters<typeof originalResourceFind>
      ) => {
        resFindCalls += 1;
        if (resFindCalls === 2) {
          return {
            select: () => ({
              lean: () =>
                Promise.reject(new Error("mongodb+srv://user:secret@cluster/fail")),
            }),
          };
        }
        return originalResourceFind(...args);
      }) as unknown as typeof ResourceModel.find);

      const deleteSpy = vi
        .spyOn(DependencyModel, "deleteOne")
        .mockRejectedValueOnce(new Error("Simulated rollback delete failure"));
      const loggerErrorSpy = vi.spyOn(logger, "error");

      const resp = await userA
        .post(`/api/v1/resources/${aId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: bId });

      // Original verification error (500) is preserved, rollback ran once, and lock released.
      expect(resp.status).toBe(500);
      expect(resp.body.code).toBe("INTERNAL_SERVER_ERROR");
      expect(deleteSpy).toHaveBeenCalledTimes(1);
      expect(loggerErrorSpy).toHaveBeenCalled();

      vi.restoreAllMocks();

      // Confirm owner lock was released and subsequent mutations succeed.
      const nextResp = await userA
        .post(`/api/v1/resources/${bId}/dependencies`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ dependencyId: cId });
      expect(nextResp.status).toBe(201);
    });
  });
});
