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
import { migrateResourceCloudIndexes } from "../../src/migrations/migrateResourceCloudIndexes.js";
import { ResourceModel } from "../../src/models/resource.model.js";
import { UserModel } from "../../src/models/user.model.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";

const MIGRATION_TEST_DB_NAME = "infralens_resource_migration_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run migration tests against SRV/Atlas URI");
  }
  const parsed = new URL(uri);
  if (parsed.protocol !== "mongodb:" || !LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(`Refusing non-local MongoDB host: ${parsed.hostname}`);
  }
}

describe("Resource model legacy index backward compatibility & non-destructive migration", () => {
  let mongod: MongoMemoryServer;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create({
      instance: { launchTimeout: 30000 },
    });
    const uri = mongod.getUri();
    assertSafeLocalMongoUri(uri);
    await connectDatabase({ uri, dbName: MIGRATION_TEST_DB_NAME });
    bindShutdownStateChecker(() => false);
  }, 45000);

  beforeEach(async () => {
    await UserModel.deleteMany({});
    const db = mongoose.connection.db!;
    // Ensure Mongoose background ensureIndexes settled before wiping collection for pure legacy fixture
    await ResourceModel.init().catch(() => undefined);
    const existing = await db.listCollections({ name: "resources" }).toArray();
    if (existing.length > 0) {
      await db.collection("resources").drop();
    }
  });

  afterAll(async () => {
    if (isDatabaseConnected()) {
      await disconnectDatabase();
    }
    await mongod.stop();
  }, 45000);

  it("supports legacy manual records without source, runs dry-run without changes, and migrates indexes safely without breaking uniqueness", async () => {
    const db = mongoose.connection.db!;
    const collection = db.collection("resources");

    // Recreate exact legacy schema index layout from HEAD before cloud import support
    await collection.createIndex(
      { ownerId: 1, environment: 1, normalizedName: 1 },
      { name: "ownerId_1_environment_1_normalizedName_1", unique: true },
    );

    const agent = request.agent(app);
    const reg = await agent
      .post("/api/v1/auth/register")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        name: "Legacy Owner",
        email: "legacy.owner@example.com",
        password: "InfraLens#Migration2026!",
      });
    expect(reg.status).toBe(201);
    const ownerObjectId = new mongoose.Types.ObjectId(reg.body.data.user.id as string);

    const now = new Date();
    await collection.insertMany([
      {
        ownerId: ownerObjectId,
        name: "legacy-checkout-api",
        normalizedName: "legacy-checkout-api",
        provider: "AWS",
        type: "API_SERVICE",
        environment: "PRODUCTION",
        region: "ap-south-1",
        status: "HEALTHY",
        monthlyCostCents: 4500,
        tags: [],
        metadata: {},
        createdAt: now,
        updatedAt: now,
      },
      {
        ownerId: ownerObjectId,
        name: "legacy-orders-db",
        normalizedName: "legacy-orders-db",
        provider: "AWS",
        type: "DATABASE",
        environment: "PRODUCTION",
        region: "ap-south-1",
        status: "HEALTHY",
        monthlyCostCents: 9000,
        tags: [],
        metadata: {},
        createdAt: now,
        updatedAt: now,
      },
    ]);

    // Dry-run performs zero mutations or index modifications against the pure legacy fixture
    const dryReport = await migrateResourceCloudIndexes(db, { dryRun: true });
    expect(dryReport).toMatchObject({
      dryRun: true,
      collectionExists: true,
      legacyDocumentsMissingSource: 2,
      backfilledCount: 0,
      legacyUnconditionalIndexName: "ownerId_1_environment_1_normalizedName_1",
      partialManualIndexPresent: false,
      partialCloudIndexPresent: false,
      legacyIndexDropped: false,
      partialManualIndexCreated: false,
      partialCloudIndexCreated: false,
    });
    expect(await collection.countDocuments({ source: { $exists: false } })).toBe(2);

    // Execute real migration
    const applyReport = await migrateResourceCloudIndexes(db, { dryRun: false });
    expect(applyReport).toMatchObject({
      dryRun: false,
      legacyDocumentsMissingSource: 2,
      backfilledCount: 2,
      partialManualIndexCreated: true,
      partialCloudIndexCreated: true,
      legacyIndexDropped: true,
    });
    expect(await collection.countDocuments({ source: { $exists: false } })).toBe(0);

    // Second run is a clean idempotent no-op
    const repeatReport = await migrateResourceCloudIndexes(db, { dryRun: false });
    expect(repeatReport).toMatchObject({
      legacyDocumentsMissingSource: 0,
      backfilledCount: 0,
      partialManualIndexCreated: false,
      partialCloudIndexCreated: false,
      legacyIndexDropped: false,
    });

    // Legacy documents backfilled to `source: "MANUAL"` are visible via API
    const listMigrated = await agent.get("/api/v1/resources?source=MANUAL");
    expect(listMigrated.status).toBe(200);
    expect(listMigrated.body.data.resources).toHaveLength(2);

    // Also verify un-migrated documents lacking `source` remain visible under `?source=MANUAL`
    await collection.insertOne({
      ownerId: ownerObjectId,
      name: "legacy-unmigrated-cache",
      normalizedName: "legacy-unmigrated-cache",
      provider: "AWS",
      type: "REDIS",
      environment: "PRODUCTION",
      region: "ap-south-1",
      status: "HEALTHY",
      monthlyCostCents: 1200,
      tags: [],
      metadata: {},
      createdAt: now,
      updatedAt: now,
    });
    const listWithUnmigrated = await agent.get("/api/v1/resources?source=MANUAL");
    expect(listWithUnmigrated.status).toBe(200);
    expect(listWithUnmigrated.body.data.resources).toHaveLength(3);

    // Legacy manual resource uniqueness remains strictly enforced
    const dupManualRes = await agent
      .post("/api/v1/resources")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        name: "legacy-checkout-api",
        provider: "AWS",
        type: "API_SERVICE",
        environment: "PRODUCTION",
        region: "ap-south-1",
      });
    expect(dupManualRes.status).toBe(409);

    // Two cloud-imported resources sharing the same AWS Name tag in PRODUCTION succeed cleanly
    await ResourceModel.create({
      ownerId: ownerObjectId,
      source: "CLOUD_IMPORT",
      cloudAccountId: "123456789012",
      cloudScope: "ap-south-1",
      externalResourceId: "i-01111111111111111",
      name: "shared-asg-node",
      normalizedName: "shared-asg-node",
      provider: "AWS",
      type: "EC2",
      environment: "PRODUCTION",
      region: "ap-south-1",
      status: "UNKNOWN",
      monthlyCostCents: 0,
    });

    await ResourceModel.create({
      ownerId: ownerObjectId,
      source: "CLOUD_IMPORT",
      cloudAccountId: "123456789012",
      cloudScope: "ap-south-1",
      externalResourceId: "i-02222222222222222",
      name: "shared-asg-node",
      normalizedName: "shared-asg-node",
      provider: "AWS",
      type: "EC2",
      environment: "PRODUCTION",
      region: "ap-south-1",
      status: "UNKNOWN",
      monthlyCostCents: 0,
    });

    // Duplicate cloud identity is still rejected by `resource_cloud_import_unique_identity`
    await expect(
      ResourceModel.create({
        ownerId: ownerObjectId,
        source: "CLOUD_IMPORT",
        cloudAccountId: "123456789012",
        cloudScope: "ap-south-1",
        externalResourceId: "i-02222222222222222",
        name: "renamed-node",
        normalizedName: "renamed-node",
        provider: "AWS",
        type: "EC2",
        environment: "STAGING",
        region: "ap-south-1",
        status: "UNKNOWN",
        monthlyCostCents: 0,
      }),
    ).rejects.toThrow();
  });
});
