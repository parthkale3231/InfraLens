import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

describe("OverviewPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders live resource & manual incident KPIs alongside active simulation notice without altering recorded counts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input) => {
        const url = typeof input === "string" ? input : input.toString();

        if (url.endsWith("/auth/me")) {
          return Promise.resolve(okEnvelope({ user: TEST_AUTH_USER }));
        }
        if (url.includes("/health")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                success: true,
                message: "InfraLens API is running",
                environment: "test",
                timestamp: "2026-12-18T10:00:00.000Z",
                uptime: 420,
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
          );
        }
        if (url.includes("/resources/stats")) {
          return Promise.resolve(
            okEnvelope({
              totalResources: 12,
              healthyResources: 9,
              warningResources: 2,
              criticalResources: 1,
              unknownResources: 0,
              healthPercentage: 75,
              monthlyCostUsd: "1840.00",
              annualCostUsd: "22080.00",
              byProvider: { AWS: 8, GCP: 4 },
              byEnvironment: { PRODUCTION: 10, STAGING: 2 },
              byType: { API_SERVICE: 6, DATABASE: 6 },
            }),
          );
        }
        if (url.includes("/incidents/stats")) {
          return Promise.resolve(
            okEnvelope({
              totalIncidents: 4,
              activeIncidents: 2,
              openIncidents: 1,
              investigatingIncidents: 1,
              mitigatedIncidents: 0,
              resolvedIncidents: 2,
              activeCriticalIncidents: 1,
              severityDistribution: { P1: 1, P2: 2, P3: 1, P4: 0 },
              meanTimeToResolutionMs: 185_000,
            }),
          );
        }
        if (url.includes("/resources?")) {
          return Promise.resolve(
            okEnvelope({
              resources: [
                {
                  id: "65f1a2b3c4d5e6f7a8b9c111",
                  name: "orders-db-primary",
                  provider: "AWS",
                  type: "DATABASE",
                  environment: "PRODUCTION",
                  region: "us-east-1",
                  status: "CRITICAL",
                  monthlyCostUsd: "420.00",
                  tags: ["tier-1"],
                  metadata: {},
                  createdAt: "2026-12-18T08:00:00.000Z",
                  updatedAt: "2026-12-18T09:00:00.000Z",
                },
              ],
              pagination: {
                page: 1,
                limit: 5,
                total: 1,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false,
              },
            }),
          );
        }
        if (url.includes("/incidents?")) {
          return Promise.resolve(
            okEnvelope({
              incidents: [
                {
                  id: "65f1a2b3c4d5e6f7a8b9c222",
                  incidentNumber: "INC-0007",
                  title: "Orders DB latency spike",
                  description: "Queries timing out",
                  severity: "P1",
                  status: "INVESTIGATING",
                  source: "MANUAL",
                  originResourceId: "65f1a2b3c4d5e6f7a8b9c111",
                  originResourceSnapshot: {
                    id: "65f1a2b3c4d5e6f7a8b9c111",
                    name: "orders-db-primary",
                    environment: "PRODUCTION",
                    type: "DATABASE",
                    provider: "AWS",
                  },
                  impactSummary: {
                    totalAffected: 3,
                    directlyAffected: 2,
                    indirectlyAffected: 1,
                    maximumDepth: 2,
                    capturedAt: "2026-12-18T09:15:00.000Z",
                  },
                  timelineCount: 2,
                  openedAt: "2026-12-18T09:15:00.000Z",
                  reopenedCount: 0,
                  createdAt: "2026-12-18T09:15:00.000Z",
                  updatedAt: "2026-12-18T09:20:00.000Z",
                },
              ],
              pagination: {
                page: 1,
                limit: 5,
                total: 1,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false,
              },
            }),
          );
        }
        if (url.includes("/simulations/active")) {
          return Promise.resolve(
            okEnvelope({
              simulation: {
                id: "65f1a2b3c4d5e6f7a8b9c333",
                incidentId: "65f1a2b3c4d5e6f7a8b9c333",
                incidentNumber: "INC-0008",
                incidentStatus: "OPEN",
                incidentSeverity: "P1",
                status: "ACTIVE",
                type: "RESOURCE_FAILURE",
                targetResourceId: "65f1a2b3c4d5e6f7a8b9c444",
                targetResourceSnapshot: {
                  id: "65f1a2b3c4d5e6f7a8b9c444",
                  name: "redis-cache",
                  environment: "PRODUCTION",
                  type: "REDIS",
                  provider: "AWS",
                },
                startedAt: "2026-12-18T09:50:00.000Z",
                impactSummary: {
                  totalAffected: 2,
                  directlyAffected: 2,
                  indirectlyAffected: 0,
                  maximumDepth: 1,
                },
              },
              overlay: null,
            }),
          );
        }

        return Promise.resolve(okEnvelope(null));
      }),
    );

    const user = userEvent.setup();
    renderApp({ initialEntries: ["/overview"], seedUser: TEST_AUTH_USER });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Operations Overview" }),
      ).toBeInTheDocument();
    });

    expect(await screen.findByText("$1,840.00")).toBeInTheDocument();
    expect(screen.getByText("Estimated Monthly Cost")).toBeInTheDocument();
    expect(screen.getAllByText("12").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("3m 5s")).toBeInTheDocument();
    expect(screen.getByText("orders-db-primary")).toBeInTheDocument();
    expect(screen.getByText("INC-0007")).toBeInTheDocument();
    expect(
      screen.getByText(/Simulation Overlay Running on redis-cache/i),
    ).toBeInTheDocument();

    // Verify Provider vs Environment separation toggle works cleanly
    const envToggle = await screen.findByRole(
      "button",
      { name: "Environment" },
      { timeout: 8000 },
    );
    await user.click(envToggle);
    expect(envToggle).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("Inventory by Environment")).toBeInTheDocument();
  });

  it("renders onboarding card, Add Resource CTAs, and N/A MTTR for an empty workspace", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input) => {
        const url = typeof input === "string" ? input : input.toString();

        if (url.endsWith("/auth/me")) {
          return Promise.resolve(okEnvelope({ user: TEST_AUTH_USER }));
        }
        if (url.includes("/health")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                success: true,
                message: "InfraLens API is running",
                environment: "test",
                timestamp: "2026-12-18T10:00:00.000Z",
                uptime: 120,
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
          );
        }
        if (url.includes("/resources/stats")) {
          return Promise.resolve(
            okEnvelope({
              totalResources: 0,
              healthyResources: 0,
              warningResources: 0,
              criticalResources: 0,
              unknownResources: 0,
              healthPercentage: 0,
              monitoringCoverage: {
                supportedResources: 6,
                monitoredResources: 6,
                healthVerifiedResources: 0,
                capacityOnlyResources: 6,
                insufficientSignalResources: 0,
                staleSnapshotResources: 0,
                unmonitoredResources: 0,
                coveragePercentage: 100,
              },
              monthlyCostUsd: "0.00",
              annualCostUsd: "0.00",
              byProvider: {},
              byEnvironment: {},
              byType: {},
            }),
          );
        }
        if (url.includes("/incidents/stats")) {
          return Promise.resolve(
            okEnvelope({
              totalIncidents: 0,
              activeIncidents: 0,
              openIncidents: 0,
              investigatingIncidents: 0,
              mitigatedIncidents: 0,
              resolvedIncidents: 0,
              activeCriticalIncidents: 0,
              severityDistribution: { P1: 0, P2: 0, P3: 0, P4: 0 },
              meanTimeToResolutionMs: null,
            }),
          );
        }
        if (url.includes("/resources?")) {
          return Promise.resolve(
            okEnvelope({
              resources: [],
              pagination: {
                page: 1,
                limit: 8,
                total: 0,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false,
              },
            }),
          );
        }
        if (url.includes("/incidents?")) {
          return Promise.resolve(
            okEnvelope({
              incidents: [],
              pagination: {
                page: 1,
                limit: 6,
                total: 0,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false,
              },
            }),
          );
        }
        if (url.includes("/simulations/active")) {
          return Promise.resolve(okEnvelope({ simulation: null, overlay: null }));
        }
        return Promise.resolve(okEnvelope(null));
      }),
    );

    renderApp({ initialEntries: ["/overview"], seedUser: TEST_AUTH_USER });

    expect(
      await screen.findByText("Welcome to your InfraLens workspace"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Add First Resource/i })).toHaveAttribute(
      "href",
      "/resources?action=create",
    );
    expect(screen.getByText("N/A")).toBeInTheDocument();
  });

  it("displays explicit Unknown Health and No estimates available when all imported S3 resources lack observations, alongside separate cached AWS spend", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input) => {
        const url = typeof input === "string" ? input : input.toString();

        if (url.endsWith("/auth/me")) {
          return Promise.resolve(okEnvelope({ user: TEST_AUTH_USER }));
        }
        if (url.includes("/health")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                success: true,
                message: "InfraLens API is running",
                environment: "test",
                timestamp: "2026-12-19T10:00:00.000Z",
                uptime: 420,
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
          );
        }
        if (url.includes("/resources/stats")) {
          return Promise.resolve(
            okEnvelope({
              totalResources: 6,
              healthyResources: 0,
              warningResources: 0,
              criticalResources: 0,
              unknownResources: 6,
              observedHealthResources: 0,
              healthCoveragePercentage: 0,
              healthPercentage: 0,
              monitoringCoverage: {
                supportedResources: 6,
                monitoredResources: 6,
                healthVerifiedResources: 0,
                capacityOnlyResources: 6,
                insufficientSignalResources: 0,
                staleSnapshotResources: 0,
                unmonitoredResources: 0,
                coveragePercentage: 100,
              },
              monthlyCostUsd: "0.00",
              annualCostUsd: "0.00",
              costEstimatedResources: 0,
              unsetCostResources: 6,
              costCoveragePercentage: 0,
              cachedAwsCostSummary: {
                available: true,
                connectionId: "65f1a2b3c4d5e6f7a8b9c111",
                connectionName: "AWS Sandbox",
                maskedAccountId: "****9012",
                currency: "USD",
                multiCurrencyDetected: false,
                currentMonthToDateAmount: "14.25",
                estimated: true,
                fetchedAt: "2026-12-19T09:30:00.000Z",
                stale: false,
              },
              byProvider: { AWS: 6 },
              byEnvironment: { DEVELOPMENT: 6 },
              byType: { S3: 6 },
            }),
          );
        }
        if (url.includes("/incidents/stats")) {
          return Promise.resolve(
            okEnvelope({
              totalIncidents: 0,
              activeIncidents: 0,
              openIncidents: 0,
              investigatingIncidents: 0,
              mitigatedIncidents: 0,
              resolvedIncidents: 0,
              activeCriticalIncidents: 0,
              severityDistribution: { P1: 0, P2: 0, P3: 0, P4: 0 },
              meanTimeToResolutionMs: null,
            }),
          );
        }
        if (url.includes("/resources?")) {
          return Promise.resolve(
            okEnvelope({
              resources: [],
              pagination: {
                page: 1,
                limit: 5,
                total: 0,
                totalPages: 0,
                hasNextPage: false,
                hasPreviousPage: false,
              },
            }),
          );
        }
        if (url.includes("/incidents?")) {
          return Promise.resolve(
            okEnvelope({
              incidents: [],
              pagination: {
                page: 1,
                limit: 5,
                total: 0,
                totalPages: 0,
                hasNextPage: false,
                hasPreviousPage: false,
              },
            }),
          );
        }
        if (url.includes("/simulations/active")) {
          return Promise.resolve(okEnvelope({ simulation: null, overlay: null }));
        }
        return Promise.resolve(okEnvelope(null));
      }),
    );

    renderApp({ initialEntries: ["/overview"], seedUser: TEST_AUTH_USER });

    expect(
      (await screen.findAllByText("No health observations available")).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/0% recorded healthy/i)).not.toBeInTheDocument();
    expect(screen.getByText("Healthy Resources")).toBeInTheDocument();
    expect(screen.getByText("Warning Resources")).toBeInTheDocument();
    expect(screen.getAllByText("Critical Resources").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Unknown Health")).toBeInTheDocument();
    expect(screen.getByText("Monitoring Coverage")).toBeInTheDocument();
    expect(screen.getByText("6/6")).toBeInTheDocument();
    expect(screen.getByText(/100% covered · 0 health · 6 capacity/i)).toBeInTheDocument();
    expect(screen.getByText("No estimates available")).toBeInTheDocument();
    expect(screen.getByText(/0 of 6 resources have estimates/i)).toBeInTheDocument();
    expect(
      screen.getByText(/AWS Account Expenditure \(Cached\): \$14.25/i),
    ).toBeInTheDocument();
  });
});
