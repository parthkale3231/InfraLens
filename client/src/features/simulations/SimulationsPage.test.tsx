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

describe("SimulationsPage, global banner, and recovery workflow", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("displays global active simulation banner, overlay table separating recorded vs simulated status, and recovery confirmation", async () => {
    const user = userEvent.setup();
    const simulationId = "65f1a2b3c4d5e6f7a8b9c700";
    const targetResourceId = "65f1a2b3c4d5e6f7a8b9c100";

    const activeSim = {
      id: simulationId,
      incidentId: simulationId,
      incidentNumber: "INC-0042",
      incidentStatus: "OPEN",
      incidentSeverity: "P1",
      status: "ACTIVE",
      type: "RESOURCE_FAILURE",
      targetResourceId,
      targetResourceSnapshot: {
        id: targetResourceId,
        name: "payments-db",
        environment: "PRODUCTION",
        type: "DATABASE",
        provider: "AWS",
      },
      startedAt: "2026-12-18T09:30:00.000Z",
      impactSummary: {
        totalAffected: 1,
        directlyAffected: 1,
        indirectlyAffected: 0,
        maximumDepth: 1,
      },
    };

    const overlay = {
      summary: {
        totalResources: 2,
        failedCount: 1,
        impactedCount: 1,
        unaffectedCount: 0,
      },
      resources: [
        {
          resourceId: targetResourceId,
          name: "payments-db",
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
          resourceId: "65f1a2b3c4d5e6f7a8b9c200",
          name: "checkout-api",
          type: "API_SERVICE",
          provider: "AWS",
          environment: "PRODUCTION",
          region: "us-east-1",
          recordedStatus: "HEALTHY",
          simulationState: "IMPACTED",
          effectiveStatus: "CRITICAL",
          dependencyDistance: 1,
          impactType: "DIRECT",
        },
      ],
    };

    let recovered = false;

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();

        if (url.endsWith("/auth/me")) {
          return okEnvelope({ user: TEST_AUTH_USER });
        }
        if (url.includes(`/simulations/${simulationId}/recover`) && method === "POST") {
          recovered = true;
          return okEnvelope({
            simulation: {
              ...activeSim,
              status: "RECOVERED",
              recoveredAt: "2026-12-18T10:00:00.000Z",
              durationMs: 1_800_000,
              recoveryNote: "Cleared drill.",
            },
            overlay: null,
            incidentStatus: "OPEN",
            incidentRemainsOpen: true,
            timelineNoteAppended: false,
            note: "Simulation recovered without modifying recorded inventory health.",
          });
        }
        if (url.includes("/simulations/active")) {
          return okEnvelope(
            recovered
              ? { simulation: null, overlay: null }
              : { simulation: activeSim, overlay },
          );
        }
        if (url.includes("/simulations")) {
          return okEnvelope({
            simulations: [
              recovered
                ? {
                    ...activeSim,
                    status: "RECOVERED",
                    recoveredAt: "2026-12-18T10:00:00.000Z",
                    durationMs: 1_800_000,
                  }
                : activeSim,
            ],
            pagination: {
              page: 1,
              limit: 10,
              total: 1,
              totalPages: 1,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          });
        }

        return okEnvelope(null);
      }),
    );

    renderApp({ initialEntries: ["/simulations"], seedUser: TEST_AUTH_USER });

    // Global banner inside AppShell
    expect(await screen.findByText("Simulation Overlay Active")).toBeInTheDocument();
    expect(await screen.findByText("Live Simulation Overlay")).toBeInTheDocument();

    // Recorded HEALTHY + overlay FAILED / IMPACTED appear distinctly
    expect(screen.getAllByText("Healthy").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Failed").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Impacted").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "Recover Simulation" }));
    await user.click(screen.getByRole("button", { name: "Confirm Recovery" }));

    await waitFor(() => {
      expect(screen.getByText("Simulation overlay cleared")).toBeInTheDocument();
    });
    expect(
      screen.getByText(/Incident timeline capacity was already full/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Continue incident investigation" }),
    ).toHaveAttribute("href", `/incidents/${simulationId}`);
  });

  it("serializes only supported simulation query parameters (omitting targetResourceId) and exposes accessible overlay table markup", async () => {
    const user = userEvent.setup();
    const listRequestUrls: string[] = [];
    const simulationId = "65f1a2b3c4d5e6f7a8b9c701";
    const targetResourceId = "65f1a2b3c4d5e6f7a8b9c101";

    const simRecord = {
      id: simulationId,
      incidentId: simulationId,
      incidentNumber: "INC-0043",
      incidentStatus: "OPEN",
      incidentSeverity: "P1",
      status: "ACTIVE",
      type: "RESOURCE_FAILURE",
      targetResourceId,
      targetResourceSnapshot: {
        id: targetResourceId,
        name: "orders-db",
        environment: "PRODUCTION",
        type: "DATABASE",
        provider: "AWS",
      },
      startedAt: "2026-12-18T09:30:00.000Z",
      impactSummary: {
        totalAffected: 0,
        directlyAffected: 0,
        indirectlyAffected: 0,
        maximumDepth: 0,
      },
    };

    const overlay = {
      summary: {
        totalResources: 1,
        failedCount: 1,
        impactedCount: 0,
        unaffectedCount: 0,
      },
      resources: [
        {
          resourceId: targetResourceId,
          name: "orders-db",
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
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/auth/me")) {
          return okEnvelope({ user: TEST_AUTH_USER });
        }
        if (url.includes("/simulations/active")) {
          return okEnvelope({ simulation: simRecord, overlay });
        }
        if (url.includes("/simulations")) {
          listRequestUrls.push(url);
          return okEnvelope({
            simulations: [simRecord],
            pagination: {
              page: 1,
              limit: 10,
              total: 1,
              totalPages: 1,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          });
        }
        return okEnvelope(null);
      }),
    );

    renderApp({
      initialEntries: ["/simulations?status=ACTIVE&page=2"],
      seedUser: TEST_AUTH_USER,
    });

    const overlayTable = await screen.findByRole("table", {
      name: "Active simulation overlay status by resource",
    });
    expect(overlayTable).toBeInTheDocument();
    expect(
      overlayTable.querySelectorAll('thead th[scope="col"]').length,
    ).toBeGreaterThanOrEqual(6);

    const initialListUrl = new URL(listRequestUrls[0]!, "http://localhost");
    expect(initialListUrl.searchParams.get("status")).toBe("ACTIVE");
    expect(initialListUrl.searchParams.get("page")).toBe("2");
    expect(initialListUrl.searchParams.get("limit")).toBe("10");
    expect(initialListUrl.searchParams.has("targetResourceId")).toBe(false);

    await user.selectOptions(
      screen.getByLabelText("Filter simulations by status"),
      "RECOVERED",
    );

    await waitFor(() => {
      const latest = new URL(
        listRequestUrls[listRequestUrls.length - 1]!,
        "http://localhost",
      );
      expect(latest.searchParams.get("status")).toBe("RECOVERED");
      expect(latest.searchParams.get("page")).toBe("1");
      expect(latest.searchParams.has("targetResourceId")).toBe(false);
    });
  });
});
