import {
  AlertTriangle,
  AreaChart as AreaChartIcon,
  BarChart3,
  CheckCircle2,
  Cloud,
  DollarSign,
  Info,
  RefreshCw,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { ChartCard } from "@/components/common/ChartCard.tsx";
import { MetricCard } from "@/components/common/MetricCard.tsx";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { Select } from "@/components/ui/Select.tsx";
import { Tooltip as UiTooltip } from "@/components/ui/Tooltip.tsx";
import { BillableRefreshConfirmDialog } from "@/features/integrations/components/BillableRefreshConfirmDialog.tsx";
import {
  useCloudConnectionsQuery,
  useConnectionCostsQuery,
  useRefreshConnectionCostsMutation,
} from "@/features/integrations/hooks/useCloudIntegrations.ts";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { formatUtcShortDate } from "@/lib/utils/dateTime.ts";
import { formatCurrencyWithCode } from "@/lib/utils/formatters.ts";

const CHART_COLORS = [
  "var(--accent-primary)",
  "var(--accent-intelligence)",
  "var(--status-success)",
  "var(--status-warning)",
  "var(--status-danger)",
];

const CHART_TOOLTIP_STYLE = {
  backgroundColor: "var(--bg-surface)",
  borderColor: "var(--border-default)",
  borderRadius: "8px",
  color: "var(--text-primary)",
  fontSize: "12px",
};

export function CostAnalyticsPage() {
  useDocumentTitle("Cost Analytics");

  const connectionsQuery = useCloudConnectionsQuery();
  const refreshMutation = useRefreshConnectionCostsMutation();

  const connections = useMemo(
    () => connectionsQuery.data?.connections ?? [],
    [connectionsQuery.data?.connections],
  );
  const [selectedConnectionId, setSelectedConnectionId] = useState<string>("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const effectiveConnectionId = useMemo(() => {
    if (
      selectedConnectionId &&
      connections.some((conn) => conn.id === selectedConnectionId)
    ) {
      return selectedConnectionId;
    }
    return (
      connections.find((c) => c.status === "CONNECTED")?.id ?? connections[0]?.id ?? ""
    );
  }, [connections, selectedConnectionId]);

  const activeConnection = useMemo(
    () => connections.find((c) => c.id === effectiveConnectionId) ?? null,
    [connections, effectiveConnectionId],
  );

  const costsQuery = useConnectionCostsQuery(
    effectiveConnectionId || undefined,
    Boolean(effectiveConnectionId),
  );
  const costsData = costsQuery.data;
  const snapshot = costsData?.snapshot ?? null;

  const dailyChartData = useMemo(
    () =>
      (snapshot?.dailyTrend ?? []).map((pt) => {
        const raw = Number(pt.amount);
        const normalized = !Number.isFinite(raw) || Math.abs(raw) < 0.00005 ? 0 : raw;
        return {
          date: pt.date,
          shortDate: formatUtcShortDate(pt.date),
          amountNum: normalized,
          amountFormatted: formatCurrencyWithCode(normalized, pt.currency),
          estimated: pt.estimated,
        };
      }),
    [snapshot?.dailyTrend],
  );

  const hasNonZeroDailySpend = useMemo(
    () => dailyChartData.some((d) => d.amountNum !== 0),
    [dailyChartData],
  );
  const hasNegativeDailySpend = useMemo(
    () => dailyChartData.some((d) => d.amountNum < 0),
    [dailyChartData],
  );

  const topServicesData = useMemo(
    () =>
      (snapshot?.serviceBreakdown ?? []).slice(0, 8).map((svc, idx) => {
        const raw = Number(svc.amount);
        const normalized = !Number.isFinite(raw) || Math.abs(raw) < 0.00005 ? 0 : raw;
        return {
          name: svc.service.replace(/^Amazon\s+|^AWS\s+/i, ""),
          fullName: svc.service,
          amountNum: normalized,
          amountFormatted: formatCurrencyWithCode(normalized, svc.currency),
          sharePercent: svc.sharePercent,
          color: CHART_COLORS[idx % CHART_COLORS.length]!,
        };
      }),
    [snapshot?.serviceBreakdown],
  );

  const positiveShareData = useMemo(
    () => topServicesData.filter((s) => s.amountNum > 0).slice(0, 5),
    [topServicesData],
  );
  const hasNonZeroServiceBar = useMemo(
    () => topServicesData.some((s) => s.amountNum !== 0),
    [topServicesData],
  );
  const hasNegativeServiceBar = useMemo(
    () => topServicesData.some((s) => s.amountNum < 0),
    [topServicesData],
  );

  const handleConfirmRefresh = async () => {
    if (!effectiveConnectionId) return;
    setRefreshError(null);
    try {
      await refreshMutation.mutateAsync(effectiveConnectionId);
      setConfirmOpen(false);
      toast.success("AWS Cost Explorer metrics refreshed and cached.", {
        id: "aws-costs-refreshed",
      });
    } catch (error) {
      const msg = getFriendlyErrorMessage(error);
      setRefreshError(msg);
      toast.error(msg);
    }
  };

  if (connectionsQuery.isLoading) {
    return <LoadingState label="Loading AWS accounts..." rows={4} />;
  }

  if (connectionsQuery.isError) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="AWS Cost Analytics"
          description="Read-only AWS Cost Explorer expenditure tracking with cached FinOps views and request budgets."
        />
        <ErrorState
          description={getFriendlyErrorMessage(connectionsQuery.error)}
          onRetry={() => void connectionsQuery.refetch()}
        />
      </div>
    );
  }

  const canRefresh =
    Boolean(activeConnection) &&
    activeConnection?.status === "CONNECTED" &&
    Boolean(costsData?.enabled) &&
    (costsData?.budget.requestsRemaining ?? 1) > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="AWS Cost Analytics"
        description="Account-level AWS Cost Explorer expenditure (UnblendedCost). Kept strictly separate from manual inventory cost allocations."
        actions={
          activeConnection ? (
            <Button
              type="button"
              size="sm"
              disabled={!canRefresh || refreshMutation.isPending}
              onClick={() => {
                setRefreshError(null);
                setConfirmOpen(true);
              }}
            >
              <RefreshCw
                aria-hidden="true"
                className={`h-3.5 w-3.5 ${refreshMutation.isPending ? "animate-spin" : ""}`}
              />
              Refresh Costs
            </Button>
          ) : undefined
        }
      />

      {connections.length === 0 ? (
        <EmptyState
          icon={Cloud}
          title="No AWS Connections Configured"
          description="Connect an AWS account under Cloud Integrations first to view cached Cost Explorer analytics."
          action={
            <Button asChild size="sm">
              <Link to="/integrations">Open Cloud Integrations</Link>
            </Button>
          }
        />
      ) : (
        <>
          <Card>
            <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex flex-wrap items-end gap-4">
                <div className="min-w-[220px]">
                  <Label htmlFor="costs-account-select">AWS Connection</Label>
                  <Select
                    id="costs-account-select"
                    value={effectiveConnectionId}
                    onChange={(e) => setSelectedConnectionId(e.target.value)}
                    className="mt-1.5"
                  >
                    {connections.map((conn) => (
                      <option key={conn.id} value={conn.id}>
                        {conn.displayName}
                        {conn.maskedAccountId ? ` (${conn.maskedAccountId})` : ""} —{" "}
                        {conn.status}
                      </option>
                    ))}
                  </Select>
                </div>

                {snapshot ? (
                  <div className="space-y-1 text-[12px]">
                    <p className="text-muted">Billing Window (UTC)</p>
                    <p className="font-mono font-medium text-foreground">
                      {snapshot.periodStart} to {snapshot.periodEnd} (exclusive)
                    </p>
                  </div>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                {costsData ? (
                  <>
                    <Badge
                      variant={
                        costsData.cacheState === "FRESH"
                          ? "success"
                          : costsData.cacheState === "STALE"
                            ? "warning"
                            : "neutral"
                      }
                    >
                      Cache: {costsData.cacheState}
                    </Badge>
                    <Badge variant="neutral">
                      Requests today: {costsData.budget.requestsUsed}/
                      {costsData.budget.requestsLimit}
                    </Badge>
                    <Badge variant="neutral">
                      Endpoint: {costsData.costExplorerRegion}
                    </Badge>
                  </>
                ) : null}
                {snapshot?.fetchedAt ? (
                  <span className="text-foreground-secondary">
                    Last refreshed <RelativeTime value={snapshot.fetchedAt} />
                  </span>
                ) : null}
              </div>
            </CardContent>
          </Card>

          {costsQuery.isLoading ? (
            <LoadingState label="Loading cached Cost Explorer analytics..." rows={4} />
          ) : costsQuery.isError ? (
            <ErrorState
              description={getFriendlyErrorMessage(costsQuery.error)}
              onRetry={() => void costsQuery.refetch()}
            />
          ) : costsData ? (
            <>
              {!costsData.enabled ? (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-lg border border-warning-border bg-warning-soft/45 p-3.5 text-[12px]"
                >
                  <Info
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                  />
                  <div>
                    <p className="font-semibold text-foreground">
                      AWS Cost Explorer Feature Disabled
                    </p>
                    <p className="mt-0.5 text-foreground-secondary">
                      Cost Explorer API queries are disabled by server configuration (
                      <code className="font-mono">AWS_COST_EXPLORER_ENABLED=false</code>
                      ). Configure{" "}
                      <code className="font-mono">
                        AWS_COST_EXPLORER_ENABLED=true
                      </code>{" "}
                      and grant <code className="font-mono">ce:GetCostAndUsage</code> to
                      enable manual refresh. Previously cached summaries remain readable
                      below if available.
                    </p>
                  </div>
                </div>
              ) : null}

              {activeConnection && activeConnection.status !== "CONNECTED" ? (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-warning-border bg-warning-soft/45 p-3.5 text-[12px]"
                >
                  <AlertTriangle
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                  />
                  <span>
                    Connection is currently <strong>{activeConnection.status}</strong>.
                    Live Cost Explorer refreshes are blocked until the connection is
                    verified and CONNECTED under Cloud Integrations.
                  </span>
                </div>
              ) : null}

              {snapshot?.lastRefreshErrorMessage ? (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-danger-border bg-danger-soft/45 p-3.5 text-[12px]"
                >
                  <AlertTriangle
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0 text-danger"
                  />
                  <div>
                    <p className="font-semibold text-foreground">
                      Latest Refresh Failed ({snapshot.lastRefreshErrorCode}) — Showing
                      Preserved Cache
                    </p>
                    <p className="mt-0.5 text-foreground-secondary">
                      {snapshot.lastRefreshErrorMessage}
                    </p>
                  </div>
                </div>
              ) : null}

              {!snapshot ? (
                <EmptyState
                  icon={DollarSign}
                  title="No Cached AWS Billing Data Yet"
                  description="InfraLens does not automatically invoke billable Cost Explorer APIs on page load. Click Refresh Costs to retrieve AWS UnblendedCost expenditure manually."
                  action={
                    canRefresh ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setRefreshError(null);
                          setConfirmOpen(true);
                        }}
                      >
                        Refresh Costs Now
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated/45 px-3.5 py-2.5 text-[12px] text-foreground-secondary">
                    <div className="flex flex-wrap items-center gap-2">
                      {snapshot.estimated ? (
                        <Badge variant="warning">Estimated AWS Billing Data</Badge>
                      ) : (
                        <Badge variant="success">Finalized AWS Billing Window</Badge>
                      )}
                      {snapshot.multiCurrencyDetected ? (
                        <Badge variant="danger">
                          Multiple Currencies Detected (
                          {snapshot.currenciesFound.join(", ")})
                        </Badge>
                      ) : null}
                      <span>
                        AWS Cost Explorer data can lag real-time usage by up to 24 hours.
                        Account expenditure is independent from manual inventory resource
                        cost estimates.
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <MetricCard
                      label="Month-to-Date Spend"
                      value={
                        snapshot.multiCurrencyDetected ? (
                          "Mixed currencies"
                        ) : snapshot.currentMonthToDateAmount === null ? (
                          <UiTooltip
                            content={`No AWS Cost Explorer metrics returned for the current UTC window (${snapshot.periodStart} to ${snapshot.periodEnd} exclusive).`}
                          >
                            <span className="cursor-help underline decoration-dotted underline-offset-4">
                              Data unavailable
                            </span>
                          </UiTooltip>
                        ) : (
                          formatCurrencyWithCode(
                            snapshot.currentMonthToDateAmount,
                            snapshot.currency,
                            "Data unavailable",
                          )
                        )
                      }
                      sublabel={
                        snapshot.currentMonthToDateAmount === null &&
                        !snapshot.multiCurrencyDetected
                          ? "No current-month Cost Explorer data"
                          : snapshot.estimated
                            ? "Includes AWS estimated charges"
                            : `UnblendedCost (${snapshot.currency ?? "N/A"})`
                      }
                      icon={DollarSign}
                      tone="primary"
                    />
                    <MetricCard
                      label="Previous Complete Month"
                      value={
                        snapshot.multiCurrencyDetected ? (
                          "Mixed currencies"
                        ) : snapshot.previousMonthTotalAmount === null ? (
                          <UiTooltip
                            content={`No AWS Cost Explorer metrics returned for ${snapshot.previousMonthStart} to ${snapshot.previousMonthEnd} (UTC exclusive end).`}
                          >
                            <span className="cursor-help underline decoration-dotted underline-offset-4">
                              Data unavailable
                            </span>
                          </UiTooltip>
                        ) : (
                          formatCurrencyWithCode(
                            snapshot.previousMonthTotalAmount,
                            snapshot.currency,
                            "Data unavailable",
                          )
                        )
                      }
                      sublabel={`${snapshot.previousMonthStart} to ${snapshot.previousMonthEnd} (UTC excl.)`}
                      icon={CheckCircle2}
                    />
                    {(() => {
                      const missingCurrentPeriod =
                        !snapshot.multiCurrencyDetected &&
                        snapshot.currentMonthToDateAmount === null;
                      const missingComparableBaseline =
                        !snapshot.multiCurrencyDetected &&
                        snapshot.previousComparableAmount === null;
                      const prevComparableNum =
                        snapshot.previousComparableAmount !== null
                          ? Number(snapshot.previousComparableAmount)
                          : Number.NaN;
                      const hasBothPeriods =
                        !missingCurrentPeriod && !missingComparableBaseline;
                      const hasMeaningfulBaseline =
                        !snapshot.multiCurrencyDetected &&
                        hasBothPeriods &&
                        Number.isFinite(prevComparableNum) &&
                        prevComparableNum >= 0.01 &&
                        snapshot.comparableDeltaPercent !== null &&
                        Number.isFinite(snapshot.comparableDeltaPercent);
                      const isNegativeBaseline =
                        hasBothPeriods &&
                        Number.isFinite(prevComparableNum) &&
                        prevComparableNum < 0;
                      const tooltipText = snapshot.multiCurrencyDetected
                        ? "Mixed billing currencies cannot be compared into a single percentage."
                        : missingCurrentPeriod
                          ? `Comparison is N/A because current month-to-date metrics (${snapshot.periodStart} to ${snapshot.periodEnd} exclusive) are unavailable.`
                          : missingComparableBaseline
                            ? `Comparison is N/A because the previous comparable UTC period (${snapshot.comparablePeriodStart} to ${snapshot.comparablePeriodEnd} exclusive) has no Cost Explorer data.`
                            : hasMeaningfulBaseline
                              ? `Compares ${snapshot.periodStart} to ${snapshot.periodEnd} (UTC exclusive end) against ${snapshot.comparablePeriodStart} to ${snapshot.comparablePeriodEnd} (UTC exclusive end).`
                              : `Displayed as N/A because the previous comparable UTC period (${snapshot.comparablePeriodStart} to ${snapshot.comparablePeriodEnd} exclusive) is $0.00, a net credit, or below $0.01 precision.`;

                      return (
                        <MetricCard
                          label="Comparable Period Change"
                          value={
                            snapshot.multiCurrencyDetected ? (
                              "Unavailable"
                            ) : hasMeaningfulBaseline ? (
                              <UiTooltip content={tooltipText}>
                                <span>
                                  {snapshot.comparableDeltaPercent! > 0 ? "+" : ""}
                                  {snapshot.comparableDeltaPercent!.toFixed(1)}%
                                </span>
                              </UiTooltip>
                            ) : (
                              <UiTooltip content={tooltipText}>
                                <span className="cursor-help underline decoration-dotted underline-offset-4">
                                  N/A
                                </span>
                              </UiTooltip>
                            )
                          }
                          sublabel={
                            snapshot.multiCurrencyDetected
                              ? "Different currencies cannot be compared"
                              : missingCurrentPeriod
                                ? "Current month data unavailable"
                                : missingComparableBaseline
                                  ? `Comparable period data unavailable (${snapshot.comparablePeriodStart} to ${snapshot.comparablePeriodEnd} UTC excl.)`
                                  : !hasMeaningfulBaseline
                                    ? isNegativeBaseline
                                      ? `Previous comparable window was net credit (${formatCurrencyWithCode(prevComparableNum, snapshot.currency)}) · % omitted`
                                      : `Previous comparable spend is $0.00 or below $0.01 (% omitted)`
                                    : `Delta ${formatCurrencyWithCode(snapshot.comparableDeltaAmount, snapshot.currency)} vs ${snapshot.comparablePeriodStart} to ${snapshot.comparablePeriodEnd} (UTC excl.)`
                          }
                          tone={
                            hasMeaningfulBaseline &&
                            (snapshot.comparableDeltaPercent ?? 0) > 15
                              ? "warning"
                              : "default"
                          }
                        />
                      );
                    })()}
                    {(() => {
                      const nonZeroServicesCount = snapshot.serviceBreakdown.filter(
                        (s) => Math.abs(Number(s.amount)) >= 0.00005,
                      ).length;
                      return (
                        <MetricCard
                          label="Billed AWS Services"
                          value={nonZeroServicesCount}
                          sublabel={`${snapshot.serviceBreakdown.length} grouped service(s) (${snapshot.metric} · ${snapshot.awsRequestsConsumed} API call${snapshot.awsRequestsConsumed === 1 ? "" : "s"})`}
                        />
                      );
                    })()}
                  </div>

                  {snapshot.emptyData ? (
                    <EmptyState
                      icon={DollarSign}
                      title="No Billed Usage Reported for Window"
                      description="AWS Cost Explorer returned empty records for this account and period. New or zero-usage sandbox accounts may take up to 24 hours to reflect billing metrics."
                    />
                  ) : (
                    <>
                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                        <ChartCard
                          title="Daily Expenditure Trend"
                          description="Daily AWS UnblendedCost across the current UTC month."
                          isEmpty={
                            snapshot.multiCurrencyDetected ||
                            dailyChartData.length === 0 ||
                            !hasNonZeroDailySpend
                          }
                          emptyState={
                            snapshot.multiCurrencyDetected ? (
                              <p className="py-10 text-center text-[12px] text-foreground-secondary">
                                Multiple currencies reported; combined daily chart is
                                omitted to avoid currency mixing.
                              </p>
                            ) : dailyChartData.length === 0 ? (
                              <p className="py-10 text-center text-[12px] text-foreground-secondary">
                                No daily cost datapoints returned yet for the current UTC
                                month.
                              </p>
                            ) : (
                              <div className="flex flex-col items-center justify-center py-8 text-center">
                                <p className="text-[13px] font-semibold text-foreground">
                                  $0.00 Recorded Daily Expenditure
                                </p>
                                <p className="mt-1 max-w-md text-[12px] text-foreground-secondary">
                                  Cost Explorer reported {dailyChartData.length} day(s) (
                                  {dailyChartData[0]?.shortDate} to{" "}
                                  {dailyChartData[dailyChartData.length - 1]?.shortDate}),
                                  with net daily spend at $0.00 (free tier or
                                  zero-billable usage).
                                </p>
                              </div>
                            )
                          }
                          className="lg:col-span-2"
                        >
                          <div className="h-64 w-full min-w-0">
                            <ResponsiveContainer width="100%" height="100%">
                              <AreaChart data={dailyChartData}>
                                <CartesianGrid
                                  strokeDasharray="3 3"
                                  stroke="var(--border-subtle)"
                                />
                                <XAxis
                                  dataKey="shortDate"
                                  tick={{ fontSize: 11, fill: "var(--text-secondary)" }}
                                />
                                <YAxis
                                  domain={["auto", "auto"]}
                                  width={64}
                                  tickFormatter={(val) =>
                                    formatCurrencyWithCode(Number(val), snapshot.currency)
                                  }
                                  tick={{ fontSize: 11, fill: "var(--text-secondary)" }}
                                />
                                {hasNegativeDailySpend ? (
                                  <ReferenceLine
                                    y={0}
                                    stroke="var(--border-strong)"
                                    strokeDasharray="3 3"
                                  />
                                ) : null}
                                <Tooltip
                                  contentStyle={CHART_TOOLTIP_STYLE}
                                  labelFormatter={(_label, payload) => {
                                    const pt = payload?.[0]?.payload as
                                      { date?: string; estimated?: boolean } | undefined;
                                    if (!pt?.date) return String(_label);
                                    return `${pt.date} (UTC)${pt.estimated ? " · Estimated" : ""}`;
                                  }}
                                  formatter={(val) => [
                                    formatCurrencyWithCode(
                                      Number(val),
                                      snapshot.currency,
                                    ),
                                    "Daily Cost",
                                  ]}
                                />
                                <Area
                                  type="monotone"
                                  dataKey="amountNum"
                                  stroke="var(--accent-primary)"
                                  fill="var(--accent-primary)"
                                  fillOpacity={0.18}
                                  strokeWidth={2}
                                />
                              </AreaChart>
                            </ResponsiveContainer>
                          </div>
                        </ChartCard>

                        <ChartCard
                          title="Spending Distribution"
                          description="Share of positive AWS service charges (credits and $0.00 services excluded from slices)."
                          isEmpty={positiveShareData.length === 0}
                          emptyState={
                            <p className="py-10 text-center text-[12px] text-foreground-secondary">
                              No positive service charges to display in pie breakdown.
                            </p>
                          }
                        >
                          <div className="h-64 w-full min-w-0">
                            <ResponsiveContainer width="100%" height="100%">
                              <PieChart>
                                <Pie
                                  data={positiveShareData}
                                  dataKey="amountNum"
                                  nameKey="name"
                                  cx="50%"
                                  cy="50%"
                                  innerRadius={42}
                                  outerRadius={76}
                                  paddingAngle={2}
                                >
                                  {positiveShareData.map((entry) => (
                                    <Cell key={entry.fullName} fill={entry.color} />
                                  ))}
                                </Pie>
                                <Tooltip
                                  contentStyle={CHART_TOOLTIP_STYLE}
                                  formatter={(val) =>
                                    formatCurrencyWithCode(Number(val), snapshot.currency)
                                  }
                                />
                              </PieChart>
                            </ResponsiveContainer>
                          </div>
                        </ChartCard>
                      </div>

                      <ChartCard
                        title="Service-Wise Expenditure"
                        description="Current month-to-date breakdown across AWS services."
                        isEmpty={topServicesData.length === 0 || !hasNonZeroServiceBar}
                        emptyState={
                          topServicesData.length === 0 ? (
                            <EmptyState
                              icon={BarChart3}
                              title="No service cost records"
                              description="Service expenditure rows will appear when Cost Explorer reports usage."
                            />
                          ) : (
                            <p className="py-8 text-center text-[12px] text-foreground-secondary">
                              All {topServicesData.length} reported AWS service group(s)
                              are currently $0.00.
                            </p>
                          )
                        }
                      >
                        <div className="h-64 w-full min-w-0">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={topServicesData}>
                              <CartesianGrid
                                strokeDasharray="3 3"
                                stroke="var(--border-subtle)"
                              />
                              <XAxis
                                dataKey="name"
                                tick={{ fontSize: 11, fill: "var(--text-secondary)" }}
                              />
                              <YAxis
                                domain={["auto", "auto"]}
                                width={64}
                                tickFormatter={(val) =>
                                  formatCurrencyWithCode(Number(val), snapshot.currency)
                                }
                                tick={{ fontSize: 11, fill: "var(--text-secondary)" }}
                              />
                              {hasNegativeServiceBar ? (
                                <ReferenceLine
                                  y={0}
                                  stroke="var(--border-strong)"
                                  strokeDasharray="3 3"
                                />
                              ) : null}
                              <Tooltip
                                contentStyle={CHART_TOOLTIP_STYLE}
                                formatter={(val) => [
                                  formatCurrencyWithCode(Number(val), snapshot.currency),
                                  "Spend",
                                ]}
                              />
                              <Bar
                                dataKey="amountNum"
                                fill="var(--accent-primary)"
                                radius={[4, 4, 0, 0]}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </ChartCard>

                      <Card>
                        <CardHeader className="space-y-1">
                          <CardTitle className="flex items-center gap-2 text-[15px]">
                            <AreaChartIcon
                              aria-hidden="true"
                              className="h-4 w-4 text-primary"
                            />
                            AWS Service Breakdown ({snapshot.serviceBreakdown.length})
                          </CardTitle>
                          <p className="text-[12px] text-foreground-secondary">
                            Includes all {snapshot.serviceBreakdown.length} grouped AWS
                            Cost Explorer service(s), preserving $0.00 free-tier usage and
                            negative credits/refunds. Account-level billing is never
                            allocated across individual resources.
                          </p>
                        </CardHeader>
                        <CardContent>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-[13px]">
                              <caption className="sr-only">
                                AWS service-wise expenditure breakdown
                              </caption>
                              <thead>
                                <tr className="border-b border-border-subtle text-[11px] uppercase tracking-wider text-muted">
                                  <th scope="col" className="py-2 pr-4 font-semibold">
                                    AWS Service
                                  </th>
                                  <th
                                    scope="col"
                                    className="py-2 px-4 text-right font-semibold"
                                  >
                                    Current Spend
                                  </th>
                                  <th
                                    scope="col"
                                    className="py-2 px-4 text-right font-semibold"
                                  >
                                    Share
                                  </th>
                                  <th scope="col" className="py-2 px-4 font-semibold">
                                    Currency
                                  </th>
                                  <th
                                    scope="col"
                                    className="py-2 pl-4 text-right font-semibold"
                                  >
                                    State
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border-subtle">
                                {snapshot.serviceBreakdown.map((row) => {
                                  const rowNum = Number(row.amount);
                                  const isCreditOrRefund =
                                    Number.isFinite(rowNum) && rowNum <= -0.00005;
                                  return (
                                    <tr key={row.service}>
                                      <td className="py-2.5 pr-4 font-medium text-foreground">
                                        {row.service}
                                      </td>
                                      <td className="py-2.5 px-4 text-right font-mono">
                                        {formatCurrencyWithCode(row.amount, row.currency)}
                                      </td>
                                      <td className="py-2.5 px-4 text-right font-mono text-foreground-secondary">
                                        {row.sharePercent !== null
                                          ? `${row.sharePercent.toFixed(1)}%`
                                          : "—"}
                                      </td>
                                      <td className="py-2.5 px-4 font-mono text-foreground-secondary">
                                        {row.currency}
                                      </td>
                                      <td className="py-2.5 pl-4 text-right">
                                        <div className="inline-flex flex-wrap items-center justify-end gap-1">
                                          {isCreditOrRefund ? (
                                            <Badge variant="intelligence">
                                              Credit / Refund
                                            </Badge>
                                          ) : null}
                                          <Badge
                                            variant={
                                              row.estimated ? "warning" : "success"
                                            }
                                          >
                                            {row.estimated ? "Estimated" : "Final"}
                                          </Badge>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </CardContent>
                      </Card>
                    </>
                  )}
                </>
              )}
            </>
          ) : null}
        </>
      )}

      {activeConnection ? (
        <BillableRefreshConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          kind="COST_EXPLORER"
          connectionName={activeConnection.displayName}
          budget={costsData?.budget}
          loading={refreshMutation.isPending}
          errorMessage={refreshError}
          onConfirm={handleConfirmRefresh}
        />
      ) : null}
    </div>
  );
}
