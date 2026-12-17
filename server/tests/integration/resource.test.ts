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
import { ResourceModel } from "../../src/models/resource.model.js";
import { UserModel } from "../../src/models/user.model.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";

const RESOURCE_TEST_DB_NAME = "infralens_resource_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#ResourcePass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run resource tests against SRV/Atlas URI");
  }

  const parsed = new URL(uri);
  if (parsed.protocol !== "mongodb:" || !LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(`Refusing non-local MongoDB host: ${parsed.hostname}`);
  }
}

async function registerAuthenticatedAgent(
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

const BASE_RESOURCE = {
  name: "payment-api",
  provider: "AWS",
  type: "EC2",
  environment: "PRODUCTION",
  region: "ap-south-1",
  status: "HEALTHY",
  monthlyCostUsd: "45.00",
  description: "Payment processing backend",
  tags: ["payment", "backend"],
  metadata: {
    instanceType: "t3.medium",
    operatingSystem: "Ubuntu",
  },
};

describe("Infrastructure resource API integration", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: RESOURCE_TEST_DB_NAME });
  }, 120_000);

  beforeEach(async () => {
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected()) {
      await connectDatabase({ uri: mongoUri, dbName: RESOURCE_TEST_DB_NAME });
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

  describe("Authentication and CSRF enforcement", () => {
    it("rejects unauthenticated requests with 401 and invalid CSRF headers with 403", async () => {
      expect((await request(app).get("/api/v1/resources")).status).toBe(401);
      expect((await request(app).get("/api/v1/resources/stats")).status).toBe(401);

      const unauthPost = await request(app)
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send(BASE_RESOURCE);
      expect(unauthPost.status).toBe(401);

      const agent = await registerAuthenticatedAgent("Owner One", "owner1@example.com");

      const missingHeader = await agent
        .post("/api/v1/resources")
        .set("Origin", env.CLIENT_URL)
        .send(BASE_RESOURCE);
      expect(missingHeader.status).toBe(403);
      expect(missingHeader.body.code).toBe("CSRF_HEADER_MISSING");

      const badOrigin = await agent
        .post("/api/v1/resources")
        .set("Origin", "https://evil.example.com")
        .set("X-Requested-With", "XMLHttpRequest")
        .send(BASE_RESOURCE);
      expect(badOrigin.status).toBe(403);
      expect(badOrigin.body.code).toBe("CSRF_ORIGIN_FORBIDDEN");
    });
  });

  describe("Resource creation (POST /api/v1/resources)", () => {
    it("creates a resource, sanitizes DTO, and enforces per-owner environment uniqueness", async () => {
      const userA = await registerAuthenticatedAgent("User A", "usera@example.com");
      const userB = await registerAuthenticatedAgent("User B", "userb@example.com");

      const created = await userA
        .post("/api/v1/resources")
        .set("Origin", env.CLIENT_URL)
        .set("X-Requested-With", "XMLHttpRequest")
        .send(BASE_RESOURCE);

      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        success: true,
        message: "Resource created successfully",
        data: {
          resource: {
            name: "payment-api",
            provider: "AWS",
            type: "EC2",
            environment: "PRODUCTION",
            region: "ap-south-1",
            status: "HEALTHY",
            monthlyCostUsd: "45.00",
            description: "Payment processing backend",
            tags: ["payment", "backend"],
            metadata: {
              instanceType: "t3.medium",
              operatingSystem: "Ubuntu",
            },
          },
        },
      });

      const dto = created.body.data.resource as Record<string, unknown>;
      expect(typeof dto["id"]).toBe("string");
      expect("ownerId" in dto).toBe(false);
      expect("normalizedName" in dto).toBe(false);
      expect("monthlyCostCents" in dto).toBe(false);
      expect("__v" in dto).toBe(false);

      // Exact & case-insensitive duplicate in same owner + environment rejected with 409.
      const dupExact = await userA
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send(BASE_RESOURCE);
      expect(dupExact.status).toBe(409);
      expect(dupExact.body.code).toBe("DUPLICATE_RESOURCE");

      const dupCase = await userA
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ ...BASE_RESOURCE, name: "PAYMENT-API" });
      expect(dupCase.status).toBe(409);
      expect(dupCase.body.code).toBe("DUPLICATE_RESOURCE");

      // Same name in different environment for same user succeeds.
      const stagingRes = await userA
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ ...BASE_RESOURCE, environment: "STAGING" });
      expect(stagingRes.status).toBe(201);

      // Same name & environment for different owner succeeds.
      const userBRes = await userB
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send(BASE_RESOURCE);
      expect(userBRes.status).toBe(201);
    });

    it("rejects invalid payloads, costs, metadata, tags, and client-supplied ownerId", async () => {
      const agent = await registerAuthenticatedAgent("Validator", "val@example.com");

      const invalidPayloads: Array<Record<string, unknown>> = [
        { name: "missing-fields" },
        { ...BASE_RESOURCE, provider: "DIGITALOCEAN" },
        { ...BASE_RESOURCE, type: "UNKNOWN_TYPE" },
        { ...BASE_RESOURCE, environment: "QA" },
        { ...BASE_RESOURCE, status: "BROKEN" },
        { ...BASE_RESOURCE, monthlyCostUsd: "-10.00" },
        { ...BASE_RESOURCE, monthlyCostUsd: "10.999" },
        { ...BASE_RESOURCE, ownerId: "65f1a2b3c4d5e6f7a8b9c0d1" },
        { ...BASE_RESOURCE, metadata: { awsSecretKey: "secret" } },
        { ...BASE_RESOURCE, metadata: { nested: { a: 1 } } },
        {
          ...BASE_RESOURCE,
          tags: Array.from({ length: 11 }, (_, i) => `t${i}`),
        },
      ];

      for (const payload of invalidPayloads) {
        const res = await agent
          .post("/api/v1/resources")
          .set("X-Requested-With", "XMLHttpRequest")
          .send(payload);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe("VALIDATION_ERROR");
      }
    });
  });

  describe("Resource retrieval, search, filtering, sorting, and pagination", () => {
    it("enforces single-resource ownership and handles missing or invalid IDs", async () => {
      const userA = await registerAuthenticatedAgent("User A", "geta@example.com");
      const userB = await registerAuthenticatedAgent("User B", "getb@example.com");

      const created = await userA
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send(BASE_RESOURCE);
      const resourceId = created.body.data.resource.id as string;

      const ownGet = await userA.get(`/api/v1/resources/${resourceId}`);
      expect(ownGet.status).toBe(200);
      expect(ownGet.body.data.resource.id).toBe(resourceId);

      const crossUserGet = await userB.get(`/api/v1/resources/${resourceId}`);
      expect(crossUserGet.status).toBe(404);
      expect(crossUserGet.body.code).toBe("RESOURCE_NOT_FOUND");

      const missingGet = await userA.get("/api/v1/resources/65f1a2b3c4d5e6f7a8b9c0d1");
      expect(missingGet.status).toBe(404);

      const badIdGet = await userA.get("/api/v1/resources/not-an-objectid");
      expect(badIdGet.status).toBe(400);
      expect(badIdGet.body.code).toBe("INVALID_ID");
    });

    it("supports empty inventory, pagination, regex-safe search, combined filtering, and sorting", async () => {
      const userA = await registerAuthenticatedAgent("List A", "lista@example.com");
      const userB = await registerAuthenticatedAgent("List B", "listb@example.com");

      const emptyRes = await userA.get("/api/v1/resources");
      expect(emptyRes.status).toBe(200);
      expect(emptyRes.body.data).toEqual({
        resources: [],
        pagination: {
          page: 1,
          limit: 10,
          total: 0,
          totalPages: 0,
          hasNextPage: false,
          hasPreviousPage: false,
        },
      });

      const fixtures = [
        {
          name: "auth.v1+core",
          provider: "AWS",
          type: "EKS",
          environment: "PRODUCTION",
          region: "us-east-1",
          status: "HEALTHY",
          monthlyCostUsd: "120.00",
          tags: ["identity", "critical-path"],
        },
        {
          name: "billing-db",
          provider: "AWS",
          type: "RDS",
          environment: "PRODUCTION",
          region: "ap-south-1",
          status: "WARNING",
          monthlyCostUsd: "80.50",
          tags: ["finance"],
        },
        {
          name: "cache-node",
          provider: "AZURE",
          type: "REDIS",
          environment: "STAGING",
          region: "centralindia",
          status: "CRITICAL",
          monthlyCostUsd: "15.25",
          tags: ["cache"],
        },
      ];

      for (const item of fixtures) {
        const res = await userA
          .post("/api/v1/resources")
          .set("X-Requested-With", "XMLHttpRequest")
          .send(item);
        expect(res.status).toBe(201);
      }

      // User B creates a matching resource that must never appear in User A's list.
      await userB
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send(fixtures[0]);

      // Pagination check (page 1 & 2, limit 2, sorted by monthlyCostUsd asc)
      const page1 = await userA.get(
        "/api/v1/resources?page=1&limit=2&sortBy=monthlyCostUsd&sortOrder=asc",
      );
      expect(page1.status).toBe(200);
      expect(page1.body.data.resources.map((r: { name: string }) => r.name)).toEqual([
        "cache-node",
        "billing-db",
      ]);
      expect(page1.body.data.pagination).toEqual({
        page: 1,
        limit: 2,
        total: 3,
        totalPages: 2,
        hasNextPage: true,
        hasPreviousPage: false,
      });

      const page2 = await userA.get(
        "/api/v1/resources?page=2&limit=2&sortBy=monthlyCostUsd&sortOrder=asc",
      );
      expect(page2.status).toBe(200);
      expect(page2.body.data.resources.map((r: { name: string }) => r.name)).toEqual([
        "auth.v1+core",
      ]);
      expect(page2.body.data.pagination).toEqual({
        page: 2,
        limit: 2,
        total: 3,
        totalPages: 2,
        hasNextPage: false,
        hasPreviousPage: true,
      });

      // Regex-escaped search on name + region + tag
      const searchRegex = await userA.get(
        `/api/v1/resources?search=${encodeURIComponent("auth.v1+core")}`,
      );
      expect(searchRegex.status).toBe(200);
      expect(searchRegex.body.data.resources).toHaveLength(1);
      expect(searchRegex.body.data.resources[0].name).toBe("auth.v1+core");

      const searchTag = await userA.get("/api/v1/resources?search=FINANCE");
      expect(searchTag.status).toBe(200);
      expect(searchTag.body.data.resources).toHaveLength(1);
      expect(searchTag.body.data.resources[0].name).toBe("billing-db");

      // Combined filtering
      const combined = await userA.get(
        "/api/v1/resources?provider=AWS&environment=PRODUCTION&status=WARNING",
      );
      expect(combined.status).toBe(200);
      expect(combined.body.data.resources).toHaveLength(1);
      expect(combined.body.data.resources[0].name).toBe("billing-db");

      // Invalid sort field
      const badSort = await userA.get("/api/v1/resources?sortBy=ownerId");
      expect(badSort.status).toBe(400);
      expect(badSort.body.code).toBe("VALIDATION_ERROR");
    });
  });

  describe("Resource updates (PATCH /api/v1/resources/:id)", () => {
    it("performs partial updates preserving untouched tags/metadata and enforces conflict/ownership rules", async () => {
      const userA = await registerAuthenticatedAgent("Patch A", "patcha@example.com");
      const userB = await registerAuthenticatedAgent("Patch B", "patchb@example.com");

      const res1 = await userA
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send(BASE_RESOURCE);
      const id1 = res1.body.data.resource.id as string;

      const res2 = await userA
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ ...BASE_RESOURCE, name: "orders-api" });
      const id2 = res2.body.data.resource.id as string;

      // Partial update of status, environment, cost, description preserves tags & metadata.
      const patched = await userA
        .patch(`/api/v1/resources/${id1}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({
          status: "CRITICAL",
          environment: "STAGING",
          monthlyCostUsd: "120.55",
        });

      expect(patched.status).toBe(200);
      expect(patched.body.data.resource).toMatchObject({
        id: id1,
        status: "CRITICAL",
        environment: "STAGING",
        monthlyCostUsd: "120.55",
        tags: ["payment", "backend"],
        metadata: {
          instanceType: "t3.medium",
          operatingSystem: "Ubuntu",
        },
      });

      // Empty update rejected.
      const emptyPatch = await userA
        .patch(`/api/v1/resources/${id1}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({});
      expect(emptyPatch.status).toBe(400);

      // Ownership reassignment rejected.
      const ownerPatch = await userA
        .patch(`/api/v1/resources/${id1}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ ownerId: "65f1a2b3c4d5e6f7a8b9c0d1" });
      expect(ownerPatch.status).toBe(400);

      // Renaming res1 back to "ORDERS-API" in PRODUCTION conflicts with res2.
      const conflictPatch = await userA
        .patch(`/api/v1/resources/${id2}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ environment: "STAGING", name: "PAYMENT-API" });
      expect(conflictPatch.status).toBe(409);
      expect(conflictPatch.body.code).toBe("DUPLICATE_RESOURCE");

      // Cross-user update rejected with 404.
      const crossPatch = await userB
        .patch(`/api/v1/resources/${id1}`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ status: "HEALTHY" });
      expect(crossPatch.status).toBe(404);
    });
  });

  describe("Resource deletion (DELETE /api/v1/resources/:id)", () => {
    it("deletes owned resources, supports bodyless DELETE, and blocks cross-user or repeated deletes", async () => {
      const userA = await registerAuthenticatedAgent("Delete A", "dela@example.com");
      const userB = await registerAuthenticatedAgent("Delete B", "delb@example.com");

      const created = await userA
        .post("/api/v1/resources")
        .set("X-Requested-With", "XMLHttpRequest")
        .send(BASE_RESOURCE);
      const resourceId = created.body.data.resource.id as string;

      // Cross-user delete blocked with 404.
      const crossDelete = await userB
        .delete(`/api/v1/resources/${resourceId}`)
        .set("X-Requested-With", "XMLHttpRequest");
      expect(crossDelete.status).toBe(404);

      // Invalid ID rejected with 400.
      const badDelete = await userA
        .delete("/api/v1/resources/invalid-id")
        .set("X-Requested-With", "XMLHttpRequest");
      expect(badDelete.status).toBe(400);
      expect(badDelete.body.code).toBe("INVALID_ID");

      // Owned bodyless delete succeeds.
      const deleted = await userA
        .delete(`/api/v1/resources/${resourceId}`)
        .set("X-Requested-With", "XMLHttpRequest");
      expect(deleted.status).toBe(200);
      expect(deleted.body).toMatchObject({
        success: true,
        message: "Resource deleted successfully",
        data: null,
      });

      // Repeated deletion returns 404.
      const repeatDelete = await userA
        .delete(`/api/v1/resources/${resourceId}`)
        .set("X-Requested-With", "XMLHttpRequest");
      expect(repeatDelete.status).toBe(404);
    });
  });
});
