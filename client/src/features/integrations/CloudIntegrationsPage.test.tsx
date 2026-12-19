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

describe("CloudIntegrationsPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders disabled integration state clearly without breaking the console", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/auth/me")) {
          return okEnvelope({ user: TEST_AUTH_USER });
        }
        if (url.includes("/cloud/connections")) {
          return okEnvelope({
            config: {
              enabled: false,
              provider: "AWS",
              mode: "assume_role",
              defaultRegion: "ap-south-1",
              allowedRegions: ["ap-south-1", "us-east-1"],
              allowlistConfigured: false,
              previewTtlMinutes: 15,
            },
            connections: [],
          });
        }
        return okEnvelope(null);
      }),
    );

    renderApp({ initialEntries: ["/integrations"], seedUser: TEST_AUTH_USER });

    expect(
      await screen.findByText("AWS Cloud Integration Is Disabled"),
    ).toBeInTheDocument();
    expect(screen.getByText("Microsoft Azure")).toBeInTheDocument();
    expect(screen.getAllByText("Future Integration").length).toBeGreaterThanOrEqual(2);
  });

  it("runs the 5-step AWS setup wizard, surfaces verify errors cleanly, discovers with filters/import, syncs, and disconnects safely", async () => {
    const user = userEvent.setup();
    const connId = "65f1a2b3c4d5e6f7a8b9c777";
    let connectionState: Record<string, unknown> | null = null;
    let importPayload: unknown = null;
    let verifyAttempts = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();

        if (url.endsWith("/auth/me")) {
          return okEnvelope({ user: TEST_AUTH_USER });
        }

        if (url.endsWith("/cloud/connections") && method === "GET") {
          return okEnvelope({
            config: {
              enabled: true,
              provider: "AWS",
              mode: "assume_role",
              defaultRegion: "ap-south-1",
              allowedRegions: ["ap-south-1", "us-east-1"],
              allowlistConfigured: true,
              previewTtlMinutes: 15,
            },
            connections: connectionState ? [connectionState] : [],
          });
        }

        if (url.endsWith("/cloud/connections") && method === "POST") {
          connectionState = {
            id: connId,
            provider: "AWS",
            displayName: "AWS Core Production",
            roleConfigured: false,
            externalId: "infralens-aabbccddeeff0011223344556677889900112233",
            regions: ["ap-south-1"],
            status: "PENDING",
            importedResourceCount: 0,
            createdAt: "2026-12-18T10:00:00.000Z",
            updatedAt: "2026-12-18T10:00:00.000Z",
          };
          return okEnvelope(
            {
              connection: connectionState,
              setupTemplate: {
                sourcePrincipalArn: "arn:aws:iam::111122223333:role/InfraLensSource",
                readOnlyActions: ["ec2:DescribeInstances", "rds:DescribeDBInstances"],
                trustPolicyJson: '{"ExternalId":"infralens-aabbcc"}',
                permissionsPolicyJson: '{"Effect":"Allow"}',
              },
            },
            201,
          );
        }

        if (url.endsWith(`/cloud/connections/${connId}/verify`) && method === "POST") {
          verifyAttempts += 1;
          if (verifyAttempts === 1) {
            return errorEnvelope("STS access denied", "AWS_ACCESS_DENIED", 403);
          }
          connectionState = {
            ...connectionState,
            maskedAccountId: "****9012",
            roleConfigured: true,
            status: "CONNECTED",
            lastVerifiedAt: "2026-12-18T10:05:00.000Z",
          };
          return okEnvelope({
            connection: connectionState,
            verification: {
              verifiedAccountId: "123456789012",
              verifiedAt: "2026-12-18T10:05:00.000Z",
              serviceChecks: [
                {
                  service: "EC2",
                  region: "ap-south-1",
                  status: "SUCCEEDED",
                  discoveredCount: 1,
                  message: "Discovered 1 EC2 instance.",
                },
                {
                  service: "RDS",
                  region: "ap-south-1",
                  status: "ACCESS_DENIED",
                  discoveredCount: 0,
                  message: "Read-only permission denied while checking AWS RDS.",
                },
              ],
            },
          });
        }

        if (url.endsWith(`/cloud/connections/${connId}/discover`) && method === "POST") {
          return okEnvelope({
            previewToken: "prev-1234567890abcdef1234567890",
            expiresAt: "2026-12-18T10:20:00.000Z",
            partialFailure: true,
            warningCode: "AWS_DISCOVERY_PARTIAL",
            regionsChecked: ["ap-south-1"],
            serviceChecks: [
              {
                service: "EC2",
                region: "ap-south-1",
                status: "SUCCEEDED",
                discoveredCount: 2,
                message: "Discovered 2 instances",
              },
              {
                service: "RDS",
                region: "ap-south-1",
                status: "ACCESS_DENIED",
                discoveredCount: 0,
                message: "Access denied",
              },
            ],
            resources: [
              {
                discoveryKey: "AWS:123456789012:ap-south-1:EC2:i-0111",
                name: "edge-ec2-node",
                provider: "AWS",
                type: "EC2",
                region: "ap-south-1",
                cloudAccountId: "123456789012",
                cloudScope: "ap-south-1",
                externalResourceId: "i-0111",
                providerState: "running",
                status: "UNKNOWN",
                monthlyCostUsd: "0.00",
                costEstimateSet: false,
                tags: [],
                metadata: {},
                alreadyImported: false,
              },
              {
                discoveryKey: "AWS:123456789012:global:S3:logs-bucket",
                name: "logs-bucket",
                provider: "AWS",
                type: "S3",
                region: "ap-south-1",
                cloudAccountId: "123456789012",
                cloudScope: "global",
                externalResourceId: "logs-bucket",
                providerState: "bucket-present",
                status: "UNKNOWN",
                monthlyCostUsd: "0.00",
                costEstimateSet: false,
                tags: [],
                metadata: {},
                alreadyImported: true,
                existingResourceId: "65f1a2b3c4d5e6f7a8b9c222",
              },
            ],
          });
        }

        if (url.endsWith(`/cloud/connections/${connId}/import`) && method === "POST") {
          importPayload = JSON.parse(String(init?.body ?? "{}"));
          connectionState = {
            ...connectionState,
            importedResourceCount: 1,
          };
          return okEnvelope(
            {
              importedCount: 1,
              alreadyImportedCount: 0,
              resources: [],
            },
            201,
          );
        }

        if (url.endsWith(`/cloud/connections/${connId}/sync`) && method === "POST") {
          connectionState = {
            ...connectionState,
            lastSuccessfulSyncAt: "2026-12-18T10:12:00.000Z",
            lastSyncSummary: {
              discovered: 2,
              imported: 0,
              updated: 1,
              unchanged: 0,
              stale: 1,
              failed: 0,
              skipped: 1,
            },
          };
          return okEnvelope({
            connection: connectionState,
            partialFailure: false,
            summary: connectionState.lastSyncSummary,
            serviceChecks: [],
            staleResourceIds: ["res-stale"],
          });
        }

        if (
          url.endsWith(`/cloud/connections/${connId}/disconnect`) &&
          method === "POST"
        ) {
          connectionState = {
            ...connectionState,
            roleConfigured: false,
            status: "DISCONNECTED",
          };
          return okEnvelope({
            connection: connectionState,
            disconnectedResourceCount: 1,
          });
        }

        return okEnvelope(null);
      }),
    );

    renderApp({ initialEntries: ["/integrations"], seedUser: TEST_AUTH_USER });

    // Launch Connect AWS wizard
    await user.click((await screen.findAllByRole("button", { name: "Connect AWS" }))[0]!);
    await user.type(
      screen.getByLabelText("Connection Display Name"),
      "AWS Core Production",
    );
    await user.click(
      screen.getByRole("button", { name: /Generate External ID & IAM Policy/i }),
    );

    // Step 2: Shows unique External ID and Trust Policy JSON (never asks for secret access keys)
    expect(
      await screen.findByText("infralens-aabbccddeeff0011223344556677889900112233"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Secret Access Key/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Continue to Role ARN" }));
    await user.type(
      screen.getByLabelText("Target AWS IAM Role ARN"),
      "arn:aws:iam::123456789012:role/InfraLensReadOnlyRole",
    );

    // First verify surfaces error cleanly without losing dialog state
    await user.click(screen.getByRole("button", { name: "Verify Connection" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/AWS denied AssumeRole/i);

    // Retry verify succeeds & displays per-service checks
    await user.click(screen.getByRole("button", { name: "Verify Connection" }));
    expect(
      await screen.findByText(/Verified delegated role access for account/i),
    ).toBeInTheDocument();
    expect(screen.getByText("AWS RDS (ap-south-1)")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Proceed to Discovery" }));
    await user.click(screen.getByRole("button", { name: "Discover Resources" }));

    // Preview table renders partial warning, Ready vs Already Imported badges, and environment picker
    expect(
      await screen.findByText("Partial AWS Discovery Completed"),
    ).toBeInTheDocument();
    expect(screen.getByText("edge-ec2-node")).toBeInTheDocument();
    expect(screen.getByText("Already Imported")).toBeInTheDocument();
    const discoveryTable = screen.getByRole("table", {
      name: "Discovered AWS resources available for import",
    });
    expect(discoveryTable.querySelectorAll('thead th[scope="col"]')).toHaveLength(7);
    expect(screen.getByRole("link", { name: "View Imported Resources" })).toHaveAttribute(
      "href",
      "/resources?source=CLOUD_IMPORT",
    );

    await user.selectOptions(screen.getByLabelText("Target Env:"), "TESTING");
    await user.click(screen.getByRole("button", { name: /Import Selected \(1\)/i }));

    await waitFor(() => {
      expect(importPayload).toEqual({
        previewToken: "prev-1234567890abcdef1234567890",
        selectedResourceKeys: ["AWS:123456789012:ap-south-1:EC2:i-0111"],
        environment: "TESTING",
      });
    });

    // Run Sync Now & assert sync summary metrics render
    await user.click(await screen.findByRole("button", { name: "Sync Now" }));
    expect(await screen.findByText("Updated 1")).toBeInTheDocument();
    expect(screen.getByText("Stale 1")).toBeInTheDocument();

    // Disconnect safely
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(
      await screen.findByText(/real AWS resources remain intact/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Disconnect AWS" }));

    expect(await screen.findByText("Disconnected")).toBeInTheDocument();
  });
});
