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
      timestamp: "2026-12-19T10:00:00.000Z",
    }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

describe("CostAnalyticsPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders disabled Cost Explorer state cleanly without automatic billable requests", async () => {
    const postCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        if ((init?.method ?? "GET").toUpperCase() === "POST") {
          postCalls.push(url);
        }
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
              costExplorerEnabled: false,
            },
            connections: [
              {
                id: "65f1a2b3c4d5e6f7a8b9c111",
                provider: "AWS",
                displayName: "AWS Sandbox",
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
        if (url.includes("/costs")) {
          return okEnvelope({
            enabled: false,
            integrationEnabled: true,
            costExplorerRegion: "us-east-1",
            cacheTtlMinutes: 360,
            cacheState: "EMPTY",
            budget: {
              dateKey: "2026-12-19",
              requestsUsed: 0,
              requestsLimit: 10,
              requestsRemaining: 10,
              metricQueriesUsed: 0,
            },
            snapshot: null,
          });
        }
        return okEnvelope(null);
      }),
    );

    renderApp({ initialEntries: ["/costs"], seedUser: TEST_AUTH_USER });

    expect(
      await screen.findByText(
        "AWS Cost Explorer Feature Disabled",
        {},
        { timeout: 10000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("No Cached AWS Billing Data Yet")).toBeInTheDocument();
    expect(postCalls).toHaveLength(0);
  });

  it("requires explicit confirmation before refreshing and displays cached expenditure breakdown cleanly", async () => {
    const user = userEvent.setup();
    let refreshed = false;

    const cachedSnapshot = {
      connectionId: "65f1a2b3c4d5e6f7a8b9c111",
      maskedAccountId: "****9012",
      metric: "UnblendedCost",
      costExplorerRegion: "us-east-1",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-20",
      previousMonthStart: "2026-11-01",
      previousMonthEnd: "2026-12-01",
      comparablePeriodStart: "2026-11-01",
      comparablePeriodEnd: "2026-11-20",
      currency: "USD",
      multiCurrencyDetected: false,
      currenciesFound: ["USD"],
      currentMonthToDateAmount: "24.60",
      previousMonthTotalAmount: "18.00",
      previousComparableAmount: "0.00",
      comparableDeltaAmount: "24.60",
      comparableDeltaPercent: null,
      estimated: true,
      billedServicesCount: 2,
      dailyTrend: [
        { date: "2026-12-18", amount: "10.10", currency: "USD", estimated: false },
        { date: "2026-12-19", amount: "14.50", currency: "USD", estimated: true },
      ],
      serviceBreakdown: [
        {
          service: "Amazon Simple Storage Service",
          amount: "16.40",
          currency: "USD",
          sharePercent: 66.67,
          estimated: true,
        },
        {
          service: "AWS Cost Explorer",
          amount: "8.20",
          currency: "USD",
          sharePercent: 33.33,
          estimated: true,
        },
      ],
      emptyData: false,
      awsRequestsConsumed: 1,
      fetchedAt: "2026-12-19T10:00:00.000Z",
      expiresAt: "2026-12-19T16:00:00.000Z",
      stale: false,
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
              costExplorerEnabled: true,
            },
            connections: [
              {
                id: "65f1a2b3c4d5e6f7a8b9c111",
                provider: "AWS",
                displayName: "AWS Sandbox",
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
        if (url.endsWith("/costs/refresh") && method === "POST") {
          refreshed = true;
          return okEnvelope({
            enabled: true,
            integrationEnabled: true,
            costExplorerRegion: "us-east-1",
            cacheTtlMinutes: 360,
            cacheState: "FRESH",
            budget: {
              dateKey: "2026-12-19",
              requestsUsed: 1,
              requestsLimit: 10,
              requestsRemaining: 9,
              metricQueriesUsed: 0,
            },
            snapshot: cachedSnapshot,
          });
        }
        if (url.endsWith("/costs") && method === "GET") {
          return okEnvelope({
            enabled: true,
            integrationEnabled: true,
            costExplorerRegion: "us-east-1",
            cacheTtlMinutes: 360,
            cacheState: refreshed ? "FRESH" : "EMPTY",
            budget: {
              dateKey: "2026-12-19",
              requestsUsed: refreshed ? 1 : 0,
              requestsLimit: 10,
              requestsRemaining: refreshed ? 9 : 10,
              metricQueriesUsed: 0,
            },
            snapshot: refreshed ? cachedSnapshot : null,
          });
        }
        return okEnvelope(null);
      }),
    );

    renderApp({ initialEntries: ["/costs"], seedUser: TEST_AUTH_USER });

    const refreshBtn = await screen.findByRole(
      "button",
      { name: /^Refresh Costs$/i },
      { timeout: 10000 },
    );
    await user.click(refreshBtn);

    expect(
      await screen.findByText(/Confirm Billable AWS Cost Explorer Refresh/i),
    ).toBeInTheDocument();
    expect(refreshed).toBe(false);

    await user.click(screen.getByRole("button", { name: /Refresh AWS Costs/i }));

    await waitFor(() => {
      expect(screen.getByText("$24.60")).toBeInTheDocument();
    });
    expect(screen.getByText("Amazon Simple Storage Service")).toBeInTheDocument();
    const breakdownTable = screen.getByRole("table", {
      name: "AWS service-wise expenditure breakdown",
    });
    expect(breakdownTable.querySelectorAll('thead th[scope="col"]')).toHaveLength(5);
    expect(screen.getByText("N/A")).toBeInTheDocument();
    expect(screen.getByText(/Previous comparable spend is \$0.00/i)).toBeInTheDocument();
  });

  it("normalizes -$0.00 residuals to $0.00, omits -86.8% baseline noise as N/A, renders zero-spend vs missing-data states, and preserves legitimate credits", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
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
              costExplorerEnabled: true,
            },
            connections: [
              {
                id: "65f1a2b3c4d5e6f7a8b9c111",
                provider: "AWS",
                displayName: "AWS Free Tier Sandbox",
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
        if (url.includes("/costs")) {
          return okEnvelope({
            enabled: true,
            integrationEnabled: true,
            costExplorerRegion: "us-east-1",
            cacheTtlMinutes: 360,
            cacheState: "FRESH",
            budget: {
              dateKey: "2026-12-19",
              requestsUsed: 1,
              requestsLimit: 10,
              requestsRemaining: 9,
              metricQueriesUsed: 0,
            },
            snapshot: {
              connectionId: "65f1a2b3c4d5e6f7a8b9c111",
              maskedAccountId: "****9012",
              metric: "UnblendedCost",
              costExplorerRegion: "us-east-1",
              periodStart: "2026-12-01",
              periodEnd: "2026-12-20",
              previousMonthStart: "2026-11-01",
              previousMonthEnd: "2026-12-01",
              comparablePeriodStart: "2026-11-01",
              comparablePeriodEnd: "2026-11-20",
              currency: "USD",
              multiCurrencyDetected: false,
              currenciesFound: ["USD"],
              // Simulate legacy cached negative-zero residuals & wild sub-cent % spike
              currentMonthToDateAmount: "-0.00",
              previousMonthTotalAmount: "-0.00",
              previousComparableAmount: "-0.00",
              comparableDeltaAmount: "-0.00",
              comparableDeltaPercent: -86.8,
              estimated: true,
              billedServicesCount: 0,
              dailyTrend: [
                {
                  date: "2026-12-15",
                  amount: "-0.00",
                  currency: "USD",
                  estimated: false,
                },
                { date: "2026-12-16", amount: "0.00", currency: "USD", estimated: true },
              ],
              serviceBreakdown: [
                {
                  service: "Amazon Simple Storage Service",
                  amount: "-0.00",
                  currency: "USD",
                  sharePercent: null,
                  estimated: true,
                },
                {
                  service: "AWS Promotional Credit",
                  amount: "-5.00",
                  currency: "USD",
                  sharePercent: null,
                  estimated: false,
                },
              ],
              emptyData: false,
              awsRequestsConsumed: 1,
              fetchedAt: "2026-12-19T10:00:00.000Z",
              expiresAt: "2026-12-19T16:00:00.000Z",
              stale: false,
            },
          });
        }
        return okEnvelope(null);
      }),
    );

    renderApp({ initialEntries: ["/costs"], seedUser: TEST_AUTH_USER });

    expect(
      await screen.findByText("$0.00 Recorded Daily Expenditure", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/-\$0\.00/)).not.toBeInTheDocument();
    expect(screen.queryByText(/-86\.8%/)).not.toBeInTheDocument();
    expect(screen.getByText("N/A")).toBeInTheDocument();
    expect(screen.getByText("Credit / Refund")).toBeInTheDocument();
    expect(screen.getByText("-$5.00")).toBeInTheDocument();
    expect(screen.getByText(/15 Dec to 16 Dec/i)).toBeInTheDocument();
  });

  it("displays Data unavailable for missing current-month MTD spend when only previous month exists and renders N/A instead of -100%", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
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
              costExplorerEnabled: true,
            },
            connections: [
              {
                id: "65f1a2b3c4d5e6f7a8b9c111",
                provider: "AWS",
                displayName: "AWS Prev Only",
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
        if (url.includes("/costs")) {
          return okEnvelope({
            enabled: true,
            integrationEnabled: true,
            costExplorerRegion: "us-east-1",
            cacheTtlMinutes: 360,
            cacheState: "FRESH",
            budget: {
              dateKey: "2026-12-19",
              requestsUsed: 1,
              requestsLimit: 10,
              requestsRemaining: 9,
              metricQueriesUsed: 0,
            },
            snapshot: {
              connectionId: "65f1a2b3c4d5e6f7a8b9c111",
              maskedAccountId: "****9012",
              metric: "UnblendedCost",
              costExplorerRegion: "us-east-1",
              periodStart: "2026-12-01",
              periodEnd: "2026-12-20",
              previousMonthStart: "2026-11-01",
              previousMonthEnd: "2026-12-01",
              comparablePeriodStart: "2026-11-01",
              comparablePeriodEnd: "2026-11-20",
              currency: "USD",
              multiCurrencyDetected: false,
              currenciesFound: ["USD"],
              currentMonthToDateAmount: null,
              previousMonthTotalAmount: "18.50",
              previousComparableAmount: "18.50",
              comparableDeltaAmount: null,
              comparableDeltaPercent: null,
              estimated: false,
              billedServicesCount: 0,
              dailyTrend: [],
              serviceBreakdown: [],
              emptyData: false,
              awsRequestsConsumed: 1,
              fetchedAt: "2026-12-19T10:00:00.000Z",
              expiresAt: "2026-12-19T16:00:00.000Z",
              stale: false,
            },
          });
        }
        return okEnvelope(null);
      }),
    );

    renderApp({ initialEntries: ["/costs"], seedUser: TEST_AUTH_USER });

    expect(
      await screen.findByText("Data unavailable", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByText("$18.50")).toBeInTheDocument();
    expect(screen.getByText("N/A")).toBeInTheDocument();
    expect(screen.getByText("Current month data unavailable")).toBeInTheDocument();
    expect(screen.queryByText(/-100%/)).not.toBeInTheDocument();
  });
});
