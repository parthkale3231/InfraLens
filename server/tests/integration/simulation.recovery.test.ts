import { MAX_INCIDENT_TIMELINE_EVENTS } from "@infralens/shared";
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

const SIM_REC_TEST_DB = "infralens_simulation_recovery_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#SimRecPass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run simulation recovery tests against SRV/Atlas URI");
  }

  const parsed = new URL(uri);
  if (parsed.protocol !== "mongodb:" || !LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(`Refusing non-local MongoDB host: ${parsed.hostname}`);
  }
}

async function registerAgent(
  name: string,
  email: string,
): Promise<{ agent: ReturnType<typeof request.agent>; userId: string }> {
  const agent = request.agent(app);
  const res = await agent
    .post("/api/v1/auth/register")
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({ name, email, password: TEST_PASSWORD });

  expect(res.status).toBe(201);
  return { agent, userId: res.body.data.user.id as string };
}

async function createResource(
  agent: ReturnType<typeof request.agent>,
  name: string,
  status: "HEALTHY" | "WARNING" | "CRITICAL" | "UNKNOWN" = "HEALTHY",
): Promise<string> {
  const res = await agent
    .post("/api/v1/resources")
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({
      name,
      provider: "AWS",
      type: "API_SERVICE",
      environment: "PRODUCTION",
      region: "us-east-1",
      status,
      monthlyCostUsd: "50.00",
    });

  expect(res.status).toBe(201);
  return res.body.data.resource.id as string;
}

describe("Failure Simulation recovery, concurrency, history, and timeline edge cases", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: SIM_REC_TEST_DB });
  }, 120_000);

  beforeEach(async () => {
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected() && mongoUri) {
      await connectDatabase({ uri: mongoUri, dbName: SIM_REC_TEST_DB });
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

  it("recovers active simulations atomically, preserves newer recorded health edits, keeps history, and blocks duplicate recovery", async () => {
    const { agent } = await registerAgent("Recovery Owner", "rec@example.com");
    const { agent: userB } = await registerAgent("Other Owner", "rec-b@example.com");

    const dbId = await createResource(agent, "orders-db", "HEALTHY");
    const apiId = await createResource(agent, "payment-api", "HEALTHY");

    await agent
      .post(`/api/v1/resources/${apiId}/dependencies`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ dependencyId: dbId });

    const startRes = await agent
      .post("/api/v1/simulations")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ resourceId: dbId, severity: "P1" });
    expect(startRes.status).toBe(201);
    const simId = startRes.body.data.simulation.id as string;

    // User changes recorded health during simulation and modifies topology (removes edge & deletes impacted node).
    await agent
      .patch(`/api/v1/resources/${dbId}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "WARNING" });
    await agent
      .delete(`/api/v1/resources/${apiId}/dependencies/${dbId}`)
      .set("X-Requested-With", "XMLHttpRequest");
    await agent
      .delete(`/api/v1/resources/${apiId}`)
      .set("X-Requested-With", "XMLHttpRequest");

    // Foreign recovery attempt rejected with 404.
    const foreignRec = await userB
      .post(`/api/v1/simulations/${simId}/recover`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ recoveryNote: "Unauthorized attempt" });
    expect(foreignRec.status).toBe(404);
    expect(foreignRec.body.code).toBe("SIMULATION_NOT_FOUND");

    // Concurrent recovery attempts -> one wins (200), one returns 409 SIMULATION_ALREADY_RECOVERED.
    const [r1, r2] = await Promise.all([
      agent
        .post(`/api/v1/simulations/${simId}/recover`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ recoveryNote: "  Simulated database availability restored.  " }),
      agent
        .post(`/api/v1/simulations/${simId}/recover`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ recoveryNote: "Second recovery attempt." }),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const winner = r1.status === 200 ? r1 : r2;
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.body.code).toBe("SIMULATION_ALREADY_RECOVERED");

    expect(winner.body.data).toMatchObject({
      overlay: null,
      incidentStatus: "OPEN",
      incidentRemainsOpen: true,
      timelineNoteAppended: true,
      simulation: {
        id: simId,
        status: "RECOVERED",
        recoveryNote:
          winner === r1
            ? "Simulated database availability restored."
            : "Second recovery attempt.",
      },
    });
    expect(winner.body.data.simulation.durationMs).toBeGreaterThanOrEqual(0);
    expect(winner.body.data.simulation.recoveredAt).toEqual(expect.any(String));

    // Active simulation overlay is cleared; recorded DB status updated during simulation survives!
    expect((await agent.get("/api/v1/simulations/active")).body.data).toEqual({
      simulation: null,
      overlay: null,
    });
    const dbAfter = await ResourceModel.findById(dbId).lean();
    expect(dbAfter?.status).toBe("WARNING");

    // Simulation history and frozen snapshot remain preserved; target can now be deleted cleanly.
    const history = await agent.get("/api/v1/simulations").query({ status: "RECOVERED" });
    expect(history.status).toBe(200);
    expect(history.body.data.simulations).toHaveLength(1);

    const detail = await agent.get(`/api/v1/simulations/${simId.toUpperCase()}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.overlay).toBeNull();
    expect(detail.body.data.impactSnapshot.affectedResources).toHaveLength(1);

    // Associate incident can now be resolved explicitly through normal incident workflow,
    // and target resource can be deleted post-recovery.
    expect(
      (
        await agent
          .delete(`/api/v1/resources/${dbId}`)
          .set("X-Requested-With", "XMLHttpRequest")
      ).status,
    ).toBe(200);

    // Subsequent duplicate recovery remains 409.
    const thirdRecover = await agent
      .post(`/api/v1/simulations/${simId}/recover`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ recoveryNote: "Duplicate call" });
    expect(thirdRecover.status).toBe(409);
    expect(thirdRecover.body.code).toBe("SIMULATION_ALREADY_RECOVERED");
  });

  it("always allows simulation recovery even when the associated incident timeline reached reserved capacity", async () => {
    const { agent, userId } = await registerAgent("Capacity Owner", "simcap@example.com");
    const dbId = await createResource(agent, "cap-db", "HEALTHY");

    const startRes = await agent
      .post("/api/v1/simulations")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ resourceId: dbId });
    expect(startRes.status).toBe(201);
    const simId = startRes.body.data.simulation.id as string;

    // Move simulation incident to INVESTIGATING and fill timeline to 198 (2 reserved lifecycle slots).
    await agent
      .patch(`/api/v1/incidents/${simId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING" });

    const fillerEvents = Array.from(
      { length: MAX_INCIDENT_TIMELINE_EVENTS - 4 },
      (_, idx) => ({
        id: new mongoose.Types.ObjectId().toString(),
        type: "NOTE_ADDED" as const,
        timestamp: new Date(Date.now() + idx),
        actorId: new mongoose.Types.ObjectId(userId),
        message: `Diagnostic log ${idx + 1}`,
      }),
    );
    await IncidentModel.updateOne(
      { _id: simId },
      { $push: { timeline: { $each: fillerEvents } } },
    );

    // Recovering must still succeed without touching reserved MITIGATED/RESOLVED slots!
    const recoverRes = await agent
      .post(`/api/v1/simulations/${simId}/recover`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ recoveryNote: "Recovered cleanly at full note capacity." });
    expect(recoverRes.status).toBe(200);
    expect(recoverRes.body.data.simulation.status).toBe("RECOVERED");
    expect(recoverRes.body.data.timelineNoteAppended).toBe(false);

    // Incident still completes MITIGATED -> RESOLVED cleanly via reserved capacity!
    expect(
      (
        await agent
          .patch(`/api/v1/incidents/${simId}/status`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ status: "MITIGATED" })
      ).status,
    ).toBe(200);
    expect(
      (
        await agent
          .patch(`/api/v1/incidents/${simId}/status`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({
            status: "RESOLVED",
            resolutionSummary: "Simulation incident closed after recovery.",
          })
      ).status,
    ).toBe(200);
  });
});
