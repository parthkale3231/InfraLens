import { MAX_INCIDENT_TIMELINE_EVENTS } from "@infralens/shared";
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
import { CounterModel } from "../../src/models/counter.model.js";
import { IncidentModel } from "../../src/models/incident.model.js";
import { ResourceModel } from "../../src/models/resource.model.js";
import { UserModel } from "../../src/models/user.model.js";
import { bindShutdownStateChecker } from "../../src/services/lifecycle.service.js";

const TIMELINE_TEST_DB = "infralens_incident_timeline_test";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const TEST_PASSWORD = "InfraLens#TimelinePass2026!";

function assertSafeLocalMongoUri(uri: string): void {
  if (uri.startsWith("mongodb+srv://")) {
    throw new Error("Refusing to run timeline tests against SRV/Atlas URI");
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

async function createResourceAndIncident(
  agent: ReturnType<typeof request.agent>,
  emailSuffix: string,
): Promise<{ incidentId: string; resourceId: string; actorId: string }> {
  const resCreate = await agent
    .post("/api/v1/resources")
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({
      name: `db-${emailSuffix}`,
      provider: "AWS",
      type: "RDS",
      environment: "PRODUCTION",
      region: "us-east-1",
      status: "HEALTHY",
      monthlyCostUsd: "90.00",
    });

  expect(resCreate.status).toBe(201);
  const resourceId = resCreate.body.data.resource.id as string;

  const incCreate = await agent
    .post("/api/v1/incidents")
    .set("Origin", env.CLIENT_URL)
    .set("X-Requested-With", "XMLHttpRequest")
    .send({
      title: `Database incident ${emailSuffix}`,
      description: "Orders database connections failing on primary host.",
      severity: "P1",
      originResourceId: resourceId,
    });

  expect(incCreate.status).toBe(201);
  const incidentId = incCreate.body.data.incident.id as string;
  const actorId = incCreate.body.data.incident.timeline[0].actorId as string;

  return { incidentId, resourceId, actorId };
}

describe("Incident lifecycle transitions and append-only timeline API integration", () => {
  let mongod: MongoMemoryServer | null = null;
  let mongoUri = "";

  beforeAll(async () => {
    bindShutdownStateChecker(() => false);
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
    assertSafeLocalMongoUri(mongoUri);
    await connectDatabase({ uri: mongoUri, dbName: TIMELINE_TEST_DB });
  }, 120_000);

  beforeEach(async () => {
    vi.restoreAllMocks();
    bindShutdownStateChecker(() => false);
    if (!isDatabaseConnected() && mongoUri) {
      await connectDatabase({ uri: mongoUri, dbName: TIMELINE_TEST_DB });
    }

    await Promise.all([
      IncidentModel.deleteMany({}),
      CounterModel.deleteMany({}),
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

  it("executes full lifecycle (OPEN -> INVESTIGATING -> MITIGATED -> RESOLVED -> REOPENED -> RESOLVED) with timestamp, reopen, note, and timeline invariants", async () => {
    const userA = await registerAgent("Lifecycle Engineer", "lifecycle@example.com");
    const { incidentId, actorId } = await createResourceAndIncident(userA, "full");

    const initialRes = await userA.get(`/api/v1/incidents/${incidentId}`);
    const originalOpenedAt = initialRes.body.data.incident.openedAt as string;

    // 1. Add initial note and start investigation.
    const note1 = await userA
      .post(`/api/v1/incidents/${incidentId}/notes`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ message: "Database network connectivity is under investigation." });
    expect(note1.status).toBe(201);
    expect(note1.body.data.event.type).toBe("NOTE_ADDED");
    expect(note1.body.data.event.actorId).toBe(actorId);

    const inv = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING" });
    expect(inv.status).toBe(200);
    expect(inv.body.data.incident.status).toBe("INVESTIGATING");
    expect(inv.body.data.incident.investigationStartedAt).toEqual(expect.any(String));

    // 2. Mitigate.
    const mit = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "MITIGATED" });
    expect(mit.status).toBe(200);
    expect(mit.body.data.incident.status).toBe("MITIGATED");
    expect(mit.body.data.incident.mitigatedAt).toEqual(expect.any(String));

    // 3. Resolve.
    const resolved = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        status: "RESOLVED",
        resolutionSummary:
          "Database connectivity was restored and application health checks passed.",
      });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data.incident.status).toBe("RESOLVED");
    expect(resolved.body.data.incident.resolvedAt).toEqual(expect.any(String));
    expect(resolved.body.data.incident.resolutionSummary).toBe(
      "Database connectivity was restored and application health checks passed.",
    );

    // 4. Reopen (RESOLVED -> INVESTIGATING) clears current resolvedAt & mitigatedAt,
    // increments reopenedCount, sets new investigationStartedAt, and preserves history & openedAt.
    const reopened = await userA
      .patch(`/api/v1/incidents/${incidentId.toUpperCase()}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        status: "INVESTIGATING",
        reason: "Database connectivity failed again.",
      });
    expect(reopened.status).toBe(200);
    const reopenedBody = reopened.body.data.incident;
    expect(reopenedBody.status).toBe("INVESTIGATING");
    expect(reopenedBody.reopenedCount).toBe(1);
    expect(reopenedBody.openedAt).toBe(originalOpenedAt);
    expect(reopenedBody.resolvedAt).toBeUndefined();
    expect(reopenedBody.mitigatedAt).toBeUndefined();
    expect(reopenedBody.resolutionSummary).toBeUndefined();
    expect(reopenedBody.investigationStartedAt).toEqual(expect.any(String));

    // 5. Mitigate and re-resolve again.
    expect(
      (
        await userA
          .patch(`/api/v1/incidents/${incidentId}/status`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ status: "MITIGATED" })
      ).status,
    ).toBe(200);
    expect(
      (
        await userA
          .patch(`/api/v1/incidents/${incidentId}/status`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({
            status: "RESOLVED",
            resolutionSummary:
              "Failed subnet route replaced and multi-AZ failover verified.",
          })
      ).status,
    ).toBe(200);

    // 6. Retrieve full timeline chronologically and verify all 8 events remain intact.
    const timelineRes = await userA.get(
      `/api/v1/incidents/${incidentId.toUpperCase()}/timeline`,
    );
    expect(timelineRes.status).toBe(200);
    const events = timelineRes.body.data.timeline as Array<{
      id: string;
      type: string;
      timestamp: string;
      actorId: string;
      message: string;
      previousStatus?: string;
      newStatus?: string;
    }>;

    expect(events.map((e) => e.type)).toEqual([
      "INCIDENT_CREATED",
      "NOTE_ADDED",
      "INVESTIGATION_STARTED",
      "INCIDENT_MITIGATED",
      "INCIDENT_RESOLVED",
      "INCIDENT_REOPENED",
      "INCIDENT_MITIGATED",
      "INCIDENT_RESOLVED",
    ]);

    // Prior resolution summary remains preserved in the timeline even after reopen.
    expect(events[4]?.message).toContain(
      "Database connectivity was restored and application health checks passed.",
    );
    expect(events[5]?.message).toContain("Database connectivity failed again.");

    for (let i = 1; i < events.length; i += 1) {
      const prevTime = new Date(events[i - 1]!.timestamp).getTime();
      const currTime = new Date(events[i]!.timestamp).getTime();
      expect(currTime).toBeGreaterThanOrEqual(prevTime);
    }

    // Hard deletion must not exist.
    const deleteAttempt = await userA
      .delete(`/api/v1/incidents/${incidentId}`)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(deleteAttempt.status).toBe(404);
    expect(deleteAttempt.body.code).toBe("ROUTE_NOT_FOUND");
  });

  it("rejects invalid transitions, duplicate transitions, missing resolution summaries, and missing reopen reasons", async () => {
    const userA = await registerAgent("Rules Engineer", "rules@example.com");
    const { incidentId } = await createResourceAndIncident(userA, "rules");

    // Invalid jump OPEN -> RESOLVED returns 409 INVALID_STATUS_TRANSITION.
    const invalidJump = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        status: "RESOLVED",
        resolutionSummary: "Skipping steps should be rejected as invalid transition.",
      });
    expect(invalidJump.status).toBe(409);
    expect(invalidJump.body.code).toBe("INVALID_STATUS_TRANSITION");

    // Duplicate unchanged status OPEN -> OPEN returns 409.
    const duplicateOpen = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "OPEN" });
    expect(duplicateOpen.status).toBe(409);
    expect(duplicateOpen.body.code).toBe("INVALID_STATUS_TRANSITION");

    // Move OPEN -> INVESTIGATING -> MITIGATED.
    await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING" });
    await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "MITIGATED" });

    // Resolving without resolutionSummary returns 400.
    const resolveNoSummary = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "RESOLVED" });
    expect(resolveNoSummary.status).toBe(400);
    expect(resolveNoSummary.body.code).toBe("RESOLUTION_SUMMARY_REQUIRED");

    // Valid resolve.
    const resolved = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        status: "RESOLVED",
        resolutionSummary: "Connection pool reset resolved database stall.",
      });
    expect(resolved.status).toBe(200);

    // Reopening without reason returns 400 REOPEN_REASON_REQUIRED.
    const reopenNoReason = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING" });
    expect(reopenNoReason.status).toBe(400);
    expect(reopenNoReason.body.code).toBe("REOPEN_REASON_REQUIRED");
  });

  it("enforces cross-user isolation for incident notes, status updates, and timelines", async () => {
    const userA = await registerAgent("Tenant A", "t-a-tl@example.com");
    const userB = await registerAgent("Tenant B", "t-b-tl@example.com");
    const { incidentId } = await createResourceAndIncident(userA, "iso");

    const foreignTimeline = await userB.get(`/api/v1/incidents/${incidentId}/timeline`);
    expect(foreignTimeline.status).toBe(404);
    expect(foreignTimeline.body.code).toBe("INCIDENT_NOT_FOUND");

    const foreignStatus = await userB
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING" });
    expect(foreignStatus.status).toBe(404);
    expect(foreignStatus.body.code).toBe("INCIDENT_NOT_FOUND");

    const foreignNote = await userB
      .post(`/api/v1/incidents/${incidentId}/notes`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ message: "Cross-tenant unauthorized note attempt." });
    expect(foreignNote.status).toBe(404);
    expect(foreignNote.body.code).toBe("INCIDENT_NOT_FOUND");

    const persisted = await IncidentModel.findById(incidentId).lean();
    expect(persisted?.status).toBe("OPEN");
    expect(persisted?.timeline).toHaveLength(1);
  });

  it("prevents stale concurrent status transitions from duplicating timeline events", async () => {
    const userA = await registerAgent("Concurrency Owner", "occ@example.com");
    const { incidentId } = await createResourceAndIncident(userA, "occ");

    const startRes = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING" });
    expect(startRes.status).toBe(200);

    // Simulate two concurrent engineers both trying to transition INVESTIGATING -> MITIGATED.
    const [first, second] = await Promise.all([
      userA
        .patch(`/api/v1/incidents/${incidentId}/status`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ status: "MITIGATED" }),
      userA
        .patch(`/api/v1/incidents/${incidentId}/status`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ status: "MITIGATED" }),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 409]);

    const persisted = await IncidentModel.findById(incidentId).lean();
    expect(persisted?.status).toBe("MITIGATED");
    expect(
      persisted?.timeline.filter((event) => event.type === "INCIDENT_MITIGATED"),
    ).toHaveLength(1);
    // Simultaneous duplicate resolve requests race safely under optimistic concurrency control.
    const mitRes = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        status: "RESOLVED",
        resolutionSummary: "Resolved via connection failover.",
      });
    expect(mitRes.status).toBe(200);

    // Simultaneous reopen requests race safely without double-incrementing reopenedCount.
    const [reopen1, reopen2] = await Promise.all([
      userA
        .patch(`/api/v1/incidents/${incidentId}/status`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ status: "INVESTIGATING", reason: "Race reopen 1" }),
      userA
        .patch(`/api/v1/incidents/${incidentId}/status`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ status: "INVESTIGATING", reason: "Race reopen 2" }),
    ]);

    expect([reopen1.status, reopen2.status].sort()).toEqual([200, 409]);

    const afterRaceReopen = await IncidentModel.findById(incidentId).lean();
    expect(afterRaceReopen?.status).toBe("INVESTIGATING");
    expect(afterRaceReopen?.reopenedCount).toBe(1);
    expect(
      afterRaceReopen?.timeline.filter((event) => event.type === "INCIDENT_REOPENED"),
    ).toHaveLength(1);

    // Simultaneous resolution attempts while MITIGATED -> only one wins.
    expect(
      (
        await userA
          .patch(`/api/v1/incidents/${incidentId}/status`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ status: "MITIGATED" })
      ).status,
    ).toBe(200);

    const [resolve1, resolve2] = await Promise.all([
      userA
        .patch(`/api/v1/incidents/${incidentId}/status`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ status: "RESOLVED", resolutionSummary: "First concurrent resolution." }),
      userA
        .patch(`/api/v1/incidents/${incidentId}/status`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ status: "RESOLVED", resolutionSummary: "Second concurrent resolution." }),
    ]);

    expect([resolve1.status, resolve2.status].sort()).toEqual([200, 409]);
    const afterResolveRace = await IncidentModel.findById(incidentId).lean();
    expect(afterResolveRace?.status).toBe("RESOLVED");
    expect(
      afterResolveRace?.timeline.filter((event) => event.type === "INCIDENT_RESOLVED"),
    ).toHaveLength(2);
  });

  it("rejects stale concurrent transition across a full reopen cycle (ABA reopenedCount guard)", async () => {
    const userA = await registerAgent("ABA Owner", "aba@example.com");
    const { incidentId } = await createResourceAndIncident(userA, "aba");

    await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING" });

    // Simulate a stale initial read returning { status: "INVESTIGATING", reopenedCount: 0 }
    // right as the incident completes MITIGATED -> RESOLVED -> INVESTIGATING (reopenedCount: 1).
    const originalFindOne = IncidentModel.findOne.bind(IncidentModel);
    let selectCalls = 0;
    const spy = vi.spyOn(IncidentModel, "findOne").mockImplementation(((
      ...args: Parameters<typeof originalFindOne>
    ) => {
      const query = originalFindOne(...args);
      const originalSelect = query.select.bind(query);
      query.select = ((...selectArgs: Parameters<typeof originalSelect>) => {
        const selected = originalSelect(...selectArgs);
        selectCalls += 1;
        if (selectCalls === 1) {
          const originalLean = selected.lean.bind(selected);
          selected.lean = (async () => {
            const staleDoc = await originalLean();
            await IncidentModel.updateOne(
              { _id: incidentId },
              { $set: { reopenedCount: 1 } },
            );
            return staleDoc;
          }) as typeof selected.lean;
        }
        return selected;
      }) as typeof query.select;
      return query;
    }) as typeof IncidentModel.findOne);

    const staleAttempt = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "MITIGATED" });

    spy.mockRestore();

    expect(staleAttempt.status).toBe(409);
    expect(staleAttempt.body.code).toBe("CONCURRENT_STATUS_TRANSITION");
    const persisted = await IncidentModel.findById(incidentId).lean();
    expect(persisted?.status).toBe("INVESTIGATING");
    expect(persisted?.timeline).toHaveLength(2);
  });

  it("reserves lifecycle capacity so notes approaching limit cannot wedge MITIGATED or RESOLVED transitions", async () => {
    const userA = await registerAgent("Reserve Owner", "reserve@example.com");
    const { incidentId, actorId } = await createResourceAndIncident(userA, "reserve");

    await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING" });

    // Fill timeline from 2 events up to MAX - 3 = 197 events while INVESTIGATING (needs 2 reserved slots).
    const fillerEvents = Array.from(
      { length: MAX_INCIDENT_TIMELINE_EVENTS - 5 },
      (_, idx) => ({
        id: new mongoose.Types.ObjectId().toString(),
        type: "NOTE_ADDED" as const,
        timestamp: new Date(Date.now() + idx),
        actorId: new mongoose.Types.ObjectId(actorId),
        message: `Investigation log entry ${idx + 1}`,
      }),
    );
    await IncidentModel.updateOne(
      { _id: incidentId },
      { $push: { timeline: { $each: fillerEvents } } },
    );

    // Concurrent notes at the exact boundary: 197 + 1 + 2 = 200 -> 1 succeeds, 2 rejected.
    const [noteA, noteB, noteC] = await Promise.all([
      userA
        .post(`/api/v1/incidents/${incidentId}/notes`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ message: "Boundary concurrent note 1" }),
      userA
        .post(`/api/v1/incidents/${incidentId}/notes`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ message: "Boundary concurrent note 2" }),
      userA
        .post(`/api/v1/incidents/${incidentId}/notes`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ message: "Boundary concurrent note 3" }),
    ]);
    expect([noteA.status, noteB.status, noteC.status].sort()).toEqual([201, 409, 409]);

    // Transitioning INVESTIGATING -> MITIGATED while racing a note: note fails 409, transition succeeds (199).
    const [raceNote, raceMitigate] = await Promise.all([
      userA
        .post(`/api/v1/incidents/${incidentId}/notes`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ message: "Note must not steal reserved mitigation slot" }),
      userA
        .patch(`/api/v1/incidents/${incidentId}/status`)
        .set("X-Requested-With", "XMLHttpRequest")
        .send({ status: "MITIGATED" }),
    ]);
    expect(raceNote.status).toBe(409);
    expect(raceNote.body.code).toBe("TIMELINE_LIMIT_REACHED");
    expect(raceMitigate.status).toBe(200);
    expect(raceMitigate.body.data.incident.status).toBe("MITIGATED");

    // Still cannot add a note in MITIGATED when 199 events exist (last slot reserved for RESOLVED).
    const reservedNoteInMitigated = await userA
      .post(`/api/v1/incidents/${incidentId}/notes`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ message: "Must not consume final RESOLVED slot" });
    expect(reservedNoteInMitigated.status).toBe(409);
    expect(reservedNoteInMitigated.body.code).toBe("TIMELINE_LIMIT_REACHED");

    // Final MITIGATED -> RESOLVED succeeds using the reserved slot (reaches 200 events cleanly).
    const resolved = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        status: "RESOLVED",
        resolutionSummary: "Resolved successfully despite maxed investigation notes.",
      });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data.incident.timeline).toHaveLength(
      MAX_INCIDENT_TIMELINE_EVENTS,
    );
    expect(resolved.body.data.incident.timeline[0]?.type).toBe("INCIDENT_CREATED");

    // Cannot add another note or reopen when resolved at 200 events; incident stays RESOLVED.
    const fullNote = await userA
      .post(`/api/v1/incidents/${incidentId}/notes`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ message: "Timeline completely full" });
    expect(fullNote.status).toBe(409);

    const reopenInsufficient = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        status: "INVESTIGATING",
        reason: "Cannot reopen at full timeline capacity.",
      });
    expect(reopenInsufficient.status).toBe(409);
    expect(reopenInsufficient.body.code).toBe("TIMELINE_LIMIT_REACHED");

    const stillResolved = await IncidentModel.findById(incidentId).lean();
    expect(stillResolved?.status).toBe("RESOLVED");
    expect(stillResolved?.timeline).toHaveLength(MAX_INCIDENT_TIMELINE_EVENTS);
  });

  it("allows reopening with exact remaining capacity (197) and rejects reopening below required 3-slot threshold (198)", async () => {
    const userA = await registerAgent("Reopen Cap", "reopen-cap@example.com");
    const { incidentId, actorId } = await createResourceAndIncident(userA, "reopencap");

    await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING" });
    await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "MITIGATED" });
    await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        status: "RESOLVED",
        resolutionSummary: "Initial mitigation verified before capacity reopen check.",
      });

    // Pad RESOLVED timeline to MAX - 3 = 197 events (4 existing + 193 notes = 197).
    const padTo197 = Array.from(
      { length: MAX_INCIDENT_TIMELINE_EVENTS - 7 },
      (_, idx) => ({
        id: new mongoose.Types.ObjectId().toString(),
        type: "NOTE_ADDED" as const,
        timestamp: new Date(Date.now() + idx),
        actorId: new mongoose.Types.ObjectId(actorId),
        message: `Pre-reopen audit entry ${idx + 1}`,
      }),
    );
    await IncidentModel.updateOne(
      { _id: incidentId },
      { $push: { timeline: { $each: padTo197 } } },
    );

    // Reopening at 197 succeeds (uses 198, reserves 199 and 200 for MITIGATED and RESOLVED).
    const reopenOk = await userA
      .patch(`/api/v1/incidents/${incidentId}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING", reason: "Traffic anomaly returned." });
    expect(reopenOk.status).toBe(200);
    expect(reopenOk.body.data.incident.reopenedCount).toBe(1);

    // Re-mitigate (199) and re-resolve (200).
    expect(
      (
        await userA
          .patch(`/api/v1/incidents/${incidentId}/status`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({ status: "MITIGATED" })
      ).status,
    ).toBe(200);
    expect(
      (
        await userA
          .patch(`/api/v1/incidents/${incidentId}/status`)
          .set("X-Requested-With", "XMLHttpRequest")
          .send({
            status: "RESOLVED",
            resolutionSummary: "Second resolution completed within 200-event budget.",
          })
      ).status,
    ).toBe(200);

    // Second resolved incident padded to MAX - 2 = 198 events: reopening must fail explicitly!
    const { incidentId: inc2Id } = await createResourceAndIncident(userA, "reopencap2");
    await userA
      .patch(`/api/v1/incidents/${inc2Id}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING" });
    await userA
      .patch(`/api/v1/incidents/${inc2Id}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "MITIGATED" });
    await userA
      .patch(`/api/v1/incidents/${inc2Id}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        status: "RESOLVED",
        resolutionSummary: "Resolved with 198 events leaving only 2 slots.",
      });

    const padTo198 = Array.from(
      { length: MAX_INCIDENT_TIMELINE_EVENTS - 6 },
      (_, idx) => ({
        id: new mongoose.Types.ObjectId().toString(),
        type: "NOTE_ADDED" as const,
        timestamp: new Date(Date.now() + idx),
        actorId: new mongoose.Types.ObjectId(actorId),
        message: `Entry ${idx + 1}`,
      }),
    );
    await IncidentModel.updateOne(
      { _id: inc2Id },
      { $push: { timeline: { $each: padTo198 } } },
    );

    const reopenBlocked = await userA
      .patch(`/api/v1/incidents/${inc2Id}/status`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ status: "INVESTIGATING", reason: "Requires 3 slots but only 2 remain." });
    expect(reopenBlocked.status).toBe(409);
    expect(reopenBlocked.body.code).toBe("TIMELINE_LIMIT_REACHED");

    const unchanged = await IncidentModel.findById(inc2Id).lean();
    expect(unchanged?.status).toBe("RESOLVED");
    expect(unchanged?.resolvedAt).toBeInstanceOf(Date);
    expect(unchanged?.timeline).toHaveLength(198);

    // Simulated database error during note append returns safe 500 without leaking URI.
    vi.spyOn(IncidentModel, "findOneAndUpdate").mockRejectedValueOnce(
      new Error("mongodb+srv://user:secret@cluster/db-error"),
    );

    const dbErrRes = await userA
      .post(`/api/v1/incidents/${inc2Id}/notes`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ message: "Simulated DB error note" });
    expect(dbErrRes.status).toBe(500);
    expect(dbErrRes.body.code).toBe("INTERNAL_SERVER_ERROR");
    expect(JSON.stringify(dbErrRes.body)).not.toContain("mongodb+srv");
  });
});
