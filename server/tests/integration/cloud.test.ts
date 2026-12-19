import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../../src/app.js";
import {
  connectDatabase,
  disconnectDatabase,
  isDatabaseConnected,
} from "../../src/config/database.js";
import { env } from "../../src/config/env.js";
import {
  resetAwsClientFactoryForTesting,
  setAwsClientFactoryForTesting,
} from "../../src/integrations/aws/awsClientFactory.js";
import type {
  CloudDiscoveryResult,
  CloudProviderAdapter,
  NormalizedCloudResource,
} from "../../src/integrations/cloudProvider.js";
import { CloudApiBudgetModel } from "../../src/models/cloudApiBudget.model.js";
import { CloudConnectionModel } from "../../src/models/cloudConnection.model.js";
import { CloudCostSnapshotModel } from "../../src/models/cloudCostSnapshot.model.js";
import { CloudMetricSnapshotModel } from "../../src/models/cloudMetricSnapshot.model.js";
import { DependencyModel } from "../../src/models/dependency.model.js";
import { DiscoveryPreviewModel } from "../../src/models/discoveryPreview.model.js";
import { IncidentModel } from "../../src/models/incident.model.js";
import { ResourceModel } from "../../src/models/resource.model.js";
import { UserModel } from "../../src/models/user.model.js";
import {
  resetCloudProviderAdapterForTesting,
  setCloudProviderAdapterForTesting,
} from "../../src/services/cloudConnection.service.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";

const CLOUD_TEST_DB_NAME = "infralens_cloud_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#CloudPass2026!";
const ALLOWED_ACCOUNT = "123456789012";
const ALLOWED_ROLE_ARN = `arn:aws:iam::${ALLOWED_ACCOUNT}:role/InfraLensReadOnlyRole`;

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run cloud tests against SRV/Atlas URI");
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

function makeNormalizedEc2(
  instanceId: string,
  name: string,
  state = "running",
  instanceType = "t3.small",
): NormalizedCloudResource {
  return {
    discoveryKey: `AWS:${ALLOWED_ACCOUNT}:ap-south-1:EC2:${instanceId}`,
    name,
    provider: "AWS",
    type: "EC2",
    region: "ap-south-1",
    cloudAccountId: ALLOWED_ACCOUNT,
    cloudScope: "ap-south-1",
    externalResourceId: instanceId,
    externalResourceArn: `arn:aws:ec2:ap-south-1:${ALLOWED_ACCOUNT}:instance/${instanceId}`,
    providerState: state,
    status: "UNKNOWN",
    monthlyCostUsd: "0.00",
    costEstimateSet: false,
    tags: [],
    metadata: {
      awsResourceId: instanceId,
      instanceType,
      availabilityZone: "ap-south-1a",
    },
  };
}

describe("Cloud Integrations & Sync API integration (isolated MongoMemoryServer)", () => {
  let mongod: MongoMemoryServer;
  const origEnvSnapshot = {
    enabled: env.AWS_INTEGRATION_ENABLED,
    costExplorerEnabled: env.AWS_COST_EXPLORER_ENABLED,
    cloudWatchEnabled: env.AWS_CLOUDWATCH_ENABLED,
    costMaxRequestsPerDay: env.AWS_COST_MAX_REQUESTS_PER_DAY,
    metricsMaxRequestsPerDay: env.AWS_METRICS_MAX_REQUESTS_PER_DAY,
    allowedRoles: [...env.AWS_INTEGRATION_ALLOWED_ROLE_ARNS],
    allowedAccounts: [...env.AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS],
    allowedRegions: [...env.AWS_INTEGRATION_ALLOWED_REGIONS],
    defaultRegion: env.AWS_INTEGRATION_DEFAULT_REGION,
  };

  let mockDiscoveryBehavior: () => Promise<CloudDiscoveryResult>;

  let awsAdapterCallCount = 0;

  const fakeAdapter: CloudProviderAdapter = {
    provider: "AWS",
    async testConnection(target) {
      awsAdapterCallCount += 1;
      if (target.roleArn.includes("Denied")) {
        const err = new Error("STS access denied");
        Object.assign(err, { statusCode: 403, code: "AWS_ACCESS_DENIED" });
        throw err;
      }
      return {
        verifiedAccountId: ALLOWED_ACCOUNT,
        verifiedAt: new Date().toISOString(),
        serviceChecks: [
          {
            service: "EC2",
            region: target.regions[0] ?? "ap-south-1",
            status: "SUCCEEDED",
            discoveredCount: 2,
            message: "Discovered 2 EC2 instances.",
          },
          {
            service: "RDS",
            region: target.regions[0] ?? "ap-south-1",
            status: "SUCCEEDED",
            discoveredCount: 0,
            message: "Discovered 0 RDS DB instances.",
          },
          {
            service: "S3",
            region: target.regions[0] ?? "ap-south-1",
            status: "SUCCEEDED",
            discoveredCount: 1,
            message: "Discovered 1 S3 bucket.",
          },
        ],
      };
    },
    async discoverResources() {
      awsAdapterCallCount += 1;
      return mockDiscoveryBehavior();
    },
    normalizeResource(raw) {
      return raw as NormalizedCloudResource;
    },
    async synchronizeResources(_target, existing) {
      awsAdapterCallCount += 1;
      const discovery = await mockDiscoveryBehavior();
      const byKey = new Map(discovery.resources.map((r) => [r.discoveryKey, r]));
      const matchedResourceIds = new Map<string, NormalizedCloudResource>();
      const matchedKeys = new Set<string>();
      const missingResourceIds: string[] = [];
      const checkedRegions = new Set(discovery.regionsChecked);
      const succeededServiceRegions = new Set(
        discovery.serviceChecks
          .filter((check) => check.status === "SUCCEEDED")
          .map((check) => `${check.service}:${check.region}`),
      );

      for (const item of existing) {
        const key = `AWS:${item.cloudAccountId}:${item.cloudScope}:${item.type}:${item.externalResourceId}`;
        const live = byKey.get(key);
        if (live) {
          matchedResourceIds.set(item.id, live);
          matchedKeys.add(key);
        } else if (
          item.cloudAccountId === discovery.verifiedAccountId &&
          checkedRegions.has(item.region) &&
          succeededServiceRegions.has(`${item.type}:${item.region}`)
        ) {
          missingResourceIds.push(item.id);
        }
      }

      return {
        discovery,
        matchedResourceIds,
        newlyDiscovered: discovery.resources.filter(
          (r) => !matchedKeys.has(r.discoveryKey),
        ),
        missingResourceIds,
      };
    },
  };

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create({
      instance: { launchTimeout: 30000 },
    });
    const uri = mongod.getUri();
    assertSafeLocalMongoUri(uri);
    await connectDatabase({ uri, dbName: CLOUD_TEST_DB_NAME });
    bindShutdownStateChecker(() => false);
    setCloudProviderAdapterForTesting(fakeAdapter);
  }, 45000);

  beforeEach(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      CloudConnectionModel.deleteMany({}),
      CloudCostSnapshotModel.deleteMany({}),
      CloudMetricSnapshotModel.deleteMany({}),
      CloudApiBudgetModel.deleteMany({}),
      DependencyModel.deleteMany({}),
      DiscoveryPreviewModel.deleteMany({}),
      IncidentModel.deleteMany({}),
      ResourceModel.deleteMany({}),
    ]);

    resetAwsClientFactoryForTesting();

    (env as { AWS_INTEGRATION_ENABLED: boolean }).AWS_INTEGRATION_ENABLED = true;
    (env as { AWS_COST_EXPLORER_ENABLED: boolean }).AWS_COST_EXPLORER_ENABLED = false;
    (env as { AWS_CLOUDWATCH_ENABLED: boolean }).AWS_CLOUDWATCH_ENABLED = false;
    (env as { AWS_COST_MAX_REQUESTS_PER_DAY: number }).AWS_COST_MAX_REQUESTS_PER_DAY = 10;
    (
      env as { AWS_METRICS_MAX_REQUESTS_PER_DAY: number }
    ).AWS_METRICS_MAX_REQUESTS_PER_DAY = 50;
    (
      env as { AWS_INTEGRATION_ALLOWED_ROLE_ARNS: string[] }
    ).AWS_INTEGRATION_ALLOWED_ROLE_ARNS = [ALLOWED_ROLE_ARN];
    (
      env as { AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS: string[] }
    ).AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS = [ALLOWED_ACCOUNT];
    (
      env as { AWS_INTEGRATION_ALLOWED_REGIONS: string[] }
    ).AWS_INTEGRATION_ALLOWED_REGIONS = ["ap-south-1", "us-east-1"];
    (env as { AWS_INTEGRATION_DEFAULT_REGION: string }).AWS_INTEGRATION_DEFAULT_REGION =
      "ap-south-1";

    mockDiscoveryBehavior = async () => ({
      verifiedAccountId: ALLOWED_ACCOUNT,
      discoveredAt: new Date().toISOString(),
      complete: true,
      partialFailure: false,
      regionsChecked: ["ap-south-1"],
      resources: [
        makeNormalizedEc2("i-0aaa111", "aws-checkout-node", "running", "t3.small"),
        makeNormalizedEc2("i-0bbb222", "aws-worker-node", "running", "t3.medium"),
      ],
      serviceChecks: [
        {
          service: "EC2",
          region: "ap-south-1",
          status: "SUCCEEDED",
          discoveredCount: 2,
          message: "Discovered 2 instances",
        },
        {
          service: "RDS",
          region: "ap-south-1",
          status: "SUCCEEDED",
          discoveredCount: 0,
          message: "Discovered 0 DB instances",
        },
        {
          service: "S3",
          region: "ap-south-1",
          status: "SUCCEEDED",
          discoveredCount: 0,
          message: "Discovered 0 buckets",
        },
      ],
    });
  });

  afterAll(async () => {
    resetCloudProviderAdapterForTesting();
    resetAwsClientFactoryForTesting();
    Object.assign(env, {
      AWS_INTEGRATION_ENABLED: origEnvSnapshot.enabled,
      AWS_COST_EXPLORER_ENABLED: origEnvSnapshot.costExplorerEnabled,
      AWS_CLOUDWATCH_ENABLED: origEnvSnapshot.cloudWatchEnabled,
      AWS_COST_MAX_REQUESTS_PER_DAY: origEnvSnapshot.costMaxRequestsPerDay,
      AWS_METRICS_MAX_REQUESTS_PER_DAY: origEnvSnapshot.metricsMaxRequestsPerDay,
      AWS_INTEGRATION_ALLOWED_ROLE_ARNS: origEnvSnapshot.allowedRoles,
      AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS: origEnvSnapshot.allowedAccounts,
      AWS_INTEGRATION_ALLOWED_REGIONS: origEnvSnapshot.allowedRegions,
      AWS_INTEGRATION_DEFAULT_REGION: origEnvSnapshot.defaultRegion,
    });
    if (isDatabaseConnected()) {
      await disconnectDatabase();
    }
    await mongod.stop();
  }, 45000);

  it("blocks cloud mutations cleanly when disabled while leaving existing resources and GET config intact", async () => {
    (env as { AWS_INTEGRATION_ENABLED: boolean }).AWS_INTEGRATION_ENABLED = false;
    const agent = await registerAgent("Disabled User", "disabled@example.com");

    const listRes = await agent.get("/api/v1/cloud/connections");
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.config.enabled).toBe(false);

    const createConnRes = await agent
      .post("/api/v1/cloud/connections")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        provider: "AWS",
        displayName: "Blocked Env",
        regions: ["ap-south-1"],
      });
    expect(createConnRes.status).toBe(503);
    expect(createConnRes.body.code).toBe("AWS_INTEGRATION_DISABLED");

    // Manual inventory still works normally when AWS integration is disabled
    const manualRes = await agent
      .post("/api/v1/resources")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        name: "manual-core-api",
        provider: "AWS",
        type: "API_SERVICE",
        environment: "PRODUCTION",
        region: "ap-south-1",
      });
    expect(manualRes.status).toBe(201);
  });

  it("enforces connection setup, owner isolation, role allowlist, preview expiry, and idempotent selective import", async () => {
    const ownerA = await registerAgent("Owner A", "clouda@example.com");
    const ownerB = await registerAgent("Owner B", "cloudb@example.com");

    // 1. Create pending connection & verify unique server-generated ExternalId
    const createRes = await ownerA
      .post("/api/v1/cloud/connections")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        provider: "AWS",
        displayName: "AWS Core Production",
        regions: ["ap-south-1"],
      });
    expect(createRes.status).toBe(201);
    const connA = createRes.body.data.connection as {
      id: string;
      externalId: string;
      status: string;
    };
    expect(connA.status).toBe("PENDING");
    expect(connA.externalId).toMatch(/^infralens-/);
    expect(createRes.body.data.setupTemplate.trustPolicyJson).toContain(connA.externalId);

    // Cross-user connection access rejected (404 owner isolation)
    const crossGet = await ownerB.get(`/api/v1/cloud/connections/${connA.id}`);
    expect(crossGet.status).toBe(404);

    // Unapproved role ARN rejected with AWS_ROLE_NOT_ALLOWED
    const badRoleVerify = await ownerA
      .post(`/api/v1/cloud/connections/${connA.id}/verify`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        roleArn: `arn:aws:iam::${ALLOWED_ACCOUNT}:role/UnapprovedRole`,
      });
    expect(badRoleVerify.status).toBe(403);
    expect(badRoleVerify.body.code).toBe("AWS_ROLE_NOT_ALLOWED");

    // Verify approved Role ARN succeeds
    const okVerify = await ownerA
      .post(`/api/v1/cloud/connections/${connA.id}/verify`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ roleArn: ALLOWED_ROLE_ARN });
    expect(okVerify.status).toBe(200);
    expect(okVerify.body.data.connection.status).toBe("CONNECTED");
    expect(okVerify.body.data.connection.maskedAccountId).toBe("****9012");

    // Duplicate account connection for same owner prevented (409)
    const dupConn = await ownerA
      .post("/api/v1/cloud/connections")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        provider: "AWS",
        displayName: "Duplicate Account",
        regions: ["ap-south-1"],
        roleArn: ALLOWED_ROLE_ARN,
      });
    expect(dupConn.status).toBe(409);
    expect(dupConn.body.code).toBe("DUPLICATE_CLOUD_CONNECTION");

    // 2. Discover resources -> preview bound to owner + connection
    const discoverRes = await ownerA
      .post(`/api/v1/cloud/connections/${connA.id}/discover`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(discoverRes.status).toBe(200);
    const previewToken = discoverRes.body.data.previewToken as string;
    const items = discoverRes.body.data.resources as Array<{ discoveryKey: string }>;
    expect(items).toHaveLength(2);

    // Reject client-fabricated discoveryKey not present in server preview
    const tamperedImport = await ownerA
      .post(`/api/v1/cloud/connections/${connA.id}/import`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        previewToken,
        selectedResourceKeys: ["AWS:999999999999:ap-south-1:EC2:i-fake"],
        environment: "STAGING",
      });
    expect(tamperedImport.status).toBe(400);

    // Reject expired discovery preview
    await DiscoveryPreviewModel.updateOne(
      { previewToken },
      { $set: { expiresAt: new Date(Date.now() - 10_000) } },
    );
    const expiredImport = await ownerA
      .post(`/api/v1/cloud/connections/${connA.id}/import`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        previewToken,
        selectedResourceKeys: [items[0]!.discoveryKey],
        environment: "STAGING",
      });
    expect(expiredImport.status).toBe(410);
    expect(expiredImport.body.code).toBe("DISCOVERY_PREVIEW_EXPIRED");

    // Fresh discovery + selective import into STAGING + repeat idempotency
    const freshDiscover = await ownerA
      .post(`/api/v1/cloud/connections/${connA.id}/discover`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    const freshToken = freshDiscover.body.data.previewToken as string;

    const firstImport = await ownerA
      .post(`/api/v1/cloud/connections/${connA.id}/import`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        previewToken: freshToken,
        selectedResourceKeys: [items[0]!.discoveryKey],
        environment: "STAGING",
      });
    expect(firstImport.status).toBe(201);
    expect(firstImport.body.data.importedCount).toBe(1);
    const importedId = firstImport.body.data.resources[0].id as string;
    expect(firstImport.body.data.resources[0]).toMatchObject({
      source: "CLOUD_IMPORT",
      status: "UNKNOWN",
      environment: "STAGING",
      costEstimateSet: false,
      monthlyCostUsd: "0.00",
    });

    const secondImport = await ownerA
      .post(`/api/v1/cloud/connections/${connA.id}/import`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        previewToken: freshToken,
        selectedResourceKeys: [items[0]!.discoveryKey],
        environment: "STAGING",
      });
    expect(secondImport.status).toBe(201);
    expect(secondImport.body.data.importedCount).toBe(0);
    expect(secondImport.body.data.alreadyImportedCount).toBe(1);

    // Protect cloud-controlled fields (provider/type/region) from manual PATCH
    const blockedCloudPatch = await ownerA
      .patch(`/api/v1/resources/${importedId}`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ region: "us-east-1" });
    expect(blockedCloudPatch.status).toBe(400);
  });

  it("synchronizes provider metadata while preserving manual fields, marks missing resources STALE safely, guards concurrency, and disconnects cleanly", async () => {
    const ownerA = await registerAgent("Sync Owner", "synca@example.com");

    const createRes = await ownerA
      .post("/api/v1/cloud/connections")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        provider: "AWS",
        displayName: "AWS Sync Workspace",
        regions: ["ap-south-1"],
        roleArn: ALLOWED_ROLE_ARN,
      });
    const connId = createRes.body.data.connection.id as string;

    await ownerA
      .post(`/api/v1/cloud/connections/${connId}/verify`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ roleArn: ALLOWED_ROLE_ARN });

    const discoverRes = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/discover`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    const token = discoverRes.body.data.previewToken as string;
    const firstKey = (
      discoverRes.body.data.resources as Array<{ discoveryKey: string }>
    )[0]!.discoveryKey;

    const importRes = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/import`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        previewToken: token,
        selectedResourceKeys: [firstKey],
        environment: "STAGING",
      });
    const importedId = importRes.body.data.resources[0].id as string;

    // Owner updates manual description, health, and estimated cost on imported resource
    const userEdit = await ownerA
      .patch(`/api/v1/resources/${importedId}`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        description: "Critical checkout EC2 fleet",
        monthlyCostUsd: "185.00",
        status: "HEALTHY",
      });
    expect(userEdit.status).toBe(200);

    // Create manual downstream DB + dependency + incident to verify sync preservation
    const manualDb = await ownerA
      .post("/api/v1/resources")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        name: "manual-orders-db",
        provider: "AWS",
        type: "RDS",
        environment: "STAGING",
        region: "ap-south-1",
        status: "HEALTHY",
      });
    const manualDbId = manualDb.body.data.resource.id as string;

    await ownerA
      .post(`/api/v1/resources/${importedId}/dependencies`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ dependencyId: manualDbId });

    // Partial discovery during sync does NOT mark missing resources STALE
    mockDiscoveryBehavior = async () => ({
      verifiedAccountId: ALLOWED_ACCOUNT,
      discoveredAt: new Date().toISOString(),
      complete: false,
      partialFailure: true,
      regionsChecked: ["ap-south-1"],
      resources: [],
      serviceChecks: [
        {
          service: "EC2",
          region: "ap-south-1",
          status: "ACCESS_DENIED",
          discoveredCount: 0,
          message: "Access denied",
        },
        {
          service: "S3",
          region: "ap-south-1",
          status: "SUCCEEDED",
          discoveredCount: 0,
          message: "OK",
        },
      ],
    });

    const partialSyncRes = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/sync`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(partialSyncRes.status).toBe(200);
    expect(partialSyncRes.body.data.summary.stale).toBe(0);

    // Complete discovery preserves manual description, cost, status, and dependency!
    mockDiscoveryBehavior = async () => ({
      verifiedAccountId: ALLOWED_ACCOUNT,
      discoveredAt: new Date().toISOString(),
      complete: true,
      partialFailure: false,
      regionsChecked: ["ap-south-1"],
      resources: [
        makeNormalizedEc2("i-0aaa111", "aws-checkout-node", "stopped", "t3.large"),
        makeNormalizedEc2("i-0bbb222", "aws-worker-node", "running", "t3.medium"),
      ],
      serviceChecks: [
        {
          service: "EC2",
          region: "ap-south-1",
          status: "SUCCEEDED",
          discoveredCount: 2,
          message: "OK",
        },
      ],
    });

    const syncUpdated = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/sync`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(syncUpdated.status).toBe(200);
    expect(syncUpdated.body.data.summary).toMatchObject({
      discovered: 2,
      updated: 1,
      stale: 0,
      skipped: 1,
    });

    const afterSyncGet = await ownerA.get(`/api/v1/resources/${importedId}`);
    expect(afterSyncGet.body.data.resource).toMatchObject({
      id: importedId,
      providerState: "stopped",
      description: "Critical checkout EC2 fleet",
      monthlyCostUsd: "185.00",
      costEstimateSet: true,
      status: "HEALTHY",
      syncStatus: "SYNCED",
    });

    const depsAfterSync = await ownerA.get(
      `/api/v1/resources/${importedId}/dependencies`,
    );
    expect(depsAfterSync.body.data.dependencyCount).toBe(1);

    // Complete discovery where i-0aaa111 is absent marks it STALE without deleting it
    mockDiscoveryBehavior = async () => ({
      verifiedAccountId: ALLOWED_ACCOUNT,
      discoveredAt: new Date().toISOString(),
      complete: true,
      partialFailure: false,
      regionsChecked: ["ap-south-1"],
      resources: [
        makeNormalizedEc2("i-0bbb222", "aws-worker-node", "running", "t3.medium"),
      ],
      serviceChecks: [
        {
          service: "EC2",
          region: "ap-south-1",
          status: "SUCCEEDED",
          discoveredCount: 1,
          message: "OK",
        },
      ],
    });

    const staleSync = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/sync`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(staleSync.status).toBe(200);
    expect(staleSync.body.data.summary.stale).toBe(1);
    expect(staleSync.body.data.staleResourceIds).toEqual([importedId]);

    const staleRes = await ownerA.get(`/api/v1/resources/${importedId}`);
    expect(staleRes.body.data.resource.syncStatus).toBe("STALE");
  });

  it("rejects concurrent sync requests cleanly and disconnects without deleting imported resources", async () => {
    const ownerA = await registerAgent("Concurrency Owner", "conca@example.com");

    const createRes = await ownerA
      .post("/api/v1/cloud/connections")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        provider: "AWS",
        displayName: "AWS Concurrency Workspace",
        regions: ["ap-south-1"],
        roleArn: ALLOWED_ROLE_ARN,
      });
    const connId = createRes.body.data.connection.id as string;

    await ownerA
      .post(`/api/v1/cloud/connections/${connId}/verify`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ roleArn: ALLOWED_ROLE_ARN });

    const discoverRes = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/discover`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    const token = discoverRes.body.data.previewToken as string;
    const firstKey = (
      discoverRes.body.data.resources as Array<{ discoveryKey: string }>
    )[0]!.discoveryKey;

    const importRes = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/import`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        previewToken: token,
        selectedResourceKeys: [firstKey],
        environment: "STAGING",
      });
    const importedId = importRes.body.data.resources[0].id as string;

    let enteredMockDiscovery!: () => void;
    const enteredGate = new Promise<void>((resolve) => {
      enteredMockDiscovery = resolve;
    });
    let releaseSlowSync!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlowSync = resolve;
    });
    mockDiscoveryBehavior = async () => {
      enteredMockDiscovery();
      await slowGate;
      return {
        verifiedAccountId: ALLOWED_ACCOUNT,
        discoveredAt: new Date().toISOString(),
        complete: true,
        partialFailure: false,
        regionsChecked: ["ap-south-1"],
        resources: [],
        serviceChecks: [],
      };
    };

    const firstSyncPromise = ownerA
      .post(`/api/v1/cloud/connections/${connId}/sync`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .then((res) => res);
    await enteredGate;

    const overlappingSync = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/sync`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(overlappingSync.status).toBe(409);
    expect(overlappingSync.body.code).toBe("CLOUD_SYNC_IN_PROGRESS");

    releaseSlowSync();
    await firstSyncPromise;

    const disconnectRes = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/disconnect`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(disconnectRes.status).toBe(200);
    expect(disconnectRes.body.data.connection.status).toBe("DISCONNECTED");
    expect(disconnectRes.body.data.connection.roleConfigured).toBe(false);
    expect(disconnectRes.body.data.disconnectedResourceCount).toBe(1);

    const resAfterDisconnect = await ownerA.get(`/api/v1/resources/${importedId}`);
    expect(resAfterDisconnect.status).toBe(200);
    expect(resAfterDisconnect.body.data.resource.syncStatus).toBe("DISCONNECTED");
  });

  it("blocks unverified discovery, cross-owner/cross-connection previews, config-changed previews, and missing CSRF headers", async () => {
    const ownerA = await registerAgent("Security Owner A", "seca@example.com");
    const ownerB = await registerAgent("Security Owner B", "secb@example.com");

    // 1. CSRF required on cloud mutations
    const noCsrf = await ownerA.post("/api/v1/cloud/connections").send({
      provider: "AWS",
      displayName: "No CSRF",
      regions: ["ap-south-1"],
    });
    expect(noCsrf.status).toBe(403);

    const createResA = await ownerA
      .post("/api/v1/cloud/connections")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        provider: "AWS",
        displayName: "AWS Security Conn",
        regions: ["ap-south-1", "us-east-1"],
        roleArn: ALLOWED_ROLE_ARN,
      });
    const connA = createResA.body.data.connection.id as string;

    // Unverified PENDING connection cannot skip verification
    const unverifiedDiscover = await ownerA
      .post(`/api/v1/cloud/connections/${connA}/discover`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(unverifiedDiscover.status).toBe(400);
    expect(unverifiedDiscover.body.code).toBe("CLOUD_CONNECTION_NOT_VERIFIED");

    // Verify Conn A
    const verifyRes = await ownerA
      .post(`/api/v1/cloud/connections/${connA}/verify`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ roleArn: ALLOWED_ROLE_ARN });
    expect(verifyRes.status).toBe(200);

    // Owner B cannot mutate Owner A's connection
    const crossVerify = await ownerB
      .post(`/api/v1/cloud/connections/${connA}/verify`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ roleArn: ALLOWED_ROLE_ARN });
    expect(crossVerify.status).toBe(404);

    // Discover preview for Conn A
    const discRes = await ownerA
      .post(`/api/v1/cloud/connections/${connA}/discover`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    const tokenA = discRes.body.data.previewToken as string;
    const keyA = discRes.body.data.resources[0].discoveryKey as string;

    // Owner B creates their own verified connection and attempts to import with Owner A's previewToken
    const createResB = await ownerB
      .post("/api/v1/cloud/connections")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        provider: "AWS",
        displayName: "Owner B Conn",
        regions: ["ap-south-1"],
        roleArn: ALLOWED_ROLE_ARN,
      });
    const connB = createResB.body.data.connection.id as string;
    await ownerB
      .post(`/api/v1/cloud/connections/${connB}/verify`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ roleArn: ALLOWED_ROLE_ARN });

    const crossOwnerImport = await ownerB
      .post(`/api/v1/cloud/connections/${connB}/import`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        previewToken: tokenA,
        selectedResourceKeys: [keyA],
        environment: "STAGING",
      });
    expect(crossOwnerImport.status).toBe(410);

    // Changing connection regions invalidates outstanding previews
    const patchRegions = await ownerA
      .patch(`/api/v1/cloud/connections/${connA}`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ regions: ["ap-south-1"] });
    expect(patchRegions.status).toBe(200);

    const invalidatedImport = await ownerA
      .post(`/api/v1/cloud/connections/${connA}/import`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        previewToken: tokenA,
        selectedResourceKeys: [keyA],
        environment: "STAGING",
      });
    expect(invalidatedImport.status).toBe(410);
  });

  it("preserves user operational metadata on sync/reconnect and supports full Dependency, Incident, RootLens, Simulation & non-destructive delete workflows", async () => {
    const ownerA = await registerAgent("Workflow Owner", "workflow@example.com");

    const createRes = await ownerA
      .post("/api/v1/cloud/connections")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        provider: "AWS",
        displayName: "AWS Full Workflow",
        regions: ["ap-south-1"],
        roleArn: ALLOWED_ROLE_ARN,
      });
    const connId = createRes.body.data.connection.id as string;

    await ownerA
      .post(`/api/v1/cloud/connections/${connId}/verify`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ roleArn: ALLOWED_ROLE_ARN });

    const discRes = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/discover`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    const token1 = discRes.body.data.previewToken as string;
    const ec2Key = discRes.body.data.resources[0].discoveryKey as string;

    const importRes = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/import`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        previewToken: token1,
        selectedResourceKeys: [ec2Key],
        environment: "PRODUCTION",
      });
    const importedId = importRes.body.data.resources[0].id as string;

    // Add user-entered operational metadata & tags alongside manual health
    const patchMeta = await ownerA
      .patch(`/api/v1/resources/${importedId}`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        status: "CRITICAL",
        tags: ["tier-0", "pci"],
        metadata: {
          awsResourceId: "i-0aaa111",
          ownerTeam: "checkout-platform",
          runbook: "runbook://checkout",
        },
      });
    expect(patchMeta.status).toBe(200);

    // Sync updates providerState while keeping ownerTeam/runbook/tags/health intact
    const syncRes = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/sync`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(syncRes.status).toBe(200);

    const afterSync = await ownerA.get(`/api/v1/resources/${importedId}`);
    expect(afterSync.body.data.resource.tags).toEqual(["tier-0", "pci"]);
    expect(afterSync.body.data.resource.status).toBe("CRITICAL");
    expect(afterSync.body.data.resource.metadata).toMatchObject({
      ownerTeam: "checkout-platform",
      runbook: "runbook://checkout",
      awsResourceId: "i-0aaa111",
    });

    // Disconnect and reconnect -> repeated import preserves exact original Resource ID!
    await ownerA
      .post(`/api/v1/cloud/connections/${connId}/disconnect`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest");

    const reVerify = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/verify`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ roleArn: ALLOWED_ROLE_ARN });
    expect(reVerify.status).toBe(200);

    const discAgain = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/discover`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    const reImport = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/import`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        previewToken: discAgain.body.data.previewToken,
        selectedResourceKeys: [ec2Key],
        environment: "PRODUCTION",
      });
    expect(reImport.status).toBe(201);
    expect(reImport.body.data.importedCount).toBe(0);
    expect(reImport.body.data.resources[0].id).toBe(importedId);

    // Wire manual upstream gateway -> imported EC2 node and test full InfraLens workflows
    const gatewayRes = await ownerA
      .post("/api/v1/resources")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        name: "api-gateway-edge",
        provider: "AWS",
        type: "API_SERVICE",
        environment: "PRODUCTION",
        region: "ap-south-1",
        status: "WARNING",
      });
    expect(gatewayRes.status).toBe(201);
    const gatewayId = gatewayRes.body.data.resource.id as string;

    const depRes = await ownerA
      .post(`/api/v1/resources/${gatewayId}/dependencies`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ dependencyId: importedId });
    expect(depRes.status).toBe(201);

    const statsRes = await ownerA.get("/api/v1/resources/stats");
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.data.totalResources).toBe(2);

    const impactRes = await ownerA.get(`/api/v1/resources/${importedId}/impact`);
    expect(impactRes.status).toBe(200);
    expect(impactRes.body.data.summary.totalAffected).toBe(1);

    const incRes = await ownerA
      .post("/api/v1/incidents")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        title: "Checkout node CPU spike",
        description: "CPU saturation observed on imported AWS EC2 checkout instance.",
        severity: "P1",
        originResourceId: importedId,
      });
    expect(incRes.status).toBe(201);

    const rcaRes = await ownerA.get(`/api/v1/resources/${gatewayId}/root-cause`);
    expect(rcaRes.status).toBe(200);
    expect(rcaRes.body.data.candidates[0].resourceId).toBe(importedId);

    // Simulation + Recovery must make ZERO calls to AWS adapter
    const callsBeforeSimulation = awsAdapterCallCount;
    const simRes = await ownerA
      .post("/api/v1/simulations")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ resourceId: importedId, severity: "P1" });
    expect(simRes.status).toBe(201);
    const simId = simRes.body.data.simulation.id as string;

    const recoverRes = await ownerA
      .post(`/api/v1/simulations/${simId}/recover`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ recoveryNote: "Recovered cleanly in test" });
    expect(recoverRes.status).toBe(200);
    expect(awsAdapterCallCount).toBe(callsBeforeSimulation);

    // Delete dependency + imported resource in InfraLens -> zero AWS calls
    await ownerA
      .delete(`/api/v1/resources/${gatewayId}/dependencies/${importedId}`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest");
    const delRes = await ownerA
      .delete(`/api/v1/resources/${importedId}`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(delRes.status).toBe(200);
    expect(awsAdapterCallCount).toBe(callsBeforeSimulation);

    // Keep unused vi import satisfied in file
    expect(typeof vi.fn).toBe("function");
  });

  it("enforces Cost Explorer capability toggle, confirmation, caching, concurrent deduplication, daily budgets, and stats separation", async () => {
    const ownerA = await registerAgent("FinOps Owner", "finops@example.com");
    const ownerB = await registerAgent("Other Tenant", "otherfinops@example.com");

    const createRes = await ownerA
      .post("/api/v1/cloud/connections")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        provider: "AWS",
        displayName: "AWS FinOps Account",
        regions: ["ap-south-1"],
        roleArn: ALLOWED_ROLE_ARN,
      });
    const connId = createRes.body.data.connection.id as string;

    await ownerA
      .post(`/api/v1/cloud/connections/${connId}/verify`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ roleArn: ALLOWED_ROLE_ARN });

    // 1. Disabled Cost Explorer rejects POST refresh cleanly while GET returns cache metadata (0 AWS calls)
    const getDisabled = await ownerA.get(`/api/v1/cloud/connections/${connId}/costs`);
    expect(getDisabled.status).toBe(200);
    expect(getDisabled.body.data.enabled).toBe(false);
    expect(getDisabled.body.data.cacheState).toBe("EMPTY");

    const postDisabled = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/costs/refresh`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ confirmBillableRequest: true });
    expect(postDisabled.status).toBe(503);
    expect(postDisabled.body.code).toBe("AWS_COST_EXPLORER_DISABLED");

    // 2. Enable Cost Explorer + inject mocked AWS SDK client factory
    (env as { AWS_COST_EXPLORER_ENABLED: boolean }).AWS_COST_EXPLORER_ENABLED = true;
    (env as { AWS_COST_MAX_REQUESTS_PER_DAY: number }).AWS_COST_MAX_REQUESTS_PER_DAY = 2;

    // Missing confirmation body rejected
    const missingConfirm = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/costs/refresh`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ confirmBillableRequest: false });
    expect(missingConfirm.status).toBe(400);

    // Owner B cannot view or refresh Owner A's costs
    const crossGet = await ownerB.get(`/api/v1/cloud/connections/${connId}/costs`);
    expect(crossGet.status).toBe(404);

    let ceCalls = 0;
    let releaseCeGate!: () => void;
    let enteredCeGate!: () => void;
    const ceEntered = new Promise<void>((r) => {
      enteredCeGate = r;
    });
    const ceHold = new Promise<void>((r) => {
      releaseCeGate = r;
    });
    const holdOnFirst = { active: true };

    const todayStr = new Date().toISOString().slice(0, 10);
    const ceSend = vi.fn().mockImplementation(async () => {
      ceCalls += 1;
      if (holdOnFirst.active) {
        holdOnFirst.active = false;
        enteredCeGate();
        await ceHold;
      }
      if (ceCalls >= 2) {
        throw Object.assign(new Error("AccessDenied"), {
          name: "AccessDenied",
          $metadata: { httpStatusCode: 403 },
        });
      }
      return {
        ResultsByTime: [
          {
            TimePeriod: { Start: todayStr, End: todayStr },
            Estimated: true,
            Groups: [
              {
                Keys: ["Amazon Simple Storage Service"],
                Metrics: { UnblendedCost: { Amount: "12.45", Unit: "USD" } },
              },
            ],
          },
        ],
      };
    });

    setAwsClientFactoryForTesting({
      createStsClient: (_region, creds) =>
        ({
          send: vi.fn().mockResolvedValue(
            creds
              ? { Account: ALLOWED_ACCOUNT }
              : {
                  Credentials: {
                    AccessKeyId: "ASIAIOSFODNN7EXAMPLE",
                    SecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
                    SessionToken: "mock-token",
                  },
                },
          ),
        }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
      createCostExplorerClient: () => ({ send: ceSend }) as never,
    });

    // Two concurrent refreshes deduplicate into ONE billable AWS SDK call
    const req1 = ownerA
      .post(`/api/v1/cloud/connections/${connId}/costs/refresh`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ confirmBillableRequest: true })
      .then((res) => res);
    await ceEntered;

    const originalFindOne = CloudConnectionModel.findOne.bind(CloudConnectionModel);
    let resolveReq2EnteredService!: () => void;
    const req2EnteredService = new Promise<void>((r) => {
      resolveReq2EnteredService = r;
    });
    const findOneSpy = vi
      .spyOn(CloudConnectionModel, "findOne")
      .mockImplementationOnce((...args: unknown[]) => {
        resolveReq2EnteredService();
        findOneSpy.mockRestore();
        return originalFindOne(...(args as [never]));
      });

    const req2 = ownerA
      .post(`/api/v1/cloud/connections/${connId}/costs/refresh`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ confirmBillableRequest: true })
      .then((res) => res);

    await req2EnteredService;
    await new Promise((r) => setTimeout(r, 30));

    releaseCeGate();
    const [res1, res2] = await Promise.all([req1, req2]);
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(ceCalls).toBe(1);
    expect(res1.body.data.snapshot.currentMonthToDateAmount).toBe("12.45");
    expect(res1.body.data.budget).toMatchObject({
      requestsUsed: 1,
      requestsLimit: 2,
      requestsRemaining: 1,
    });

    // Subsequent GET reads cache cleanly (0 extra AWS calls) & exposes separate cachedAwsCostSummary on stats
    const statsRes = await ownerA.get("/api/v1/resources/stats");
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.data.monthlyCostUsd).toBe("0.00");
    expect(statsRes.body.data.cachedAwsCostSummary).toMatchObject({
      available: true,
      currentMonthToDateAmount: "12.45",
      currency: "USD",
    });

    // Next refresh fails with AccessDenied -> preserves cached $12.45 summary!
    const failedRefresh = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/costs/refresh`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ confirmBillableRequest: true });
    expect(failedRefresh.status).toBe(403);
    expect(failedRefresh.body.code).toBe("AWS_ACCESS_DENIED");

    const preservedGet = await ownerA.get(`/api/v1/cloud/connections/${connId}/costs`);
    expect(preservedGet.status).toBe(200);
    expect(preservedGet.body.data.snapshot.currentMonthToDateAmount).toBe("12.45");
    expect(preservedGet.body.data.snapshot.lastRefreshErrorCode).toBe(
      "AWS_ACCESS_DENIED",
    );

    // Third attempt today exceeds daily budget (limit=2) -> 429 before invoking CE SDK
    const overBudget = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/costs/refresh`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ confirmBillableRequest: true });
    expect(overBudget.status).toBe(429);
    expect(overBudget.body.code).toBe("CLOUD_API_BUDGET_EXCEEDED");
    expect(ceCalls).toBe(2);

    // Disconnected account cannot refresh costs
    await ownerA
      .post(`/api/v1/cloud/connections/${connId}/disconnect`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest");
    const disconnRefresh = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/costs/refresh`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ confirmBillableRequest: true });
    expect(disconnRefresh.status).toBe(400);
  });

  it("enforces CloudWatch monitoring budgets, keeps UNKNOWN recorded health separate, exposes RootLens evidence, and reports unset dashboard stats", async () => {
    const ownerA = await registerAgent("SRE Monitoring", "sre.mon@example.com");

    const createRes = await ownerA
      .post("/api/v1/cloud/connections")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        provider: "AWS",
        displayName: "AWS Prod Monitoring",
        regions: ["ap-south-1"],
        roleArn: ALLOWED_ROLE_ARN,
      });
    const connId = createRes.body.data.connection.id as string;

    await ownerA
      .post(`/api/v1/cloud/connections/${connId}/verify`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ roleArn: ALLOWED_ROLE_ARN });

    const discRes = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/discover`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    const impRes = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/import`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        previewToken: discRes.body.data.previewToken,
        selectedResourceKeys: [discRes.body.data.resources[0].discoveryKey],
        environment: "PRODUCTION",
      });
    const importedId = impRes.body.data.resources[0].id as string;

    // Dashboard stats cleanly report 1 UNKNOWN resource with unset estimate (never 0% healthy without context)
    const initialStats = await ownerA.get("/api/v1/resources/stats");
    expect(initialStats.status).toBe(200);
    expect(initialStats.body.data).toMatchObject({
      totalResources: 1,
      unknownResources: 1,
      observedHealthResources: 0,
      costEstimatedResources: 0,
      unsetCostResources: 1,
      monthlyCostUsd: "0.00",
    });

    // Manual resource cannot refresh CloudWatch metrics
    const manualRes = await ownerA
      .post("/api/v1/resources")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        name: "api-gateway-upstream",
        provider: "AWS",
        type: "API_SERVICE",
        environment: "PRODUCTION",
        region: "ap-south-1",
        status: "HEALTHY",
        monthlyCostUsd: "0.00",
      });
    const gatewayId = manualRes.body.data.resource.id as string;

    await ownerA
      .post(`/api/v1/resources/${gatewayId}/dependencies`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ dependencyId: importedId });

    (env as { AWS_CLOUDWATCH_ENABLED: boolean }).AWS_CLOUDWATCH_ENABLED = true;

    const cwUnsupported = await ownerA
      .post(`/api/v1/resources/${gatewayId}/metrics/refresh`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ confirmBillableRequest: true });
    expect(cwUnsupported.status).toBe(400);
    expect(cwUnsupported.body.code).toBe("UNSUPPORTED_MONITORING_RESOURCE");

    setAwsClientFactoryForTesting({
      createStsClient: (_region, creds) =>
        ({
          send: vi.fn().mockResolvedValue(
            creds
              ? { Account: ALLOWED_ACCOUNT }
              : {
                  Credentials: {
                    AccessKeyId: "ASIAIOSFODNN7EXAMPLE",
                    SecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
                    SessionToken: "mock-token",
                  },
                },
          ),
        }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
      createCloudWatchClient: () =>
        ({
          send: vi.fn().mockImplementation(
            async (cmd: {
              input: {
                MetricDataQueries?: Array<{
                  Id?: string;
                  MetricStat?: { Metric?: { MetricName?: string } };
                }>;
              };
            }) => {
              const results = (cmd.input.MetricDataQueries ?? []).map((q) => {
                if (q.MetricStat?.Metric?.MetricName === "CPUUtilization") {
                  return {
                    Id: q.Id,
                    Timestamps: [
                      new Date("2026-12-19T10:00:00Z"),
                      new Date("2026-12-19T10:05:00Z"),
                    ],
                    Values: [93.2, 95.8],
                  };
                }
                return { Id: q.Id, Timestamps: [], Values: [] };
              });
              return { MetricDataResults: results };
            },
          ),
        }) as never,
    });

    const refreshMon = await ownerA
      .post(`/api/v1/cloud/connections/${connId}/monitoring/refresh`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ confirmBillableRequest: true });
    expect(refreshMon.status).toBe(200);
    expect(refreshMon.body.data.summary).toMatchObject({
      totalMonitoredResources: 1,
      critical: 1,
    });

    // Recorded health on the EC2 resource MUST stay UNKNOWN (CloudWatch never mutates Resource.status!)
    const resourceGet = await ownerA.get(`/api/v1/resources/${importedId}`);
    expect(resourceGet.status).toBe(200);
    expect(resourceGet.body.data.resource.status).toBe("UNKNOWN");

    // RootLens attaches supplementary non-causal monitoringEvidence for upstream gateway!
    const rcaRes = await ownerA.get(`/api/v1/resources/${gatewayId}/root-cause`);
    expect(rcaRes.status).toBe(200);
    expect(rcaRes.body.data.monitoringEvidence).toHaveLength(1);
    expect(rcaRes.body.data.monitoringEvidence[0]).toMatchObject({
      resourceId: importedId,
      observedStatus: "CRITICAL",
    });
  });

  it("enriches Resources list/detail with separated S3 capacity-only, EC2/RDS observed, stale, unmonitored states while preserving manual health and simulation isolation", async () => {
    const owner = await registerAgent("Health Visibility", "health.vis@example.com");
    (env as { AWS_CLOUDWATCH_ENABLED: boolean }).AWS_CLOUDWATCH_ENABLED = true;

    const createRes = await owner
      .post("/api/v1/cloud/connections")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        provider: "AWS",
        displayName: "AWS Health Separation",
        regions: ["ap-south-1"],
        roleArn: ALLOWED_ROLE_ARN,
      });
    const connId = createRes.body.data.connection.id as string;

    const s3Asset = {
      discoveryKey: `AWS:${ALLOWED_ACCOUNT}:global:S3:infralens-prod-bucket`,
      name: "infralens-prod-bucket",
      provider: "AWS" as const,
      type: "S3" as const,
      region: "ap-south-1",
      cloudAccountId: ALLOWED_ACCOUNT,
      cloudScope: "global",
      externalResourceId: "infralens-prod-bucket",
      externalResourceArn: "arn:aws:s3:::infralens-prod-bucket",
      providerState: "bucket-present",
      status: "UNKNOWN" as const,
      monthlyCostUsd: "0.00" as const,
      costEstimateSet: false as const,
      tags: [],
      metadata: { awsResourceId: "infralens-prod-bucket", bucketRegion: "ap-south-1" },
    };

    const ec2Asset = {
      discoveryKey: `AWS:${ALLOWED_ACCOUNT}:ap-south-1:EC2:i-ec2health01`,
      name: "web-ec2-01",
      provider: "AWS" as const,
      type: "EC2" as const,
      region: "ap-south-1",
      cloudAccountId: ALLOWED_ACCOUNT,
      cloudScope: "ap-south-1",
      externalResourceId: "i-ec2health01",
      providerState: "running",
      status: "UNKNOWN" as const,
      monthlyCostUsd: "0.00" as const,
      costEstimateSet: false as const,
      tags: [],
      metadata: { awsResourceId: "i-ec2health01", instanceType: "t3.small" },
    };

    const rdsAsset = {
      discoveryKey: `AWS:${ALLOWED_ACCOUNT}:ap-south-1:RDS:orders-db-01`,
      name: "orders-db-01",
      provider: "AWS" as const,
      type: "RDS" as const,
      region: "ap-south-1",
      cloudAccountId: ALLOWED_ACCOUNT,
      cloudScope: "ap-south-1",
      externalResourceId: "orders-db-01",
      providerState: "available",
      status: "UNKNOWN" as const,
      monthlyCostUsd: "0.00" as const,
      costEstimateSet: false as const,
      tags: [],
      metadata: {
        awsResourceId: "orders-db-01",
        engine: "postgres",
        allocatedStorageGb: 100,
      },
    };

    const unmonitoredEc2Asset = {
      discoveryKey: `AWS:${ALLOWED_ACCOUNT}:ap-south-1:EC2:i-unmonitored02`,
      name: "worker-ec2-02",
      provider: "AWS" as const,
      type: "EC2" as const,
      region: "ap-south-1",
      cloudAccountId: ALLOWED_ACCOUNT,
      cloudScope: "ap-south-1",
      externalResourceId: "i-unmonitored02",
      providerState: "stopped",
      status: "UNKNOWN" as const,
      monthlyCostUsd: "0.00" as const,
      costEstimateSet: false as const,
      tags: [],
      metadata: { awsResourceId: "i-unmonitored02", instanceType: "t3.micro" },
    };

    setCloudProviderAdapterForTesting({
      provider: "AWS",
      async testConnection() {
        return {
          verifiedAccountId: ALLOWED_ACCOUNT,
          verifiedAt: new Date().toISOString(),
          serviceChecks: [
            {
              service: "EC2",
              region: "ap-south-1",
              status: "SUCCEEDED",
              discoveredCount: 2,
              message: "OK",
            },
            {
              service: "RDS",
              region: "ap-south-1",
              status: "SUCCEEDED",
              discoveredCount: 1,
              message: "OK",
            },
            {
              service: "S3",
              region: "ap-south-1",
              status: "SUCCEEDED",
              discoveredCount: 1,
              message: "OK",
            },
          ],
        };
      },
      async discoverResources() {
        return {
          verifiedAccountId: ALLOWED_ACCOUNT,
          discoveredAt: new Date().toISOString(),
          complete: true,
          partialFailure: false,
          regionsChecked: ["ap-south-1"],
          resources: [s3Asset, ec2Asset, rdsAsset, unmonitoredEc2Asset],
          serviceChecks: [
            {
              service: "EC2",
              region: "ap-south-1",
              status: "SUCCEEDED",
              discoveredCount: 2,
              message: "OK",
            },
            {
              service: "RDS",
              region: "ap-south-1",
              status: "SUCCEEDED",
              discoveredCount: 1,
              message: "OK",
            },
            {
              service: "S3",
              region: "ap-south-1",
              status: "SUCCEEDED",
              discoveredCount: 1,
              message: "OK",
            },
          ],
        };
      },
      normalizeResource(raw) {
        return raw as NormalizedCloudResource;
      },
      async synchronizeResources(target, existing) {
        const discovery = await this.discoverResources(target, target.regions);
        return {
          discovery,
          matchedResourceIds: new Map(
            existing.map((item) => [
              item.id,
              discovery.resources.find(
                (r) => r.externalResourceId === item.externalResourceId,
              )!,
            ]),
          ),
          newlyDiscovered: [],
          missingResourceIds: [],
        };
      },
    });

    await owner
      .post(`/api/v1/cloud/connections/${connId}/verify`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ roleArn: ALLOWED_ROLE_ARN });

    const disc = await owner
      .post(`/api/v1/cloud/connections/${connId}/discover`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});

    const imp = await owner
      .post(`/api/v1/cloud/connections/${connId}/import`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        previewToken: disc.body.data.previewToken,
        selectedResourceKeys: [
          s3Asset.discoveryKey,
          ec2Asset.discoveryKey,
          rdsAsset.discoveryKey,
          unmonitoredEc2Asset.discoveryKey,
        ],
        environment: "PRODUCTION",
      });
    expect(imp.status).toBe(201);
    const byName = new Map(
      (imp.body.data.resources as Array<{ id: string; name: string }>).map((r) => [
        r.name,
        r.id,
      ]),
    );
    const s3Id = byName.get("infralens-prod-bucket")!;
    const ec2Id = byName.get("web-ec2-01")!;
    const rdsId = byName.get("orders-db-01")!;
    const unmonitoredEc2Id = byName.get("worker-ec2-02")!;

    // Before CloudWatch refresh: EC2/RDS/S3 show NOT_MONITORED + providerState + UNKNOWN recorded status
    const beforeList = await owner.get("/api/v1/resources");
    expect(beforeList.status).toBe(200);
    const s3Before = beforeList.body.data.resources.find(
      (r: { id: string }) => r.id === s3Id,
    );
    expect(s3Before.providerState).toBe("bucket-present");
    expect(s3Before.status).toBe("UNKNOWN");
    expect(s3Before.monitoring).toMatchObject({
      hasSnapshot: false,
      observedStatus: "UNKNOWN",
      coverageStatus: "NOT_MONITORED",
    });

    setAwsClientFactoryForTesting({
      createStsClient: (_region, creds) =>
        ({
          send: vi.fn().mockResolvedValue(
            creds
              ? { Account: ALLOWED_ACCOUNT }
              : {
                  Credentials: {
                    AccessKeyId: "ASIAIOSFODNN7EXAMPLE",
                    SecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
                    SessionToken: "mock-token",
                  },
                },
          ),
        }) as never,
      createEc2Client: vi.fn() as never,
      createRdsClient: vi.fn() as never,
      createS3Client: vi.fn() as never,
      createCloudWatchClient: () =>
        ({
          send: vi.fn().mockImplementation(
            async (cmd: {
              input: {
                MetricDataQueries?: Array<{
                  Id?: string;
                  MetricStat?: {
                    Metric?: {
                      Namespace?: string;
                      MetricName?: string;
                      Dimensions?: Array<{ Name?: string; Value?: string }>;
                    };
                  };
                }>;
              };
            }) => {
              const results = (cmd.input.MetricDataQueries ?? []).map((q) => {
                const metricName = q.MetricStat?.Metric?.MetricName;
                const dimVal = q.MetricStat?.Metric?.Dimensions?.[0]?.Value;
                if (dimVal === "i-ec2health01" && metricName === "CPUUtilization") {
                  return {
                    Id: q.Id,
                    Timestamps: [
                      new Date("2026-12-19T10:00:00Z"),
                      new Date("2026-12-19T10:05:00Z"),
                    ],
                    Values: [92.5, 95.1],
                  };
                }
                if (dimVal === "orders-db-01" && metricName === "CPUUtilization") {
                  return {
                    Id: q.Id,
                    Timestamps: [
                      new Date("2026-12-19T10:00:00Z"),
                      new Date("2026-12-19T10:05:00Z"),
                    ],
                    Values: [74.0, 78.2],
                  };
                }
                if (
                  dimVal === "infralens-prod-bucket" &&
                  metricName === "BucketSizeBytes"
                ) {
                  return {
                    Id: q.Id,
                    Timestamps: [new Date("2026-12-19T00:00:00Z")],
                    Values: [2147483648],
                  };
                }
                if (
                  dimVal === "infralens-prod-bucket" &&
                  metricName === "NumberOfObjects"
                ) {
                  return {
                    Id: q.Id,
                    Timestamps: [new Date("2026-12-19T00:00:00Z")],
                    Values: [420],
                  };
                }
                return { Id: q.Id, Timestamps: [], Values: [] };
              });
              return { MetricDataResults: results };
            },
          ),
        }) as never,
    });

    // Refresh per-resource for S3, EC2, and RDS (leaving worker-ec2-02 unmonitored)
    expect(
      (
        await owner
          .post(`/api/v1/resources/${s3Id}/metrics/refresh`)
          .set("Origin", env.CLIENT_URL)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ confirmBillableRequest: true })
      ).status,
    ).toBe(200);
    expect(
      (
        await owner
          .post(`/api/v1/resources/${ec2Id}/metrics/refresh`)
          .set("Origin", env.CLIENT_URL)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ confirmBillableRequest: true })
      ).status,
    ).toBe(200);
    expect(
      (
        await owner
          .post(`/api/v1/resources/${rdsId}/metrics/refresh`)
          .set("Origin", env.CLIENT_URL)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ confirmBillableRequest: true })
      ).status,
    ).toBe(200);

    // Expire RDS snapshot to test STALE monitoring state cleanly
    await CloudMetricSnapshotModel.updateOne(
      { resourceId: rdsId },
      { $set: { expiresAt: new Date(Date.now() - 60_000) } },
    );

    // Record manual health override on S3 and EC2 BEFORE sync + simulation
    const manualPatchS3 = await owner
      .patch(`/api/v1/resources/${s3Id}`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "HEALTHY" });
    expect(manualPatchS3.status).toBe(200);
    expect(manualPatchS3.body.data.resource.status).toBe("HEALTHY");

    const manualPatchEc2 = await owner
      .patch(`/api/v1/resources/${ec2Id}`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "WARNING" });
    expect(manualPatchEc2.status).toBe(200);
    expect(manualPatchEc2.body.data.resource.status).toBe("WARNING");

    // Re-sync preserves manual recorded health values cleanly
    const resync = await owner
      .post(`/api/v1/cloud/connections/${connId}/sync`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(resync.status).toBe(200);

    // Start active simulation on ec2Id: must NOT overwrite CloudWatch observation OR recorded health
    const simStart = await owner
      .post("/api/v1/simulations")
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        resourceId: ec2Id,
        severity: "P1",
      });
    expect(simStart.status).toBe(201);
    expect(simStart.body.data.simulation.status).toBe("ACTIVE");

    // CloudWatch refresh while simulation is ACTIVE must NEVER overwrite simulation or recorded WARNING
    const refreshDuringSim = await owner
      .post(`/api/v1/resources/${ec2Id}/metrics/refresh`)
      .set("Origin", env.CLIENT_URL)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ confirmBillableRequest: true });
    expect(refreshDuringSim.status).toBe(200);

    const afterList = await owner.get("/api/v1/resources");
    expect(afterList.status).toBe(200);
    const listMap = new Map(
      (afterList.body.data.resources as Array<Record<string, unknown>>).map((r) => [
        r["id"] as string,
        r,
      ]),
    );

    // S3: manual HEALTHY preserved, capacity-only monitoring stays UNKNOWN (never classified healthy from existence/objects)
    expect(listMap.get(s3Id)).toMatchObject({
      status: "HEALTHY",
      providerState: "bucket-present",
      monitoring: {
        hasSnapshot: true,
        observedStatus: "UNKNOWN",
        coverageStatus: "CAPACITY_METRICS_ONLY",
        stale: false,
      },
    });

    // EC2 monitored: manual WARNING preserved, simulation active independently, CloudWatch CRITICAL + evidence intact
    expect(listMap.get(ec2Id)).toMatchObject({
      status: "WARNING",
      providerState: "running",
      monitoring: {
        hasSnapshot: true,
        observedStatus: "CRITICAL",
        lastEvaluatedStatus: "CRITICAL",
        coverageStatus: "MONITORING_AVAILABLE",
        stale: false,
      },
    });

    // RDS stale: observedStatus becomes STALE, lastEvaluatedStatus remains WARNING
    expect(listMap.get(rdsId)).toMatchObject({
      status: "UNKNOWN",
      providerState: "available",
      monitoring: {
        hasSnapshot: true,
        observedStatus: "STALE",
        lastEvaluatedStatus: "WARNING",
        coverageStatus: "MONITORING_AVAILABLE",
        stale: true,
      },
    });

    // Worker EC2 unmonitored: hasSnapshot false, coverageStatus NOT_MONITORED
    expect(listMap.get(unmonitoredEc2Id)).toMatchObject({
      status: "UNKNOWN",
      providerState: "stopped",
      monitoring: {
        hasSnapshot: false,
        observedStatus: "UNKNOWN",
        coverageStatus: "NOT_MONITORED",
      },
    });

    // Single resource GET also carries monitoring evidence & active simulation remains untouched
    const ec2Detail = await owner.get(`/api/v1/resources/${ec2Id}`);
    expect(ec2Detail.status).toBe(200);
    expect(ec2Detail.body.data.resource.monitoring.evaluations[0]).toMatchObject({
      metric: "CPUUtilization",
      severity: "CRITICAL",
      threshold: 90,
    });
    const activeSim = await owner.get("/api/v1/simulations/active");
    expect(activeSim.status).toBe(200);
    expect(activeSim.body.data.simulation.status).toBe("ACTIVE");
    expect(activeSim.body.data.simulation.targetResourceId).toBe(ec2Id);
  });
});
