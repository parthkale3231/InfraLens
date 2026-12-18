import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, TEST_AUTH_USER } from "@/test/renderWithProviders.tsx";

function okEnvelope<T>(data: T, status = 200): Response {
  return new Response(
    JSON.stringify({
      success: true,
      message: "OK",
      data,
      timestamp: "2026-12-18T10:00:00.000Z",
    }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

function errorEnvelope(message: string, code: string, status: number): Response {
  return new Response(
    JSON.stringify({
      success: false,
      message,
      code,
      timestamp: "2026-12-18T10:00:00.000Z",
    }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

describe("IncidentsPage and IncidentDetailPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("separates Manual vs Simulation KPI scopes clearly on IncidentsPage", async () => {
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
        if (url.includes("/incidents/stats?source=SIMULATION")) {
          return Promise.resolve(
            okEnvelope({
              totalIncidents: 2,
              activeIncidents: 0,
              openIncidents: 0,
              investigatingIncidents: 0,
              mitigatedIncidents: 0,
              resolvedIncidents: 2,
              activeCriticalIncidents: 0,
              severityDistribution: { P1: 2, P2: 0, P3: 0, P4: 0 },
              meanTimeToResolutionMs: 30_000,
            }),
          );
        }
        if (url.includes("/incidents/stats?source=MANUAL")) {
          return Promise.resolve(
            okEnvelope({
              totalIncidents: 1,
              activeIncidents: 1,
              openIncidents: 1,
              investigatingIncidents: 0,
              mitigatedIncidents: 0,
              resolvedIncidents: 0,
              activeCriticalIncidents: 0,
              severityDistribution: { P1: 0, P2: 1, P3: 0, P4: 0 },
              meanTimeToResolutionMs: null,
            }),
          );
        }
        if (url.includes("/incidents")) {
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

    renderApp({ initialEntries: ["/incidents"], seedUser: TEST_AUTH_USER });

    expect(
      await screen.findByText(/Manual Operational Incidents \(Default\)/i),
    ).toBeInTheDocument();
    expect(await screen.findByText("MTTR (Manual)")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Simulation KPIs" }));

    expect(await screen.findByText("MTTR (Simulation)")).toBeInTheDocument();
    expect(await screen.findByText("30s")).toBeInTheDocument();
  });

  it("preserves snapshot history when origin resource is deleted and supports lifecycle transitions + notes", async () => {
    const user = userEvent.setup();
    const incidentId = "65f1a2b3c4d5e6f7a8b9c555";
    const originId = "65f1a2b3c4d5e6f7a8b9c111";

    let currentStatus: "OPEN" | "INVESTIGATING" = "OPEN";
    const timeline = [
      {
        id: "evt-1",
        type: "INCIDENT_CREATED",
        timestamp: "2026-12-18T09:00:00.000Z",
        actorId: TEST_AUTH_USER.id,
        message: "Latency spike detected on payments-db.",
        newStatus: "OPEN",
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();

        if (url.endsWith("/auth/me")) {
          return okEnvelope({ user: TEST_AUTH_USER });
        }
        if (url.includes("/simulations/active")) {
          return okEnvelope({ simulation: null, overlay: null });
        }
        if (url.includes(`/resources/${originId}`)) {
          return errorEnvelope("Resource not found", "RESOURCE_NOT_FOUND", 404);
        }
        if (url.includes(`/incidents/${incidentId}/status`) && method === "PATCH") {
          currentStatus = "INVESTIGATING";
          timeline.push({
            id: "evt-2",
            type: "INVESTIGATION_STARTED",
            timestamp: "2026-12-18T09:05:00.000Z",
            actorId: TEST_AUTH_USER.id,
            message: "Investigating connection pool limits.",
            newStatus: "INVESTIGATING",
          });
          return okEnvelope({
            incident: {
              id: incidentId,
              incidentNumber: "INC-0012",
              title: "Payments DB connection saturation",
              description: "Connection pool exhausted",
              severity: "P1",
              status: currentStatus,
              source: "MANUAL",
              originResourceId: originId,
              originResourceSnapshot: {
                id: originId,
                name: "payments-db-legacy",
                environment: "PRODUCTION",
                type: "DATABASE",
                provider: "AWS",
              },
              impactSnapshot: {
                capturedAt: "2026-12-18T09:00:00.000Z",
                originResourceId: originId,
                originResourceName: "payments-db-legacy",
                originEnvironment: "PRODUCTION",
                originResourceType: "DATABASE",
                originProvider: "AWS",
                totalAffected: 1,
                directlyAffected: 1,
                indirectlyAffected: 0,
                maximumDepth: 1,
                affectedResources: [
                  {
                    resourceId: "65f1a2b3c4d5e6f7a8b9c222",
                    name: "checkout-api",
                    distance: 1,
                    impactType: "DIRECT",
                  },
                ],
              },
              timeline,
              openedAt: "2026-12-18T09:00:00.000Z",
              investigationStartedAt: "2026-12-18T09:05:00.000Z",
              reopenedCount: 0,
              createdAt: "2026-12-18T09:00:00.000Z",
              updatedAt: "2026-12-18T09:05:00.000Z",
            },
          });
        }
        if (url.includes(`/incidents/${incidentId}/notes`) && method === "POST") {
          const body = JSON.parse(String(init?.body ?? "{}")) as { message: string };
          const event = {
            id: "evt-3",
            type: "NOTE_ADDED",
            timestamp: "2026-12-18T09:10:00.000Z",
            actorId: TEST_AUTH_USER.id,
            message: body.message,
            newStatus: currentStatus,
          };
          timeline.push(event);
          return okEnvelope({ incidentId, timelineCount: timeline.length, event }, 201);
        }
        if (url.includes(`/incidents/${incidentId}`)) {
          return okEnvelope({
            incident: {
              id: incidentId,
              incidentNumber: "INC-0012",
              title: "Payments DB connection saturation",
              description: "Connection pool exhausted",
              severity: "P1",
              status: currentStatus,
              source: "MANUAL",
              originResourceId: originId,
              originResourceSnapshot: {
                id: originId,
                name: "payments-db-legacy",
                environment: "PRODUCTION",
                type: "DATABASE",
                provider: "AWS",
              },
              impactSnapshot: {
                capturedAt: "2026-12-18T09:00:00.000Z",
                originResourceId: originId,
                originResourceName: "payments-db-legacy",
                originEnvironment: "PRODUCTION",
                originResourceType: "DATABASE",
                originProvider: "AWS",
                totalAffected: 1,
                directlyAffected: 1,
                indirectlyAffected: 0,
                maximumDepth: 1,
                affectedResources: [
                  {
                    resourceId: "65f1a2b3c4d5e6f7a8b9c222",
                    name: "checkout-api",
                    distance: 1,
                    impactType: "DIRECT",
                  },
                ],
              },
              timeline,
              openedAt: "2026-12-18T09:00:00.000Z",
              reopenedCount: 0,
              createdAt: "2026-12-18T09:00:00.000Z",
              updatedAt: "2026-12-18T09:00:00.000Z",
            },
          });
        }

        return okEnvelope(null);
      }),
    );

    renderApp({
      initialEntries: [`/incidents/${incidentId}`],
      seedUser: TEST_AUTH_USER,
    });

    expect(
      await screen.findByRole("heading", {
        name: /INC-0012: Payments DB connection saturation/i,
      }),
    ).toBeInTheDocument();

    expect(
      await screen.findByText(/Origin resource deleted from live inventory/i),
    ).toBeInTheDocument();
    expect(screen.getByText("checkout-api")).toBeInTheDocument();

    // Transition OPEN -> INVESTIGATING
    await user.click(screen.getByRole("button", { name: "Start Investigation" }));
    await user.click(screen.getByRole("button", { name: "Confirm Transition" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Mark Mitigated/i })).toBeInTheDocument();
    });

    // Add investigation note
    await user.type(
      screen.getByLabelText("Investigation note"),
      "Restarted idle read replicas.",
    );
    await user.click(screen.getByRole("button", { name: "Add Note" }));

    expect(await screen.findByText("Restarted idle read replicas.")).toBeInTheDocument();
    expect(screen.getByText("Impact at Incident Creation")).toBeInTheDocument();
  });
});
