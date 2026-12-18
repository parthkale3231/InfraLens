import {
  ROOT_CAUSE_ANALYSIS_METHOD,
  ROOT_CAUSE_EVIDENCE_SOURCE,
  ROOT_CAUSE_INCIDENT_SCOPE,
} from "@infralens/shared";
import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, TEST_AUTH_USER } from "@/test/renderWithProviders.tsx";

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

describe("RootCausePage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders ranked rule-based candidates, shortest paths, and evidence limitations for resource RCA", async () => {
    const resourceId = "65f1a2b3c4d5e6f7a8b9c100";
    const candidateId = "65f1a2b3c4d5e6f7a8b9c200";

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
        if (url.includes(`/resources/${resourceId}/root-cause`)) {
          return Promise.resolve(
            okEnvelope({
              analysisMethod: ROOT_CAUSE_ANALYSIS_METHOD,
              analysisStatus: "CANDIDATES_FOUND",
              analyzedAt: "2026-12-18T10:00:00.000Z",
              evidenceSource: ROOT_CAUSE_EVIDENCE_SOURCE,
              origin: {
                id: resourceId,
                name: "checkout-api",
                type: "API_SERVICE",
                provider: "AWS",
                environment: "PRODUCTION",
                status: "WARNING",
                region: "us-east-1",
              },
              summary: {
                reachableDependencies: 2,
                criticalDependencies: 1,
                warningDependencies: 0,
                healthyDependencies: 1,
                unknownDependencies: 0,
                totalCandidates: 1,
              },
              primaryCandidate: {
                resourceId: candidateId,
                name: "orders-postgres",
                type: "DATABASE",
                provider: "AWS",
                environment: "PRODUCTION",
                region: "us-east-1",
                status: "CRITICAL",
                evidenceOrigin: "RECORDED_HEALTH",
                distance: 1,
                relationship: "DIRECT",
                investigationPriority: "HIGH",
                dependencyPath: [
                  { id: resourceId, name: "checkout-api" },
                  { id: candidateId, name: "orders-postgres" },
                ],
                evidence: [
                  "orders-postgres has a recorded CRITICAL health status.",
                  "checkout-api directly depends on orders-postgres.",
                ],
                recommendations: [
                  "Check connection pool utilization and replication lag on orders-postgres.",
                ],
              },
              candidates: [
                {
                  resourceId: candidateId,
                  name: "orders-postgres",
                  type: "DATABASE",
                  provider: "AWS",
                  environment: "PRODUCTION",
                  region: "us-east-1",
                  status: "CRITICAL",
                  evidenceOrigin: "RECORDED_HEALTH",
                  distance: 1,
                  relationship: "DIRECT",
                  investigationPriority: "HIGH",
                  dependencyPath: [
                    { id: resourceId, name: "checkout-api" },
                    { id: candidateId, name: "orders-postgres" },
                  ],
                  evidence: [
                    "orders-postgres has a recorded CRITICAL health status.",
                    "checkout-api directly depends on orders-postgres.",
                  ],
                  recommendations: [
                    "Check connection pool utilization and replication lag on orders-postgres.",
                  ],
                },
              ],
              evidenceLimitations: [
                "Analysis traverses outgoing dependencies within PRODUCTION only.",
              ],
              originRecommendations: [
                "Verify upstream retry and circuit breaker configuration on checkout-api.",
              ],
            }),
          );
        }
        if (url.includes("/resources?")) {
          return Promise.resolve(
            okEnvelope({
              resources: [],
              pagination: {
                page: 1,
                limit: 12,
                total: 0,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false,
              },
            }),
          );
        }
        return Promise.resolve(okEnvelope(null));
      }),
    );

    renderApp({
      initialEntries: [`/root-cause?resourceId=${resourceId}`],
      seedUser: TEST_AUTH_USER,
    });

    expect(await screen.findByText("Primary Suspect #1")).toBeInTheDocument();
    expect(screen.getAllByText("orders-postgres").length).toBeGreaterThan(0);
    expect(screen.getByText(/Deterministic Rule-Based Traversal/i)).toBeInTheDocument();
    expect(screen.getByText("Reachable Dependencies")).toBeInTheDocument();
    expect(screen.getByText("Plausible Candidates")).toBeInTheDocument();
    expect(screen.queryByText(/CRITICAL DEPS/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/Check connection pool utilization and replication lag/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/traverses outgoing dependencies within PRODUCTION only/i),
    ).toBeInTheDocument();
  });

  it("handles ORIGIN_RESOURCE_DELETED cleanly when inspecting an incident context", async () => {
    const incidentId = "65f1a2b3c4d5e6f7a8b9c555";
    const deletedOriginId = "65f1a2b3c4d5e6f7a8b9c111";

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
        if (url.includes(`/incidents/${incidentId}/root-cause`)) {
          return Promise.resolve(
            okEnvelope({
              analysisMethod: ROOT_CAUSE_ANALYSIS_METHOD,
              analysisScope: ROOT_CAUSE_INCIDENT_SCOPE,
              analysisAvailable: false,
              analysisStatus: "ORIGIN_RESOURCE_DELETED",
              evidenceSource: ROOT_CAUSE_EVIDENCE_SOURCE,
              analyzedAt: "2026-12-18T10:00:00.000Z",
              incident: {
                id: incidentId,
                incidentNumber: "INC-0099",
                severity: "P1",
                status: "OPEN",
                originResourceId: deletedOriginId,
                originResourceSnapshot: {
                  id: deletedOriginId,
                  name: "retired-service",
                  environment: "PRODUCTION",
                  type: "API_SERVICE",
                  provider: "AWS",
                },
                snapshotCapturedAt: "2026-12-18T08:00:00.000Z",
              },
              analysis: null,
              evidenceLimitations: [
                'Original resource "retired-service" has been deleted from inventory.',
              ],
            }),
          );
        }
        if (url.includes("/incidents?")) {
          return Promise.resolve(
            okEnvelope({
              incidents: [],
              pagination: {
                page: 1,
                limit: 12,
                total: 0,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false,
              },
            }),
          );
        }

        return Promise.resolve(okEnvelope(null));
      }),
    );

    renderApp({
      initialEntries: [`/root-cause?mode=incident&incidentId=${incidentId}`],
      seedUser: TEST_AUTH_USER,
    });

    expect(
      await screen.findByText(/Origin Resource Deleted from Inventory/i),
    ).toBeInTheDocument();
    expect(screen.getByText("INC-0099")).toBeInTheDocument();
  });

  it("defaults simulation mode toward impacted dependent services and offers non-simulation comparison", async () => {
    const simId = "65f1a2b3c4d5e6f7a8b9c777";
    const dbId = "65f1a2b3c4d5e6f7a8b9c111";
    const paymentsId = "65f1a2b3c4d5e6f7a8b9c222";

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input) => {
        const url = typeof input === "string" ? input : input.toString();

        if (url.endsWith("/auth/me")) {
          return Promise.resolve(okEnvelope({ user: TEST_AUTH_USER }));
        }
        if (url.includes("/simulations/active")) {
          return Promise.resolve(
            okEnvelope({
              simulation: {
                id: simId,
                incidentId: simId,
                incidentNumber: "INC-0005",
                incidentStatus: "OPEN",
                incidentSeverity: "P1",
                status: "ACTIVE",
                type: "RESOURCE_FAILURE",
                targetResourceId: dbId,
                targetResourceSnapshot: {
                  id: dbId,
                  name: "orders-db-primary",
                  environment: "PRODUCTION",
                  type: "DATABASE",
                  provider: "AWS",
                },
                startedAt: "2026-12-18T10:00:00.000Z",
                impactSummary: {
                  totalAffected: 1,
                  directlyAffected: 1,
                  indirectlyAffected: 0,
                  maximumDepth: 1,
                },
              },
              overlay: {
                summary: {
                  totalResources: 2,
                  failedCount: 1,
                  impactedCount: 1,
                  unaffectedCount: 0,
                },
                resources: [
                  {
                    resourceId: dbId,
                    name: "orders-db-primary",
                    type: "DATABASE",
                    provider: "AWS",
                    environment: "PRODUCTION",
                    region: "us-east-1",
                    recordedStatus: "HEALTHY",
                    simulationState: "FAILED",
                    effectiveStatus: "CRITICAL",
                    dependencyDistance: 0,
                    impactType: null,
                  },
                  {
                    resourceId: paymentsId,
                    name: "payments-service",
                    type: "DOCKER_CONTAINER",
                    provider: "AWS",
                    environment: "PRODUCTION",
                    region: "us-east-1",
                    recordedStatus: "HEALTHY",
                    simulationState: "IMPACTED",
                    effectiveStatus: "WARNING",
                    dependencyDistance: 1,
                    impactType: "DIRECT",
                  },
                ],
              },
            }),
          );
        }
        if (url.includes(`/simulations/${simId}/root-cause`)) {
          return Promise.resolve(
            okEnvelope({
              simulation: {
                id: simId,
                incidentId: simId,
                incidentNumber: "INC-0005",
                incidentStatus: "OPEN",
                incidentSeverity: "P1",
                status: "ACTIVE",
                type: "RESOURCE_FAILURE",
                targetResourceId: dbId,
                targetResourceSnapshot: {
                  id: dbId,
                  name: "orders-db-primary",
                  environment: "PRODUCTION",
                  type: "DATABASE",
                  provider: "AWS",
                },
                startedAt: "2026-12-18T10:00:00.000Z",
                impactSummary: {
                  totalAffected: 1,
                  directlyAffected: 1,
                  indirectlyAffected: 0,
                  maximumDepth: 1,
                },
              },
              analysis: {
                analysisMethod: ROOT_CAUSE_ANALYSIS_METHOD,
                analysisStatus: "CANDIDATES_FOUND",
                evidenceSource: ROOT_CAUSE_EVIDENCE_SOURCE,
                analyzedAt: "2026-12-18T10:00:00.000Z",
                origin: {
                  id: paymentsId,
                  name: "payments-service",
                  type: "DOCKER_CONTAINER",
                  provider: "AWS",
                  environment: "PRODUCTION",
                  status: "HEALTHY",
                  region: "us-east-1",
                },
                summary: {
                  reachableDependencies: 1,
                  criticalDependencies: 1,
                  warningDependencies: 0,
                  healthyDependencies: 0,
                  unknownDependencies: 0,
                  totalCandidates: 1,
                },
                primaryCandidate: {
                  resourceId: dbId,
                  name: "orders-db-primary",
                  type: "DATABASE",
                  provider: "AWS",
                  environment: "PRODUCTION",
                  region: "us-east-1",
                  status: "CRITICAL",
                  evidenceOrigin: "SIMULATED_FAILURE",
                  distance: 1,
                  relationship: "DIRECT",
                  investigationPriority: "HIGH",
                  dependencyPath: [
                    { id: paymentsId, name: "payments-service" },
                    { id: dbId, name: "orders-db-primary" },
                  ],
                  evidence: ["orders-db-primary is the active simulated failure origin."],
                  recommendations: ["Inspect database connections."],
                },
                candidates: [
                  {
                    resourceId: dbId,
                    name: "orders-db-primary",
                    type: "DATABASE",
                    provider: "AWS",
                    environment: "PRODUCTION",
                    region: "us-east-1",
                    status: "CRITICAL",
                    evidenceOrigin: "SIMULATED_FAILURE",
                    distance: 1,
                    relationship: "DIRECT",
                    investigationPriority: "HIGH",
                    dependencyPath: [
                      { id: paymentsId, name: "payments-service" },
                      { id: dbId, name: "orders-db-primary" },
                    ],
                    evidence: [
                      "orders-db-primary is the active simulated failure origin.",
                    ],
                    recommendations: ["Inspect database connections."],
                  },
                ],
                evidenceLimitations: ["Evaluated with active simulation overlay."],
                originRecommendations: [],
              },
              evidenceLimitations: ["Evaluated with active simulation overlay."],
            }),
          );
        }
        return Promise.resolve(okEnvelope(null));
      }),
    );

    renderApp({
      initialEntries: [`/root-cause?mode=simulation&simulationId=${simId}`],
      seedUser: TEST_AUTH_USER,
    });

    expect(await screen.findByText(/Simulated Failure State/i)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Compare against recorded health analysis/i }),
    ).toHaveAttribute("href", `/root-cause?mode=resource&resourceId=${paymentsId}`);
    expect(screen.getByText(/Impacted services:/i)).toBeInTheDocument();
  });
});
