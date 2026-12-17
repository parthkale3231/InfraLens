import { describe, expect, it } from "vitest";
import {
  analyzeFailureImpact,
  buildAdjacencyLists,
  getDirectDependencyIds,
  getDirectDependentIds,
  hasCycleThroughNode,
  wouldCreateCycle,
  type GraphEdge,
  type GraphNode,
} from "../../src/utils/dependencyGraph.js";

function makeEdge(sourceId: string, targetId: string, idx = 0): GraphEdge {
  return {
    id: `edge-${sourceId}-${targetId}-${idx}`,
    sourceId,
    targetId,
  };
}

describe("dependencyGraph pure algorithms", () => {
  it("handles empty graphs and throws when origin is missing", () => {
    const lists = buildAdjacencyLists([]);
    expect(lists.forward.size).toBe(0);
    expect(lists.reverse.size).toBe(0);
    expect(getDirectDependencyIds([], "A")).toEqual([]);
    expect(getDirectDependentIds([], "A")).toEqual([]);
    expect(() => analyzeFailureImpact([], [], "missing")).toThrow();
  });

  it("handles isolated resources with zero affected nodes", () => {
    const nodes: GraphNode[] = [{ id: "solo", name: "Solo Service" }];
    const result = analyzeFailureImpact(nodes, [], "solo");

    expect(result).toEqual({
      origin: { id: "solo", name: "Solo Service" },
      summary: {
        totalAffected: 0,
        directlyAffected: 0,
        indirectlyAffected: 0,
        maximumDepth: 0,
      },
      affectedResources: [],
    });
  });

  it("traverses single dependency strictly in reverse direction (dependent <- dependency)", () => {
    const nodes: GraphNode[] = [
      { id: "app", name: "App Service" },
      { id: "db", name: "Primary DB" },
    ];
    const edges: GraphEdge[] = [makeEdge("app", "db")];

    expect(getDirectDependencyIds(edges, "app")).toEqual(["db"]);
    expect(getDirectDependentIds(edges, "db")).toEqual(["app"]);

    const dbFailure = analyzeFailureImpact(nodes, edges, "db");
    expect(dbFailure).toEqual({
      origin: { id: "db", name: "Primary DB" },
      summary: {
        totalAffected: 1,
        directlyAffected: 1,
        indirectlyAffected: 0,
        maximumDepth: 1,
      },
      affectedResources: [
        { id: "app", name: "App Service", distance: 1, impactType: "DIRECT" },
      ],
    });

    // Failing the downstream dependent must not affect its upstream dependency.
    const appFailure = analyzeFailureImpact(nodes, edges, "app");
    expect(appFailure.summary.totalAffected).toBe(0);
    expect(appFailure.affectedResources).toEqual([]);
  });

  it("calculates exact distances on the Gateway -> Checkout -> Payments -> OrdersDB + Catalog -> Cache fixture", () => {
    const nodes: GraphNode[] = [
      { id: "gateway", name: "Gateway" },
      { id: "checkout", name: "Checkout" },
      { id: "catalog", name: "Catalog" },
      { id: "payments", name: "Payments" },
      { id: "ordersdb", name: "OrdersDB" },
      { id: "cache", name: "Cache" },
    ];
    const edges: GraphEdge[] = [
      makeEdge("gateway", "checkout", 1),
      makeEdge("gateway", "catalog", 2),
      makeEdge("checkout", "payments", 3),
      makeEdge("payments", "ordersdb", 4),
      makeEdge("catalog", "cache", 5),
    ];

    const impact = analyzeFailureImpact(nodes, edges, "ordersdb");

    expect(impact).toEqual({
      origin: { id: "ordersdb", name: "OrdersDB" },
      summary: {
        totalAffected: 3,
        directlyAffected: 1,
        indirectlyAffected: 2,
        maximumDepth: 3,
      },
      affectedResources: [
        { id: "payments", name: "Payments", distance: 1, impactType: "DIRECT" },
        { id: "checkout", name: "Checkout", distance: 2, impactType: "INDIRECT" },
        { id: "gateway", name: "Gateway", distance: 3, impactType: "INDIRECT" },
      ],
    });

    const affectedIds = impact.affectedResources.map((item) => item.id);
    expect(affectedIds).not.toContain("catalog");
    expect(affectedIds).not.toContain("cache");
    expect(affectedIds).not.toContain("ordersdb");
  });

  it("handles multiple direct and indirect dependents sorted deterministically", () => {
    const nodes: GraphNode[] = [
      { id: "db", name: "Core DB" },
      { id: "svc-b", name: "Billing" },
      { id: "svc-a", name: "Auth" },
      { id: "ui-z", name: "Portal" },
      { id: "ui-a", name: "Admin" },
    ];
    const edges: GraphEdge[] = [
      makeEdge("svc-b", "db", 1),
      makeEdge("svc-a", "db", 2),
      makeEdge("ui-z", "svc-a", 3),
      makeEdge("ui-a", "svc-b", 4),
    ];

    const impact = analyzeFailureImpact(nodes, edges, "db");

    expect(impact.summary).toEqual({
      totalAffected: 4,
      directlyAffected: 2,
      indirectlyAffected: 2,
      maximumDepth: 2,
    });
    expect(impact.affectedResources).toEqual([
      { id: "svc-a", name: "Auth", distance: 1, impactType: "DIRECT" },
      { id: "svc-b", name: "Billing", distance: 1, impactType: "DIRECT" },
      { id: "ui-a", name: "Admin", distance: 2, impactType: "INDIRECT" },
      { id: "ui-z", name: "Portal", distance: 2, impactType: "INDIRECT" },
    ]);
  });

  it("prevents duplicates and preserves minimum distance in diamond and shortcut graphs", () => {
    const nodes: GraphNode[] = [
      { id: "gw", name: "Gateway" },
      { id: "s1", name: "Service One" },
      { id: "s2", name: "Service Two" },
      { id: "db", name: "Database" },
    ];
    const diamondEdges: GraphEdge[] = [
      makeEdge("gw", "s1", 1),
      makeEdge("gw", "s2", 2),
      makeEdge("s1", "db", 3),
      makeEdge("s2", "db", 4),
      makeEdge("s2", "db", 5), // duplicate edge tolerance
    ];

    const diamondImpact = analyzeFailureImpact(nodes, diamondEdges, "db");
    expect(diamondImpact.summary).toEqual({
      totalAffected: 3,
      directlyAffected: 2,
      indirectlyAffected: 1,
      maximumDepth: 2,
    });
    expect(diamondImpact.affectedResources.filter((r) => r.id === "gw")).toEqual([
      { id: "gw", name: "Gateway", distance: 2, impactType: "INDIRECT" },
    ]);

    // Adding direct shortcut gw -> db reduces gw minimum distance from 2 to 1.
    const shortcutEdges = [...diamondEdges, makeEdge("gw", "db", 6)];
    const shortcutImpact = analyzeFailureImpact(nodes, shortcutEdges, "db");
    expect(shortcutImpact.affectedResources).toEqual([
      { id: "gw", name: "Gateway", distance: 1, impactType: "DIRECT" },
      { id: "s1", name: "Service One", distance: 1, impactType: "DIRECT" },
      { id: "s2", name: "Service Two", distance: 1, impactType: "DIRECT" },
    ]);
  });

  it("isolates disconnected graph components", () => {
    const nodes: GraphNode[] = [
      { id: "a", name: "Alpha" },
      { id: "b", name: "Beta" },
      { id: "c", name: "Gamma" },
      { id: "d", name: "Delta" },
    ];
    const edges: GraphEdge[] = [makeEdge("a", "b"), makeEdge("c", "d")];

    const impact = analyzeFailureImpact(nodes, edges, "b");
    expect(impact.affectedResources).toEqual([
      { id: "a", name: "Alpha", distance: 1, impactType: "DIRECT" },
    ]);
  });

  it("detects self-dependencies and multi-hop circular dependencies accurately", () => {
    const edges: GraphEdge[] = [makeEdge("a", "b", 1), makeEdge("b", "c", 2)];

    expect(wouldCreateCycle(edges, "a", "a")).toBe(true);
    expect(wouldCreateCycle(edges, "c", "a")).toBe(true);
    expect(wouldCreateCycle(edges, "b", "a")).toBe(true);
    expect(wouldCreateCycle(edges, "a", "c")).toBe(false);
    expect(wouldCreateCycle(edges, "d", "a")).toBe(false);

    const cyclicEdges = [...edges, makeEdge("c", "a", 3)];
    expect(hasCycleThroughNode(cyclicEdges, "a")).toBe(true);
    expect(hasCycleThroughNode(edges, "a")).toBe(false);
  });

  it("safely tolerates existing cyclic graph data without infinite loops or origin inclusion", () => {
    const nodes: GraphNode[] = [
      { id: "a", name: "Node A" },
      { id: "b", name: "Node B" },
      { id: "c", name: "Node C" },
    ];
    const cyclicEdges: GraphEdge[] = [
      makeEdge("a", "b", 1),
      makeEdge("b", "c", 2),
      makeEdge("c", "a", 3),
    ];

    const impact = analyzeFailureImpact(nodes, cyclicEdges, "a");

    expect(impact.summary).toEqual({
      totalAffected: 2,
      directlyAffected: 1,
      indirectlyAffected: 1,
      maximumDepth: 2,
    });
    expect(impact.affectedResources).toEqual([
      { id: "c", name: "Node C", distance: 1, impactType: "DIRECT" },
      { id: "b", name: "Node B", distance: 2, impactType: "INDIRECT" },
    ]);
  });

  it("deduplicates duplicate edges in adjacency lists and computes minimum distances around cycles", () => {
    const duplicateEdges: GraphEdge[] = [makeEdge("a", "b", 1), makeEdge("a", "b", 2)];
    const lists = buildAdjacencyLists(duplicateEdges);
    expect(lists.forward.get("a")).toEqual(["b"]);
    expect(lists.reverse.get("b")).toEqual(["a"]);

    const nodes: GraphNode[] = [
      { id: "origin", name: "Origin" },
      { id: "a", name: "Alpha" },
      { id: "b", name: "Beta" },
      { id: "c", name: "Gamma" },
    ];
    const edges: GraphEdge[] = [
      makeEdge("a", "origin", 1),
      makeEdge("b", "a", 2),
      makeEdge("origin", "b", 3), // cycle through origin
      makeEdge("c", "b", 4),
    ];

    const impact = analyzeFailureImpact(nodes, edges, "origin");
    expect(impact.affectedResources).toEqual([
      { id: "a", name: "Alpha", distance: 1, impactType: "DIRECT" },
      { id: "b", name: "Beta", distance: 2, impactType: "INDIRECT" },
      { id: "c", name: "Gamma", distance: 3, impactType: "INDIRECT" },
    ]);
  });

  it("deduplicates duplicate edges in adjacency lists and computes minimum distances around cycles", () => {
    const duplicateEdges: GraphEdge[] = [makeEdge("a", "b", 1), makeEdge("a", "b", 2)];
    const lists = buildAdjacencyLists(duplicateEdges);
    expect(lists.forward.get("a")).toEqual(["b"]);
    expect(lists.reverse.get("b")).toEqual(["a"]);

    const nodes: GraphNode[] = [
      { id: "origin", name: "Origin" },
      { id: "a", name: "Alpha" },
      { id: "b", name: "Beta" },
      { id: "c", name: "Gamma" },
    ];
    const edges: GraphEdge[] = [
      makeEdge("a", "origin", 1),
      makeEdge("b", "a", 2),
      makeEdge("origin", "b", 3), // cycle through origin
      makeEdge("c", "b", 4),
    ];

    const impact = analyzeFailureImpact(nodes, edges, "origin");
    expect(impact.affectedResources).toEqual([
      { id: "a", name: "Alpha", distance: 1, impactType: "DIRECT" },
      { id: "b", name: "Beta", distance: 2, impactType: "INDIRECT" },
      { id: "c", name: "Gamma", distance: 3, impactType: "INDIRECT" },
    ]);
  });

  it("handles a 2000-node linear dependency chain iteratively without stack overflow", () => {
    const length = 2000;
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];

    for (let i = 0; i < length; i += 1) {
      nodes.push({ id: `n-${i}`, name: `Node ${String(i).padStart(4, "0")}` });
      if (i > 0) {
        edges.push(makeEdge(`n-${i}`, `n-${i - 1}`, i));
      }
    }

    const impact = analyzeFailureImpact(nodes, edges, "n-0");

    expect(impact.summary).toEqual({
      totalAffected: length - 1,
      directlyAffected: 1,
      indirectlyAffected: length - 2,
      maximumDepth: length - 1,
    });
    expect(impact.affectedResources[0]).toEqual({
      id: "n-1",
      name: "Node 0001",
      distance: 1,
      impactType: "DIRECT",
    });
    expect(impact.affectedResources[impact.affectedResources.length - 1]).toEqual({
      id: `n-${length - 1}`,
      name: `Node ${String(length - 1).padStart(4, "0")}`,
      distance: length - 1,
      impactType: "INDIRECT",
    });
  });
});
