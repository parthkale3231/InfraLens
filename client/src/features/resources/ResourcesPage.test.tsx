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

const SAMPLE_RESOURCE = {
  id: "65f1a2b3c4d5e6f7a8b9c111",
  name: "checkout-api",
  provider: "AWS",
  type: "API_SERVICE",
  environment: "PRODUCTION",
  region: "us-east-1",
  status: "HEALTHY",
  monthlyCostUsd: "299.99",
  tags: ["checkout", "tier-1"],
  metadata: { team: "payments" },
  createdAt: "2026-12-18T08:00:00.000Z",
  updatedAt: "2026-12-18T09:00:00.000Z",
};

describe("ResourcesPage and CRUD flows", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders resources, shows active simulation overlay badges separately, creates resources, and handles dependency deletion guard", async () => {
    const user = userEvent.setup();
    let createdPayload: unknown = null;

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();

        if (url.endsWith("/auth/me")) {
          return okEnvelope({ user: TEST_AUTH_USER });
        }
        if (url.includes("/resources/stats")) {
          return okEnvelope({
            totalResources: 1,
            healthyResources: 1,
            warningResources: 0,
            criticalResources: 0,
            unknownResources: 0,
            healthPercentage: 100,
            monthlyCostUsd: "299.99",
            annualCostUsd: "3599.88",
            byProvider: { AWS: 1 },
            byEnvironment: { PRODUCTION: 1 },
            byType: { API_SERVICE: 1 },
          });
        }
        if (url.includes("/simulations/active")) {
          return okEnvelope({
            simulation: {
              id: "65f1a2b3c4d5e6f7a8b9c999",
              incidentId: "65f1a2b3c4d5e6f7a8b9c999",
              incidentNumber: "INC-0010",
              incidentStatus: "OPEN",
              incidentSeverity: "P1",
              status: "ACTIVE",
              type: "RESOURCE_FAILURE",
              targetResourceId: "65f1a2b3c4d5e6f7a8b9c888",
              targetResourceSnapshot: {
                id: "65f1a2b3c4d5e6f7a8b9c888",
                name: "orders-db",
                environment: "PRODUCTION",
                type: "DATABASE",
                provider: "AWS",
              },
              startedAt: "2026-12-18T09:50:00.000Z",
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
                  resourceId: SAMPLE_RESOURCE.id,
                  name: SAMPLE_RESOURCE.name,
                  type: SAMPLE_RESOURCE.type,
                  provider: SAMPLE_RESOURCE.provider,
                  environment: SAMPLE_RESOURCE.environment,
                  region: SAMPLE_RESOURCE.region,
                  recordedStatus: "HEALTHY",
                  simulationState: "IMPACTED",
                  effectiveStatus: "CRITICAL",
                  dependencyDistance: 1,
                  impactType: "DIRECT",
                },
              ],
            },
          });
        }
        if (url.includes("/resources") && method === "POST") {
          createdPayload = JSON.parse(String(init?.body ?? "{}"));
          return okEnvelope(
            {
              resource: {
                ...SAMPLE_RESOURCE,
                id: "65f1a2b3c4d5e6f7a8b9c777",
                name: "billing-worker",
                monthlyCostUsd: "45.50",
              },
            },
            201,
          );
        }
        if (url.includes(`/resources/${SAMPLE_RESOURCE.id}`) && method === "DELETE") {
          return errorEnvelope(
            "Resource has existing dependencies",
            "RESOURCE_HAS_DEPENDENCIES",
            409,
          );
        }
        if (url.includes("/resources")) {
          return okEnvelope({
            resources: [SAMPLE_RESOURCE],
            pagination: {
              page: 1,
              limit: 12,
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

    renderApp({ initialEntries: ["/resources"], seedUser: TEST_AUTH_USER });

    await waitFor(() => {
      expect(screen.getAllByText("checkout-api").length).toBeGreaterThan(0);
    });

    // Recorded HEALTHY badge and non-destructive simulation IMPACTED badge both appear.
    expect(screen.getAllByText("Healthy").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Impacted").length).toBeGreaterThan(0);

    // Open Add Resource drawer & submit new resource
    await user.click(screen.getByRole("button", { name: /Add Resource/i }));
    await user.type(screen.getByLabelText("Resource Name"), "billing-worker");
    const costInput = screen.getByLabelText("Monthly Cost (USD)");
    await user.clear(costInput);
    await user.type(costInput, "45.50");
    await user.click(screen.getByRole("button", { name: "Create Resource" }));

    await waitFor(() => {
      expect(createdPayload).toMatchObject({
        name: "billing-worker",
        monthlyCostUsd: "45.50",
      });
    });
    expect(createdPayload).not.toHaveProperty("description");

    // Trigger Delete Resource -> expects RESOURCE_HAS_DEPENDENCIES Topology recovery link
    await user.click(screen.getByRole("button", { name: "Delete checkout-api" }));
    await user.click(screen.getByRole("button", { name: "Delete Resource" }));

    expect(
      await screen.findByText(/Remove connected dependency edges before deleting/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Open Topology to disconnect dependency edges/i }),
    ).toHaveAttribute("href", `/topology?resourceId=${SAMPLE_RESOURCE.id}`);
  });

  it("handles optional creation, whitespace normalization, and explicit PATCH clearing for resource descriptions", async () => {
    const user = userEvent.setup();
    const postPayloads: Array<Record<string, unknown>> = [];
    const patchPayloads: Array<Record<string, unknown>> = [];

    let storedResource: Record<string, unknown> = {
      ...SAMPLE_RESOURCE,
      description: "Initial checkout service",
    };

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();

        if (url.endsWith("/auth/me")) {
          return okEnvelope({ user: TEST_AUTH_USER });
        }
        if (url.includes("/resources/stats")) {
          return okEnvelope({
            totalResources: 1,
            healthyResources: 1,
            warningResources: 0,
            criticalResources: 0,
            unknownResources: 0,
            healthPercentage: 100,
            monthlyCostUsd: "299.99",
            annualCostUsd: "3599.88",
            byProvider: { AWS: 1 },
            byEnvironment: { PRODUCTION: 1 },
            byType: { API_SERVICE: 1 },
          });
        }
        if (url.includes("/simulations/active")) {
          return okEnvelope({ simulation: null, overlay: null });
        }
        if (url.includes(`/resources/${SAMPLE_RESOURCE.id}`) && method === "PATCH") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          patchPayloads.push(body);
          storedResource = {
            ...storedResource,
            ...body,
            updatedAt: "2026-12-18T11:00:00.000Z",
          };
          return okEnvelope({ resource: storedResource });
        }
        if (url.includes("/resources") && method === "POST") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          postPayloads.push(body);
          return okEnvelope(
            {
              resource: {
                ...SAMPLE_RESOURCE,
                id: `65f1a2b3c4d5e6f7a8b9c70${postPayloads.length}`,
                ...body,
              },
            },
            201,
          );
        }
        if (url.includes("/resources")) {
          return okEnvelope({
            resources: [storedResource],
            pagination: {
              page: 1,
              limit: 12,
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

    renderApp({ initialEntries: ["/resources"], seedUser: TEST_AUTH_USER });

    await waitFor(() => {
      expect(screen.getAllByText("checkout-api").length).toBeGreaterThan(0);
    });

    // 1. Whitespace-only description during creation omits optional description field.
    await user.click(screen.getByRole("button", { name: /Add Resource/i }));
    await user.type(screen.getByLabelText("Resource Name"), "queue-consumer");
    await user.type(screen.getByLabelText("Description (optional)"), "    ");
    await user.click(screen.getByRole("button", { name: "Create Resource" }));

    await waitFor(() => {
      expect(postPayloads).toHaveLength(1);
    });
    expect(postPayloads[0]).not.toHaveProperty("description");

    // 2. Updating an existing description trims surrounding whitespace cleanly in PATCH payload.
    await user.click(screen.getByRole("button", { name: "Edit checkout-api" }));
    const editDescInput = screen.getByLabelText("Description (optional)");
    expect(editDescInput).toHaveValue("Initial checkout service");
    await user.clear(editDescInput);
    await user.type(editDescInput, "  Handles primary checkout traffic  ");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(patchPayloads).toHaveLength(1);
    });
    expect(patchPayloads[0]).toMatchObject({
      description: "Handles primary checkout traffic",
    });

    // 3. Clearing an existing description explicitly sends empty string in PATCH payload.
    await user.click(screen.getByRole("button", { name: "Edit checkout-api" }));
    const clearDescInput = screen.getByLabelText("Description (optional)");
    expect(clearDescInput).toHaveValue("Handles primary checkout traffic");
    await user.clear(clearDescInput);
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(patchPayloads).toHaveLength(2);
    });
    expect(patchPayloads[1]).toHaveProperty("description", "");

    // Verify reopened edit form reflects persisted empty description after refetch.
    await user.click(screen.getByRole("button", { name: "Edit checkout-api" }));
    expect(screen.getByLabelText("Description (optional)")).toHaveValue("");

    // 4. Whitespace-only edit also normalizes to explicit empty string "" in PATCH payload.
    await user.type(screen.getByLabelText("Description (optional)"), "   ");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(patchPayloads).toHaveLength(3);
    });
    expect(patchPayloads[2]).toHaveProperty("description", "");
  });

  it("displays AWS_IMPORT source, stale warning, unset cost estimate, read-only cloud fields, and non-destructive delete notice", async () => {
    const user = userEvent.setup();
    const awsImportedResource = {
      ...SAMPLE_RESOURCE,
      id: "65f1a2b3c4d5e6f7a8b9c333",
      name: "orders-ec2-node",
      type: "EC2",
      status: "UNKNOWN",
      monthlyCostUsd: "0.00",
      costEstimateSet: false,
      source: "CLOUD_IMPORT",
      externalResourceId: "i-0111222333",
      providerState: "running",
      syncStatus: "STALE",
      lastSyncedAt: "2026-12-18T10:00:00.000Z",
    };

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/auth/me")) {
          return okEnvelope({ user: TEST_AUTH_USER });
        }
        if (url.includes("/resources/stats")) {
          return okEnvelope({
            totalResources: 1,
            healthyResources: 0,
            warningResources: 0,
            criticalResources: 0,
            unknownResources: 1,
            healthPercentage: 0,
            monthlyCostUsd: "0.00",
            annualCostUsd: "0.00",
            byProvider: { AWS: 1 },
            byEnvironment: { PRODUCTION: 1 },
            byType: { EC2: 1 },
          });
        }
        if (url.includes("/simulations/active")) {
          return okEnvelope({ simulation: null, overlay: null });
        }
        if (url.includes("/resources")) {
          return okEnvelope({
            resources: [awsImportedResource],
            pagination: {
              page: 1,
              limit: 12,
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

    renderApp({ initialEntries: ["/resources"], seedUser: TEST_AUTH_USER });

    expect((await screen.findAllByText("orders-ec2-node")).length).toBeGreaterThanOrEqual(
      1,
    );
    expect(screen.getAllByText("AWS Import").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Stale").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Unset estimate").length).toBeGreaterThanOrEqual(1);

    // Edit drawer locks cloud-managed Provider, Resource Type, and Region
    await user.click(screen.getByRole("button", { name: "Edit orders-ec2-node" }));
    expect(screen.getByLabelText("Provider")).toBeDisabled();
    expect(screen.getByLabelText("Resource Type")).toBeDisabled();
    expect(screen.getByLabelText("Region / Location")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    // Delete dialog clarifies AWS resource is not removed
    await user.click(screen.getByRole("button", { name: "Delete orders-ec2-node" }));
    expect(
      await screen.findByText(
        /Your actual AWS resource will NOT be deleted or modified/i,
      ),
    ).toBeInTheDocument();
  });
});
