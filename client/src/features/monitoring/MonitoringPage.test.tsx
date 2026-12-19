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
      timestamp: "2026-12-19T10:00:00.000Z",
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("MonitoringPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders S3 daily storage capacity monitoring cleanly for S3-only accounts with refresh confirmation", async () => {
    const user = userEvent.setup();
    let refreshed = false;

    const s3Snapshot = {
      resourceId: "65f1a2b3c4d5e6f7a8b9c333",
      resourceName: "infralens-prod-artifacts",
      resourceType: "S3",
      externalResourceId: "infralens-prod-artifacts",
      connectionId: "65f1a2b3c4d5e6f7a8b9c111",
      region: "ap-south-1",
      observedStatus: "UNKNOWN",
      coverageStatus: "CAPACITY_METRICS_ONLY",
      stale: false,
      partialData: false,
      s3StorageClassCoverageNote:
        "BucketSizeBytes queries StandardStorage only to avoid overlapping storage-class totals; NumberOfObjects queries AllStorageTypes.",
      observedAt: "2026-12-18T00:00:00.000Z",
      fetchedAt: "2026-12-19T10:00:00.000Z",
      expiresAt: "2026-12-19T10:15:00.000Z",
      metrics: [
        {
          id: "BucketSizeBytes",
          metricName: "BucketSizeBytes",
          label: "Bucket Size (StandardStorage)",
          namespace: "AWS/S3",
          stat: "Average",
          unit: "Bytes",
          hasData: true,
          latestValue: 10485760,
          latestTimestamp: "2026-12-18T00:00:00.000Z",
          averageValue: 10485760,
          maxValue: 10485760,
          partialData: false,
          datapoints: [
            { timestamp: "2026-12-17T00:00:00.000Z", value: 10485760 },
            { timestamp: "2026-12-18T00:00:00.000Z", value: 10485760 },
          ],
        },
        {
          id: "NumberOfObjects",
          metricName: "NumberOfObjects",
          label: "Object Count (AllStorageTypes)",
          namespace: "AWS/S3",
          stat: "Average",
          unit: "Count",
          hasData: true,
          latestValue: 142,
          latestTimestamp: "2026-12-18T00:00:00.000Z",
          averageValue: 142,
          maxValue: 142,
          partialData: false,
          datapoints: [
            { timestamp: "2026-12-17T00:00:00.000Z", value: 140 },
            { timestamp: "2026-12-18T00:00:00.000Z", value: 142 },
          ],
        },
      ],
      evaluations: [],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();

        if (url.endsWith("/auth/me")) {
          return okEnvelope({ user: TEST_AUTH_USER });
        }
        if (url.endsWith("/cloud/connections")) {
          return okEnvelope({
            config: {
              enabled: true,
              provider: "AWS",
              mode: "assume_role",
              defaultRegion: "ap-south-1",
              allowedRegions: ["ap-south-1"],
              allowlistConfigured: true,
              previewTtlMinutes: 15,
              cloudWatchEnabled: true,
            },
            connections: [
              {
                id: "65f1a2b3c4d5e6f7a8b9c111",
                provider: "AWS",
                displayName: "AWS S3 Dev",
                maskedAccountId: "****9012",
                roleConfigured: true,
                externalId: "infralens-1234",
                regions: ["ap-south-1"],
                status: "CONNECTED",
                createdAt: "2026-12-19T08:00:00.000Z",
                updatedAt: "2026-12-19T08:00:00.000Z",
              },
            ],
          });
        }
        if (url.includes("/monitoring/refresh") && method === "POST") {
          refreshed = true;
          return okEnvelope({
            enabled: true,
            integrationEnabled: true,
            cacheTtlMinutes: 15,
            thresholds: { cpuWarningPercent: 70, cpuCriticalPercent: 90 },
            budget: {
              dateKey: "2026-12-19",
              requestsUsed: 1,
              requestsLimit: 50,
              requestsRemaining: 49,
              metricQueriesUsed: 2,
            },
            summary: {
              totalMonitoredResources: 1,
              healthy: 0,
              warning: 0,
              critical: 0,
              unknown: 1,
              stale: 0,
            },
            lastRefreshedAt: "2026-12-19T10:00:00.000Z",
            resources: [s3Snapshot],
          });
        }
        if (url.includes("/monitoring") && method === "GET") {
          return okEnvelope({
            enabled: true,
            integrationEnabled: true,
            cacheTtlMinutes: 15,
            thresholds: { cpuWarningPercent: 70, cpuCriticalPercent: 90 },
            budget: {
              dateKey: "2026-12-19",
              requestsUsed: refreshed ? 1 : 0,
              requestsLimit: 50,
              requestsRemaining: refreshed ? 49 : 50,
              metricQueriesUsed: refreshed ? 2 : 0,
            },
            summary: refreshed
              ? {
                  totalMonitoredResources: 1,
                  healthy: 0,
                  warning: 0,
                  critical: 0,
                  unknown: 1,
                  stale: 0,
                }
              : {
                  totalMonitoredResources: 0,
                  healthy: 0,
                  warning: 0,
                  critical: 0,
                  unknown: 0,
                  stale: 0,
                },
            resources: refreshed ? [s3Snapshot] : [],
          });
        }
        return okEnvelope(null);
      }),
    );

    renderApp({ initialEntries: ["/monitoring"], seedUser: TEST_AUTH_USER });

    const refreshBtn = await screen.findByRole(
      "button",
      { name: /^Refresh Metrics$/i },
      { timeout: 10000 },
    );
    await user.click(refreshBtn);

    expect(
      await screen.findByText(/Confirm AWS CloudWatch Metrics Refresh/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Refresh CloudWatch Metrics/i }));

    await waitFor(() => {
      expect(screen.getByText("infralens-prod-artifacts")).toBeInTheDocument();
    });
    expect(screen.getByText("Health Unverified")).toBeInTheDocument();
    expect(screen.getByText("Capacity Metrics Available")).toBeInTheDocument();
    expect(screen.getByText("10.00 MiB")).toBeInTheDocument();
    expect(screen.getByText("142")).toBeInTheDocument();
  });
});
