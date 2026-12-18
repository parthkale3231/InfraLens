import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MarkerType } from "@xyflow/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TopologyNodeDto } from "@/features/resources/types/resource.ts";
import { renderApp, TEST_AUTH_USER } from "@/test/renderWithProviders.tsx";
import { buildFlowGraphElements, computeDagrePositions } from "./utils/topologyLayout.ts";

function okEnvelope<T>(data: T): Response {
  return new Response(
    JSON.stringify({
      success: true,
      message: "OK",
      data,
      timestamp: "2026-12-18T10:00:00.000Z",
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

const SAMPLE_NODES: TopologyNodeDto[] = [
  {
    id: "65f1a2b3c4d5e6f7a8b9c001",
    label: "api-gateway",
    type: "API_SERVICE",
    provider: "AWS",
    environment: "PRODUCTION",
    status: "HEALTHY",
    region: "us-east-1",
  },
  {
    id: "65f1a2b3c4d5e6f7a8b9c002",
    label: "orders-db",
    type: "DATABASE",
    provider: "AWS",
    environment: "PRODUCTION",
    status: "CRITICAL",
    region: "us-east-1",
  },
  {
    id: "65f1a2b3c4d5e6f7a8b9c003",
    label: "analytics-worker",
    type: "DOCKER_CONTAINER",
    provider: "AWS",
    environment: "PRODUCTION",
    status: "HEALTHY",
    region: "us-east-1",
  },
];

describe("topologyLayout and TopologyPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("computes finite Dagre coordinates and highlights impact roles accurately", () => {
    const edges = [
      {
        id: "e1",
        source: SAMPLE_NODES[0]!.id,
        target: SAMPLE_NODES[1]!.id,
      },
    ];
    const positions = computeDagrePositions(SAMPLE_NODES, edges, "LR");
    expect(positions.size).toBe(3);

    const { flowNodes, flowEdges } = buildFlowGraphElements({
      nodes: SAMPLE_NODES,
      edges,
      positions,
      direction: "LR",
      selectedNodeId: SAMPLE_NODES[1]!.id,
      selectedEdgeId: null,
      blastHighlightActive: true,
      impactResult: {
        origin: {
          id: SAMPLE_NODES[1]!.id,
          name: "orders-db",
          provider: "AWS",
          type: "DATABASE",
          environment: "PRODUCTION",
          region: "us-east-1",
          status: "CRITICAL",
        },
        summary: {
          totalAffected: 1,
          directlyAffected: 1,
          indirectlyAffected: 0,
          maximumDepth: 1,
        },
        affectedResources: [
          {
            id: SAMPLE_NODES[0]!.id,
            name: "api-gateway",
            provider: "AWS",
            type: "API_SERVICE",
            environment: "PRODUCTION",
            region: "us-east-1",
            status: "HEALTHY",
            distance: 1,
            impactType: "DIRECT",
          },
        ],
      },
      overlayByResourceId: new Map(),
    });

    const gateway = flowNodes.find((n) => n.id === SAMPLE_NODES[0]!.id)!;
    const db = flowNodes.find((n) => n.id === SAMPLE_NODES[1]!.id)!;
    const unrelated = flowNodes.find((n) => n.id === SAMPLE_NODES[2]!.id)!;

    expect(db.data.visualRole).toBe("impact-origin");
    expect(gateway.data.visualRole).toBe("impact-direct");
    expect(unrelated.data.dimmed).toBe(true);
    expect(flowEdges[0]?.animated).toBe(true);
    expect(flowEdges[0]?.markerEnd).toMatchObject({ type: MarkerType.ArrowClosed });
    expect(flowEdges[0]?.style?.stroke).toBe("var(--status-danger)");
  });

  it("renders TopologyPage with selected node inspector and blast-radius metrics from URL resourceId", async () => {
    const user = userEvent.setup();

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input) => {
        const url = typeof input === "string" ? input : input.toString();

        if (url.endsWith("/auth/me")) {
          return Promise.resolve(okEnvelope({ user: TEST_AUTH_USER }));
        }
        if (url.includes("/simulations/active")) {
          return Promise.resolve(okEnvelope({ simulation: null, overlay: null }));
        }
        if (url.includes("/resources/topology")) {
          return Promise.resolve(
            okEnvelope({
              nodes: SAMPLE_NODES,
              edges: [
                {
                  id: "edge-1",
                  source: SAMPLE_NODES[0]!.id,
                  target: SAMPLE_NODES[1]!.id,
                },
              ],
            }),
          );
        }
        if (url.includes(`/resources/${SAMPLE_NODES[1]!.id}/dependencies`)) {
          return Promise.resolve(
            okEnvelope({
              resource: {
                ...SAMPLE_NODES[1],
                name: "orders-db",
                monthlyCostUsd: "100.00",
                tags: [],
                metadata: {},
                createdAt: "2026-12-18T08:00:00.000Z",
                updatedAt: "2026-12-18T09:00:00.000Z",
              },
              dependencies: [],
              dependents: [
                {
                  id: SAMPLE_NODES[0]!.id,
                  name: "api-gateway",
                  provider: "AWS",
                  type: "API_SERVICE",
                  environment: "PRODUCTION",
                  region: "us-east-1",
                  status: "HEALTHY",
                },
              ],
              dependencyCount: 0,
              dependentCount: 1,
            }),
          );
        }
        if (url.includes(`/resources/${SAMPLE_NODES[1]!.id}/impact`)) {
          return Promise.resolve(
            okEnvelope({
              origin: {
                id: SAMPLE_NODES[1]!.id,
                name: "orders-db",
                provider: "AWS",
                type: "DATABASE",
                environment: "PRODUCTION",
                region: "us-east-1",
                status: "CRITICAL",
              },
              summary: {
                totalAffected: 1,
                directlyAffected: 1,
                indirectlyAffected: 0,
                maximumDepth: 1,
              },
              affectedResources: [
                {
                  id: SAMPLE_NODES[0]!.id,
                  name: "api-gateway",
                  provider: "AWS",
                  type: "API_SERVICE",
                  environment: "PRODUCTION",
                  region: "us-east-1",
                  status: "HEALTHY",
                  distance: 1,
                  impactType: "DIRECT",
                },
              ],
            }),
          );
        }

        return Promise.resolve(okEnvelope(null));
      }),
    );

    renderApp({
      initialEntries: [`/topology?resourceId=${SAMPLE_NODES[1]!.id}`],
      seedUser: TEST_AUTH_USER,
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Service Topology" }),
      ).toBeInTheDocument();
    });

    expect(await screen.findByText("Used By (1)")).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Fit View" }).length,
    ).toBeGreaterThanOrEqual(1);
    // Desktop side inspector is inline, not an obstructing modal dialog
    expect(
      screen.queryByRole("dialog", { name: /Node & Edge Inspector/i }),
    ).not.toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: /Highlight Impact/i })[0]!);
    expect(
      screen.getAllByRole("button", { name: /Highlighting Impact/i }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("button", { name: "Fit Impact" }).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: "Reset Highlight" })).toBeInTheDocument();
  });
});
