import {
  createSimulationSchema,
  recoverSimulationSchema,
  simulationIdSchema,
  simulationQuerySchema,
} from "@infralens/shared";
import { describe, expect, it } from "vitest";
import type { GraphEdge } from "../../src/utils/dependencyGraph.js";
import {
  analyzeRootCause,
  type RootCauseGraphNode,
} from "../../src/utils/rootCauseAnalysis.js";
import {
  buildSimulationOverlay,
  type OverlayResourceInput,
} from "../../src/utils/simulationOverlay.js";

const VALID_ID = "65F1A2B3C4D5E6F7A8B9C0D1";

describe("simulation Zod schemas, overlay calculation, and simulation RootLens engine", () => {
  it("validates and normalizes simulation schemas and rejects forged fields", () => {
    expect(simulationIdSchema.parse(VALID_ID)).toBe(VALID_ID.toLowerCase());
    expect(simulationIdSchema.safeParse("bad-id").success).toBe(false);

    expect(
      createSimulationSchema.parse({
        resourceId: VALID_ID,
      }),
    ).toEqual({
      resourceId: VALID_ID.toLowerCase(),
      severity: "P1",
    });

    expect(recoverSimulationSchema.parse({})).toEqual({
      recoveryNote: "Simulated failure recovered.",
    });

    expect(
      recoverSimulationSchema.parse({
        recoveryNote: "  Failover complete  ",
      }),
    ).toEqual({
      recoveryNote: "Failover complete",
    });

    expect(recoverSimulationSchema.safeParse({ recoveryNote: "   " }).success).toBe(
      false,
    );
    expect(simulationQuerySchema.parse({ status: "ACTIVE" })).toEqual({
      page: 1,
      limit: 10,
      status: "ACTIVE",
      sortOrder: "desc",
    });

    for (const forged of [
      { ownerId: VALID_ID },
      { status: "ACTIVE" },
      { source: "MANUAL" },
      { incidentNumber: "INC-9999" },
      { impactSnapshot: {} },
      { startedAt: new Date().toISOString() },
      { recoveredAt: new Date().toISOString() },
      { durationMs: 1000 },
      { affectedResourceIds: [VALID_ID] },
      { simulatedStatus: "CRITICAL" },
    ]) {
      expect(
        createSimulationSchema.safeParse({
          resourceId: VALID_ID,
          ...forged,
        }).success,
      ).toBe(false);
    }
  });

  it("computes non-destructive FAILED, IMPACTED, and UNAFFECTED overlays without downgrading CRITICAL resources", () => {
    const resources: OverlayResourceInput[] = [
      {
        id: "gw",
        name: "Gateway",
        type: "LOAD_BALANCER",
        provider: "AWS",
        environment: "PRODUCTION",
        status: "CRITICAL", // Existing CRITICAL must never be downgraded to WARNING
        region: "us-east-1",
      },
      {
        id: "co",
        name: "Checkout",
        type: "API_SERVICE",
        provider: "AWS",
        environment: "PRODUCTION",
        status: "HEALTHY",
        region: "us-east-1",
      },
      {
        id: "pay",
        name: "Payments",
        type: "API_SERVICE",
        provider: "AWS",
        environment: "PRODUCTION",
        status: "UNKNOWN",
        region: "us-east-1",
      },
      {
        id: "odb",
        name: "OrdersDB",
        type: "DATABASE",
        provider: "AWS",
        environment: "PRODUCTION",
        status: "HEALTHY",
        region: "us-east-1",
      },
      {
        id: "cat",
        name: "Catalog",
        type: "API_SERVICE",
        provider: "AWS",
        environment: "PRODUCTION",
        status: "HEALTHY",
        region: "us-east-1",
      },
      {
        id: "red",
        name: "Redis",
        type: "REDIS",
        provider: "AWS",
        environment: "PRODUCTION",
        status: "WARNING",
        region: "us-east-1",
      },
    ];

    const overlay = buildSimulationOverlay(resources, "odb", [
      { resourceId: "pay", distance: 1, impactType: "DIRECT" },
      { resourceId: "co", distance: 2, impactType: "INDIRECT" },
      { resourceId: "gw", distance: 3, impactType: "INDIRECT" },
    ]);

    expect(overlay.summary).toEqual({
      totalResources: 6,
      failedCount: 1,
      impactedCount: 3,
      unaffectedCount: 2,
    });

    const byId = new Map(overlay.resources.map((r) => [r.resourceId, r]));
    expect(byId.get("odb")).toMatchObject({
      recordedStatus: "HEALTHY",
      simulationState: "FAILED",
      effectiveStatus: "CRITICAL",
      dependencyDistance: 0,
      impactType: null,
    });
    expect(byId.get("pay")).toMatchObject({
      recordedStatus: "UNKNOWN",
      simulationState: "IMPACTED",
      effectiveStatus: "WARNING",
      dependencyDistance: 1,
      impactType: "DIRECT",
    });
    expect(byId.get("co")).toMatchObject({
      recordedStatus: "HEALTHY",
      simulationState: "IMPACTED",
      effectiveStatus: "WARNING",
      dependencyDistance: 2,
      impactType: "INDIRECT",
    });
    expect(byId.get("gw")).toMatchObject({
      recordedStatus: "CRITICAL",
      simulationState: "IMPACTED",
      effectiveStatus: "CRITICAL", // Not downgraded!
      dependencyDistance: 3,
      impactType: "INDIRECT",
    });
    expect(byId.get("cat")).toMatchObject({
      recordedStatus: "HEALTHY",
      simulationState: "UNAFFECTED",
      effectiveStatus: "HEALTHY",
      dependencyDistance: null,
      impactType: null,
    });
    expect(byId.get("red")).toMatchObject({
      recordedStatus: "WARNING",
      simulationState: "UNAFFECTED",
      effectiveStatus: "WARNING",
      dependencyDistance: null,
      impactType: null,
    });
  });

  it("injects only target failure into RootLens without falsely flagging IMPACTED intermediaries or disconnected origins", () => {
    const mk = (
      id: string,
      name: string,
      status: RootCauseGraphNode["status"] = "HEALTHY",
    ): RootCauseGraphNode => ({
      id,
      name,
      type: "API_SERVICE",
      provider: "AWS",
      environment: "PRODUCTION",
      status,
      region: "us-east-1",
    });

    const nodes = [
      mk("gw", "Gateway"),
      mk("co", "Checkout"),
      mk("pay", "Payments"),
      mk("odb", "OrdersDB"),
      mk("cat", "Catalog"),
      mk("red", "Redis"),
    ];
    const edges: GraphEdge[] = [
      { id: "e1", sourceId: "gw", targetId: "co" },
      { id: "e2", sourceId: "co", targetId: "pay" },
      { id: "e3", sourceId: "pay", targetId: "odb" },
      { id: "e4", sourceId: "gw", targetId: "cat" },
      { id: "e5", sourceId: "cat", targetId: "red" },
    ];

    const gwSimRca = analyzeRootCause("gw", nodes, edges, {
      analyzedAt: "2026-12-17T12:00:00.000Z",
      simulatedFailure: { targetResourceId: "odb", simulationId: "sim-1" },
    });

    expect(gwSimRca.evidenceSource).toBe("SIMULATED_INFRASTRUCTURE_STATE");
    expect(gwSimRca.summary.totalCandidates).toBe(1); // Only OrdersDB, NOT healthy Checkout/Payments!
    expect(gwSimRca.primaryCandidate).toMatchObject({
      resourceId: "odb",
      status: "CRITICAL",
      evidenceOrigin: "SIMULATED_FAILURE",
      distance: 3,
    });
    expect(gwSimRca.primaryCandidate?.evidence[0]).toContain("simulated CRITICAL");
    expect(gwSimRca.primaryCandidate?.evidence[0]).toContain(
      "recorded health status remains HEALTHY",
    );
    expect(gwSimRca.primaryCandidate?.evidence[0]).not.toContain("recorded CRITICAL");

    // Unrelated node must not have simulated target forced into candidates.
    const catSimRca = analyzeRootCause("cat", nodes, edges, {
      analyzedAt: "2026-12-17T12:00:00.000Z",
      simulatedFailure: { targetResourceId: "odb", simulationId: "sim-1" },
    });
    expect(catSimRca.analysisStatus).toBe("NO_UNHEALTHY_DEPENDENCIES");
    expect(catSimRca.primaryCandidate).toBeNull();
  });
});
