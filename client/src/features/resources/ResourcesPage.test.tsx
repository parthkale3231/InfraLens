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

  it("displays separated AWS provider presence, S3 Health Unverified, CloudWatch observed/stale/unmonitored health, and accessible Details popover", async () => {
    const user = userEvent.setup();

    const s3Resource = {
      id: "65f1a2b3c4d5e6f7a8b9c301",
      name: "infralens-prod-artifacts",
      provider: "AWS",
      type: "S3",
      environment: "PRODUCTION",
      region: "ap-south-1",
      status: "UNKNOWN",
      monthlyCostUsd: "0.00",
      costEstimateSet: false,
      source: "CLOUD_IMPORT",
      providerState: "bucket-present",
      syncStatus: "SYNCED",
      lastSyncedAt: "2026-12-19T09:50:00.000Z",
      monitoring: {
        hasSnapshot: true,
        observedStatus: "UNKNOWN",
        coverageStatus: "CAPACITY_METRICS_ONLY",
        stale: false,
        partialData: false,
        observedAt: "2026-12-19T00:00:00.000Z",
        fetchedAt: "2026-12-19T09:55:00.000Z",
        expiresAt: "2026-12-19T10:10:00.000Z",
        evaluations: [],
        metricsSummary: [
          {
            id: "BucketSizeBytes",
            label: "Bucket Size (StandardStorage)",
            latestValue: 10485760,
            unit: "Bytes",
            hasData: true,
            stat: "Average",
          },
        ],
      },
      tags: [],
      metadata: { awsResourceId: "infralens-prod-artifacts" },
      createdAt: "2026-12-18T08:00:00.000Z",
      updatedAt: "2026-12-19T09:50:00.000Z",
    };

    const ec2ObservedResource = {
      id: "65f1a2b3c4d5e6f7a8b9c302",
      name: "checkout-ec2-node",
      provider: "AWS",
      type: "EC2",
      environment: "PRODUCTION",
      region: "ap-south-1",
      status: "HEALTHY",
      monthlyCostUsd: "0.00",
      costEstimateSet: false,
      source: "CLOUD_IMPORT",
      providerState: "running",
      syncStatus: "SYNCED",
      lastSyncedAt: "2026-12-19T09:50:00.000Z",
      monitoring: {
        hasSnapshot: true,
        observedStatus: "CRITICAL",
        lastEvaluatedStatus: "CRITICAL",
        coverageStatus: "MONITORING_AVAILABLE",
        stale: false,
        partialData: false,
        observedAt: "2026-12-19T09:55:00.000Z",
        fetchedAt: "2026-12-19T09:56:00.000Z",
        expiresAt: "2026-12-19T10:11:00.000Z",
        evaluations: [
          {
            metric: "CPUUtilization",
            observedValue: 94.2,
            unit: "%",
            threshold: 90,
            thresholdOperator: ">=",
            windowDescription: "2 consecutive 5-minute intervals",
            severity: "CRITICAL",
            observedAt: "2026-12-19T09:55:00.000Z",
            summary: "Sustained CPU utilization at 94.2%.",
          },
        ],
        metricsSummary: [],
      },
      tags: [],
      metadata: { awsResourceId: "i-ec2obs01" },
      createdAt: "2026-12-18T08:00:00.000Z",
      updatedAt: "2026-12-19T09:50:00.000Z",
    };

    const rdsStaleResource = {
      id: "65f1a2b3c4d5e6f7a8b9c303",
      name: "orders-rds-stale",
      provider: "AWS",
      type: "RDS",
      environment: "PRODUCTION",
      region: "ap-south-1",
      status: "UNKNOWN",
      monthlyCostUsd: "0.00",
      costEstimateSet: false,
      source: "CLOUD_IMPORT",
      providerState: "available",
      syncStatus: "SYNCED",
      lastSyncedAt: "2026-12-19T09:00:00.000Z",
      monitoring: {
        hasSnapshot: true,
        observedStatus: "STALE",
        lastEvaluatedStatus: "WARNING",
        coverageStatus: "MONITORING_AVAILABLE",
        stale: true,
        partialData: false,
        observedAt: "2026-12-19T08:30:00.000Z",
        fetchedAt: "2026-12-19T08:35:00.000Z",
        expiresAt: "2026-12-19T08:50:00.000Z",
        evaluations: [],
        metricsSummary: [],
      },
      tags: [],
      metadata: { awsResourceId: "orders-rds-stale" },
      createdAt: "2026-12-18T08:00:00.000Z",
      updatedAt: "2026-12-19T09:00:00.000Z",
    };

    const unmonitoredEc2 = {
      id: "65f1a2b3c4d5e6f7a8b9c304",
      name: "batch-ec2-unobserved",
      provider: "AWS",
      type: "EC2",
      environment: "PRODUCTION",
      region: "ap-south-1",
      status: "UNKNOWN",
      monthlyCostUsd: "0.00",
      costEstimateSet: false,
      source: "CLOUD_IMPORT",
      providerState: "stopped",
      syncStatus: "SYNCED",
      lastSyncedAt: "2026-12-19T09:50:00.000Z",
      monitoring: {
        hasSnapshot: false,
        observedStatus: "UNKNOWN",
        coverageStatus: "NOT_MONITORED",
        stale: false,
        partialData: false,
        evaluations: [],
        metricsSummary: [],
      },
      tags: [],
      metadata: { awsResourceId: "i-unobs04" },
      createdAt: "2026-12-18T08:00:00.000Z",
      updatedAt: "2026-12-19T09:50:00.000Z",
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
            totalResources: 4,
            healthyResources: 1,
            warningResources: 0,
            criticalResources: 0,
            unknownResources: 3,
            observedHealthResources: 1,
            healthCoveragePercentage: 25,
            healthPercentage: 25,
            monthlyCostUsd: "0.00",
            annualCostUsd: "0.00",
            costEstimatedResources: 0,
            unsetCostResources: 4,
            costCoveragePercentage: 0,
            byProvider: { AWS: 4 },
            byEnvironment: { PRODUCTION: 4 },
            byType: { S3: 1, EC2: 2, RDS: 1 },
          });
        }
        if (url.includes("/simulations/active")) {
          return okEnvelope({ simulation: null, overlay: null });
        }
        if (url.includes("/resources")) {
          return okEnvelope({
            resources: [
              s3Resource,
              ec2ObservedResource,
              rdsStaleResource,
              unmonitoredEc2,
            ],
            pagination: {
              page: 1,
              limit: 12,
              total: 4,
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

    expect(
      (await screen.findAllByText("infralens-prod-artifacts")).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Present").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Health Unverified").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("No Observation").length).toBeGreaterThanOrEqual(1);

    // Open S3 health details popover -> shows Capacity Metrics Available & separated indicators
    const s3DetailsBtns = screen.getAllByRole("button", {
      name: /Inspect health details for infralens-prod-artifacts/i,
    });
    await user.click(s3DetailsBtns[0]!);
    expect(await screen.findByText("Capacity Metrics Available")).toBeInTheDocument();
    expect(screen.getByText("AWS Provider State")).toBeInTheDocument();
    expect(screen.getByText("Last Successful Sync")).toBeInTheDocument();

    // Open EC2 health details popover -> shows CPUUtilization threshold evidence
    const ec2DetailsBtns = screen.getAllByRole("button", {
      name: /Inspect health details for checkout-ec2-node/i,
    });
    await user.click(ec2DetailsBtns[0]!);
    expect(
      await screen.findByText(/Sustained CPU utilization at 94\.2%/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Threshold >= 90%/i)).toBeInTheDocument();

    // Edit drawer clarifies manual recorded health preservation separately from AWS telemetry
    await user.click(
      screen.getByRole("button", { name: "Edit infralens-prod-artifacts" }),
    );
    expect(
      await screen.findByText(/Manual assessment preserved across AWS cloud sync/i),
    ).toBeInTheDocument();
  });

  it("serializes source filtering (MANUAL, CLOUD_IMPORT, and All Sources), resets pagination, and combines with other filters", async () => {
    const user = userEvent.setup();
    const recordedUrls: string[] = [];

    const manualResource = {
      ...SAMPLE_RESOURCE,
      id: "65f1a2b3c4d5e6f7a8b9c401",
      name: "manual-checkout-api",
      source: "MANUAL",
      status: "CRITICAL",
      environment: "PRODUCTION",
      provider: "AWS",
    };

    const importedResource = {
      ...SAMPLE_RESOURCE,
      id: "65f1a2b3c4d5e6f7a8b9c402",
      name: "aws-imported-ec2",
      type: "EC2",
      source: "CLOUD_IMPORT",
      status: "UNKNOWN",
      environment: "STAGING",
      provider: "AWS",
      providerState: "running",
      syncStatus: "SYNCED",
      externalResourceId: "i-0abc123",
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
            totalResources: 2,
            healthyResources: 0,
            warningResources: 0,
            criticalResources: 1,
            unknownResources: 1,
            observedHealthResources: 1,
            healthCoveragePercentage: 50,
            healthPercentage: 0,
            monthlyCostUsd: "299.99",
            annualCostUsd: "3599.88",
            byProvider: { AWS: 2 },
            byEnvironment: { PRODUCTION: 1, STAGING: 1 },
            byType: { API_SERVICE: 1, EC2: 1 },
          });
        }
        if (url.includes("/simulations/active")) {
          return okEnvelope({ simulation: null, overlay: null });
        }
        if (url.includes("/resources")) {
          recordedUrls.push(url);
          const parsed = new URL(url, "http://localhost");
          const sourceParam = parsed.searchParams.get("source");
          const resources =
            sourceParam === "CLOUD_IMPORT"
              ? [importedResource]
              : sourceParam === "MANUAL"
                ? [manualResource]
                : [manualResource, importedResource];

          return okEnvelope({
            resources,
            pagination: {
              page: Number(parsed.searchParams.get("page") ?? "1"),
              limit: 12,
              total: resources.length,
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
      initialEntries: ["/resources?source=CLOUD_IMPORT&page=2"],
      seedUser: TEST_AUTH_USER,
    });

    expect(
      (await screen.findAllByText("aws-imported-ec2")).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("manual-checkout-api")).not.toBeInTheDocument();

    const firstResourceRequest = new URL(recordedUrls[0]!, "http://localhost");
    expect(firstResourceRequest.searchParams.get("source")).toBe("CLOUD_IMPORT");
    expect(firstResourceRequest.searchParams.get("page")).toBe("2");

    // Switching Source to MANUAL resets page to 1 and serializes source=MANUAL
    const sourceSelect = screen.getByLabelText("Filter by resource source");
    expect(sourceSelect).toHaveValue("CLOUD_IMPORT");

    await user.selectOptions(sourceSelect, "MANUAL");
    expect(
      (await screen.findAllByText("manual-checkout-api")).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("aws-imported-ec2")).not.toBeInTheDocument();

    const manualRequest = new URL(
      recordedUrls[recordedUrls.length - 1]!,
      "http://localhost",
    );
    expect(manualRequest.searchParams.get("source")).toBe("MANUAL");
    expect(manualRequest.searchParams.get("page")).toBe("1");

    // Selecting All Sources omits `source` from outgoing request and shows mixed results
    await user.selectOptions(sourceSelect, "");
    expect(
      (await screen.findAllByText("aws-imported-ec2")).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("manual-checkout-api").length).toBeGreaterThanOrEqual(1);

    const allSourcesRequest = new URL(
      recordedUrls[recordedUrls.length - 1]!,
      "http://localhost",
    );
    expect(allSourcesRequest.searchParams.has("source")).toBe(false);

    // Combining source with provider, environment, status, and search filters
    await user.selectOptions(sourceSelect, "CLOUD_IMPORT");
    await user.selectOptions(screen.getByLabelText("Filter by provider"), "AWS");
    await user.selectOptions(
      screen.getByLabelText("Filter by environment"),
      "PRODUCTION",
    );
    await user.selectOptions(
      screen.getByLabelText("Filter by health status"),
      "CRITICAL",
    );
    await user.type(screen.getByLabelText("Search resources"), "checkout");

    await waitFor(() => {
      const latest = new URL(recordedUrls[recordedUrls.length - 1]!, "http://localhost");
      expect(latest.searchParams.get("source")).toBe("CLOUD_IMPORT");
      expect(latest.searchParams.get("provider")).toBe("AWS");
      expect(latest.searchParams.get("environment")).toBe("PRODUCTION");
      expect(latest.searchParams.get("status")).toBe("CRITICAL");
      expect(latest.searchParams.get("search")).toBe("checkout");
      expect(latest.searchParams.get("page")).toBe("1");
    });
  });
});
