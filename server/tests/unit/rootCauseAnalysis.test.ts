import type {
  ResourceEnvironment,
  ResourceStatus,
  ResourceType,
} from "@infralens/shared";
import { describe, expect, it } from "vitest";
import type { GraphEdge } from "../../src/utils/dependencyGraph.js";
import {
  analyzeRootCause,
  type RootCauseGraphNode,
} from "../../src/utils/rootCauseAnalysis.js";

function makeNode(
  id: string,
  name: string,
  status: ResourceStatus = "HEALTHY",
  type: ResourceType = "API_SERVICE",
  environment: ResourceEnvironment = "PRODUCTION",
): RootCauseGraphNode {
  return {
    id,
    name,
    type,
    provider: "AWS",
    environment,
    status,
    region: "us-east-1",
  };
}

function makeEdge(sourceId: string, targetId: string, suffix = ""): GraphEdge {
  return {
    id: `edge-${sourceId}-${targetId}${suffix}`,
    sourceId,
    targetId,
  };
}

const FIXED_TIME = "2026-12-17T12:00:00.000Z";

describe("RootLens pure forward-BFS rootCauseAnalysis engine", () => {
  it("handles resources with no dependencies without blaming healthy origins", () => {
    const healthyOrigin = makeNode("r1", "Isolated Healthy API", "HEALTHY");
    const healthyRes = analyzeRootCause("r1", [healthyOrigin], [], {
      analyzedAt: FIXED_TIME,
    });
    expect(healthyRes.analysisStatus).toBe("NO_DEPENDENCIES");
    expect(healthyRes.primaryCandidate).toBeNull();
    expect(healthyRes.candidates).toEqual([]);
    expect(healthyRes.originRecommendations).toEqual([]);
    expect(healthyRes.summary.reachableDependencies).toBe(0);

    const criticalOrigin = makeNode("r2", "Isolated Critical DB", "CRITICAL", "DATABASE");
    const criticalRes = analyzeRootCause("r2", [criticalOrigin], [], {
      analyzedAt: FIXED_TIME,
    });
    expect(criticalRes.analysisStatus).toBe("NO_DEPENDENCIES");
    expect(criticalRes.primaryCandidate).toBeNull();
    expect(criticalRes.originRecommendations).toContain("Verify database connectivity.");
  });

  it("evaluates the canonical microservices fixture cleanly for Payments, Checkout, and Gateway", () => {
    const gateway = makeNode("gw", "Gateway", "WARNING", "LOAD_BALANCER");
    const checkout = makeNode("co", "Checkout", "WARNING", "API_SERVICE");
    const payments = makeNode("pay", "Payments", "CRITICAL", "API_SERVICE");
    const redis = makeNode("red", "Redis", "HEALTHY", "REDIS");
    const ordersDb = makeNode("odb", "OrdersDB", "CRITICAL", "DATABASE");
    const notifications = makeNode("not", "Notifications", "HEALTHY", "API_SERVICE");

    const nodes = [gateway, checkout, payments, redis, ordersDb, notifications];
    const edges = [
      makeEdge("gw", "co"),
      makeEdge("co", "pay"),
      makeEdge("co", "red"),
      makeEdge("pay", "odb"),
      makeEdge("pay", "not"),
    ];

    // 1. Payments -> OrdersDB (direct CRITICAL), ignores Gateway/Checkout and HEALTHY Notifications.
    const payRca = analyzeRootCause("pay", nodes, edges, { analyzedAt: FIXED_TIME });
    expect(payRca.analysisStatus).toBe("CANDIDATES_FOUND");
    expect(payRca.summary).toEqual({
      reachableDependencies: 2,
      criticalDependencies: 1,
      warningDependencies: 0,
      healthyDependencies: 1,
      unknownDependencies: 0,
      totalCandidates: 1,
    });
    expect(payRca.primaryCandidate?.resourceId).toBe("odb");
    expect(payRca.primaryCandidate?.relationship).toBe("DIRECT");
    expect(payRca.primaryCandidate?.distance).toBe(1);
    expect(payRca.primaryCandidate?.investigationPriority).toBe("HIGH");
    expect(payRca.primaryCandidate?.dependencyPath).toEqual([
      { id: "pay", name: "Payments" },
      { id: "odb", name: "OrdersDB" },
    ]);
    expect(payRca.candidates.map((c) => c.resourceId)).toEqual(["odb"]);

    // 2. Checkout -> Payments (d=1, CRITICAL) then OrdersDB (d=2, CRITICAL); Redis/Notifications healthy.
    const checkoutRca = analyzeRootCause("co", nodes, edges, { analyzedAt: FIXED_TIME });
    expect(checkoutRca.summary.reachableDependencies).toBe(4);
    expect(checkoutRca.candidates.map((c) => [c.resourceId, c.distance])).toEqual([
      ["pay", 1],
      ["odb", 2],
    ]);
    expect(checkoutRca.candidates[1]?.relationship).toBe("INDIRECT");
    expect(checkoutRca.candidates[1]?.dependencyPath).toEqual([
      { id: "co", name: "Checkout" },
      { id: "pay", name: "Payments" },
      { id: "odb", name: "OrdersDB" },
    ]);

    // 3. Gateway -> Payments (CRITICAL d=2), OrdersDB (CRITICAL d=3), Checkout (WARNING d=1).
    // Verifies CRITICAL outranks WARNING even at greater hop distance.
    const gwRca = analyzeRootCause("gw", nodes, edges, { analyzedAt: FIXED_TIME });
    expect(gwRca.summary).toEqual({
      reachableDependencies: 5,
      criticalDependencies: 2,
      warningDependencies: 1,
      healthyDependencies: 2,
      unknownDependencies: 0,
      totalCandidates: 3,
    });
    expect(
      gwRca.candidates.map((c) => ({
        id: c.resourceId,
        status: c.status,
        priority: c.investigationPriority,
        distance: c.distance,
      })),
    ).toEqual([
      { id: "pay", status: "CRITICAL", priority: "HIGH", distance: 2 },
      { id: "odb", status: "CRITICAL", priority: "HIGH", distance: 3 },
      { id: "co", status: "WARNING", priority: "MEDIUM", distance: 1 },
    ]);
  });

  it("handles diamond graphs, multiple shortest paths, duplicate edges, cycles, and disconnected graphs deterministically", () => {
    // Diamond: Origin -> Beta, Origin -> Alpha, Beta -> SharedDB, Alpha -> SharedDB
    // Plus disconnected Critical node, cycle SharedDB -> Origin, duplicate edge.
    const origin = makeNode("origin", "Edge Router", "HEALTHY", "NETWORK");
    const alpha = makeNode("a1", "Alpha Proxy", "HEALTHY");
    const beta = makeNode("b1", "Beta Proxy", "HEALTHY");
    const db = makeNode("db", "Core DB", "CRITICAL", "RDS");
    const island = makeNode("x1", "Disconnected Broken", "CRITICAL", "EC2");

    const edges = [
      makeEdge("origin", "b1"),
      makeEdge("origin", "a1"),
      makeEdge("origin", "a1", "-dup"),
      makeEdge("b1", "db"),
      makeEdge("a1", "db"),
      makeEdge("db", "origin"), // Cycle back to origin
      makeEdge("b1", "a1"), // Intra-layer cycle edge
    ];

    const rca = analyzeRootCause("origin", [origin, beta, alpha, db, island], edges, {
      analyzedAt: FIXED_TIME,
    });

    // Excludes origin and disconnected island; discovers Alpha, Beta, Core DB once each.
    expect(rca.summary.reachableDependencies).toBe(3);
    expect(rca.summary.totalCandidates).toBe(1);
    expect(rca.candidates).toHaveLength(1);
    expect(rca.candidates[0]?.resourceId).toBe("db");
    expect(rca.candidates[0]?.distance).toBe(2);
    // Deterministic neighbor order picks Alpha Proxy before Beta Proxy.
    expect(rca.candidates[0]?.dependencyPath).toEqual([
      { id: "origin", name: "Edge Router" },
      { id: "a1", name: "Alpha Proxy" },
      { id: "db", name: "Core DB" },
    ]);
    // Healthy origin + unhealthy dependency must not claim the origin failed.
    expect(rca.originRecommendations).toEqual([]);
  });

  it("traverses through HEALTHY and UNKNOWN nodes, reports UNKNOWN gaps, and handles all-healthy or origin-only unhealthy graphs", () => {
    const origin = makeNode("o1", "Checkout API", "CRITICAL", "API_SERVICE");
    const unknownMid = makeNode("u1", "Metrics Relay", "UNKNOWN", "OTHER");
    const healthyMid = makeNode("h1", "Auth Cache", "HEALTHY", "REDIS");
    const deepCritical = makeNode("c1", "Deep Storage", "CRITICAL", "S3");

    const withDeepFail = analyzeRootCause(
      "o1",
      [origin, unknownMid, healthyMid, deepCritical],
      [makeEdge("o1", "u1"), makeEdge("u1", "h1"), makeEdge("h1", "c1")],
      { analyzedAt: FIXED_TIME },
    );

    expect(withDeepFail.analysisStatus).toBe("CANDIDATES_FOUND");
    expect(withDeepFail.primaryCandidate?.resourceId).toBe("c1");
    expect(withDeepFail.primaryCandidate?.distance).toBe(3);
    expect(withDeepFail.summary.unknownDependencies).toBe(1);
    expect(withDeepFail.evidenceLimitations.join(" ")).toContain("UNKNOWN");

    // Unhealthy origin where all reachable dependencies are HEALTHY -> INSUFFICIENT_EVIDENCE + originRecommendations.
    const healthyOnly = analyzeRootCause(
      "o1",
      [origin, healthyMid],
      [makeEdge("o1", "h1")],
      { analyzedAt: FIXED_TIME },
    );
    expect(healthyOnly.analysisStatus).toBe("INSUFFICIENT_EVIDENCE");
    expect(healthyOnly.primaryCandidate).toBeNull();
    expect(healthyOnly.originRecommendations).toContain(
      "Review recent application errors.",
    );
    expect(healthyOnly.evidenceLimitations.join(" ")).toContain(
      "investigate Checkout API directly",
    );

    // Entirely healthy graph -> NO_UNHEALTHY_DEPENDENCIES
    const allHealthyOrigin = makeNode("o2", "Healthy API", "HEALTHY");
    const allHealthyRes = analyzeRootCause(
      "o2",
      [allHealthyOrigin, healthyMid],
      [makeEdge("o2", "h1")],
      { analyzedAt: FIXED_TIME },
    );
    expect(allHealthyRes.analysisStatus).toBe("NO_UNHEALTHY_DEPENDENCIES");
    expect(allHealthyRes.primaryCandidate).toBeNull();
    expect(allHealthyRes.originRecommendations).toEqual([]);
  });

  it("ignores dangling/cross-environment links, breaks ties deterministically, caps default candidates at 5, and handles deep chains iteratively", () => {
    const origin = makeNode("o", "Origin", "WARNING", "API_SERVICE", "PRODUCTION");
    const stagingCritical = makeNode("stg", "Staging DB", "CRITICAL", "RDS", "STAGING");
    const stagingChild = makeNode(
      "stg-child",
      "Staging Storage",
      "CRITICAL",
      "S3",
      "STAGING",
    );

    // Build 7 WARNING dependencies at distance 1 with mixed names + deep linear chain of 1200 nodes ending in CRITICAL.
    const candidates: RootCauseGraphNode[] = [
      makeNode("w-z", "Zeta Service", "WARNING"),
      makeNode("w-a2", "Alpha Service", "WARNING"),
      makeNode("w-a1", "alpha service", "WARNING"), // Equal lowercased name -> tie broken by id w-a1 vs w-a2
      makeNode("w-b", "Beta Service", "WARNING"),
      makeNode("w-c", "Gamma Service", "WARNING"),
      makeNode("w-d", "Delta Service", "WARNING"),
    ];

    const edges: GraphEdge[] = [
      ...candidates.map((c) => makeEdge("o", c.id)),
      makeEdge("o", "missing-id"), // Dangling edge
      makeEdge("missing-id", "w-hidden"), // Unreachable behind missing node
      makeEdge("o", "stg"), // Cross-environment edge
      makeEdge("stg", "stg-child"),
    ];

    const deepNodes: RootCauseGraphNode[] = [];
    for (let i = 0; i < 1200; i += 1) {
      const id = `chain-${String(i).padStart(4, "0")}`;
      deepNodes.push(
        makeNode(
          id,
          `Chain Node ${i}`,
          i === 1199 ? "CRITICAL" : "HEALTHY",
          i === 1199 ? "DATABASE" : "NETWORK",
        ),
      );
      edges.push(
        i === 0
          ? makeEdge("o", id)
          : makeEdge(`chain-${String(i - 1).padStart(4, "0")}`, id),
      );
    }

    const res = analyzeRootCause(
      "o",
      [origin, stagingCritical, stagingChild, ...candidates, ...deepNodes],
      edges,
      { analyzedAt: FIXED_TIME },
    );

    // Dangling and cross-environment nodes must not appear in reachable counts or candidates.
    expect(res.summary.reachableDependencies).toBe(6 + 1200);
    expect(res.summary.totalCandidates).toBe(7); // 1 deep CRITICAL + 6 WARNING
    expect(res.candidates).toHaveLength(5);

    // Deep chain CRITICAL (distance 1200) ranks #1; top WARNINGs fill slots 2..5 deterministically.
    expect(res.candidates[0]?.resourceId).toBe("chain-1199");
    expect(res.candidates[0]?.distance).toBe(1200);
    expect(res.candidates[0]?.dependencyPath).toHaveLength(1201);
    expect(res.candidates.slice(1).map((c) => c.resourceId)).toEqual([
      "w-a1",
      "w-a2",
      "w-b",
      "w-d",
    ]);

    // Grounded evidence must never fabricate unsupported operational causes or probabilities.
    const serializedEvidence = JSON.stringify(
      res.candidates.map((c) => c.evidence),
    ).toLowerCase();
    for (const forbiddenTerm of [
      "cpu exhaustion",
      "memory leak",
      "authentication failure",
      "network outage",
      "confidence",
      "probability",
      "%",
    ]) {
      expect(serializedEvidence).not.toContain(forbiddenTerm);
    }
  });
});
