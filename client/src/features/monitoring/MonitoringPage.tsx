import {
  CLOUD_MONITORING_STATUSES,
  SUGGESTED_AWS_REGIONS,
  type CloudMonitoringStatus,
} from "@infralens/shared";
import {
  Activity,
  AlertTriangle,
  Cloud,
  Database,
  HardDrive,
  HelpCircle,
  Info,
  RefreshCw,
  Server,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { FilterBar } from "@/components/common/FilterBar.tsx";
import { MetricCard } from "@/components/common/MetricCard.tsx";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { SearchInput } from "@/components/common/SearchInput.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Card, CardContent, CardHeader } from "@/components/ui/Card.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { Select } from "@/components/ui/Select.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import { S3_UNVERIFIED_TOOLTIP } from "@/features/resources/components/resourceHealthHelpers.ts";
import { Tooltip as UiTooltip } from "@/components/ui/Tooltip.tsx";
import { BillableRefreshConfirmDialog } from "@/features/integrations/components/BillableRefreshConfirmDialog.tsx";
import {
  useCloudConnectionsQuery,
  useConnectionMonitoringQuery,
  useRefreshConnectionMonitoringMutation,
} from "@/features/integrations/hooks/useCloudIntegrations.ts";
import type {
  CloudMetricSeriesDto,
  ResourceMonitoringSnapshotDto,
} from "@/features/integrations/types/cloud.ts";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { formatDateTime, formatMonitoringChartAxisLabel } from "@/lib/utils/dateTime.ts";
import { formatMetricValue } from "@/lib/utils/formatters.ts";

const CHART_TOOLTIP_STYLE = {
  backgroundColor: "var(--bg-surface)",
  borderColor: "var(--border-default)",
  borderRadius: "8px",
  color: "var(--text-primary)",
  fontSize: "12px",
};

function isDailyMetricSeries(series: CloudMetricSeriesDto): boolean {
  if (series.namespace === "AWS/S3") {
    return true;
  }
  if (series.datapoints.length < 2) {
    return false;
  }
  const firstMs = Date.parse(series.datapoints[0]!.timestamp);
  const lastMs = Date.parse(series.datapoints[series.datapoints.length - 1]!.timestamp);
  if (!Number.isFinite(firstMs) || !Number.isFinite(lastMs)) {
    return false;
  }
  const avgStepMs = (lastMs - firstMs) / (series.datapoints.length - 1);
  return avgStepMs >= 12 * 60 * 60 * 1000;
}

function renderSeriesChart(series: CloudMetricSeriesDto) {
  const daily = isDailyMetricSeries(series);
  const firstDayKey = series.datapoints[0]?.timestamp.slice(0, 10);
  const lastDayKey = series.datapoints[series.datapoints.length - 1]?.timestamp.slice(
    0,
    10,
  );
  const multiDay =
    !daily && Boolean(firstDayKey && lastDayKey && firstDayKey !== lastDayKey);

  const data = series.datapoints.map((pt) => ({
    label: formatMonitoringChartAxisLabel(pt.timestamp, { daily, multiDay }),
    fullTs: formatDateTime(pt.timestamp),
    value: pt.value,
  }));

  return (
    <div
      key={series.id}
      className="rounded-lg border border-border-subtle bg-elevated/35 p-3"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[12px] font-semibold text-foreground">{series.label}</p>
          <p className="text-[11px] text-muted">
            {series.namespace} · {series.stat} ({series.unit})
          </p>
        </div>
        <div className="text-right">
          <p className="font-mono text-[13px] font-semibold text-foreground">
            {series.hasData
              ? formatMetricValue(series.latestValue, series.unit)
              : "No data"}
          </p>
          {series.latestTimestamp ? (
            <p className="text-[10px] text-foreground-secondary">
              at <RelativeTime value={series.latestTimestamp} />
            </p>
          ) : null}
        </div>
      </div>

      {series.note ? (
        <p className="mb-2 text-[11px] text-foreground-secondary">{series.note}</p>
      ) : null}

      {!series.hasData ? (
        <div className="flex h-32 items-center justify-center rounded border border-dashed border-border-subtle text-[12px] text-muted">
          No CloudWatch datapoints reported for window
        </div>
      ) : (
        <div className="h-32 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: "var(--text-secondary)" }}
              />
              <YAxis tick={{ fontSize: 10, fill: "var(--text-secondary)" }} width={52} />
              <Tooltip
                contentStyle={CHART_TOOLTIP_STYLE}
                labelFormatter={(_label, payload) => {
                  const pt = payload?.[0]?.payload as { fullTs?: string } | undefined;
                  return pt?.fullTs ?? String(_label);
                }}
                formatter={(val) => [
                  formatMetricValue(Number(val), series.unit),
                  series.metricName,
                ]}
              />
              <Line
                type="monotone"
                dataKey="value"
                stroke="var(--accent-primary)"
                strokeWidth={2}
                dot={data.length <= 10}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

function MonitoringResourceCard({
  snapshot,
}: {
  snapshot: ResourceMonitoringSnapshotDto;
}) {
  const Icon =
    snapshot.resourceType === "RDS"
      ? Database
      : snapshot.resourceType === "S3"
        ? HardDrive
        : Server;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Icon aria-hidden="true" className="h-4 w-4 text-primary" />
              <Link
                to={`/resources/${snapshot.resourceId}`}
                className="text-[15px] font-semibold text-foreground hover:text-primary"
              >
                {snapshot.resourceName}
              </Link>
              <Badge variant="neutral">{snapshot.resourceType}</Badge>
              <Badge variant="neutral" className="font-mono">
                {snapshot.region}
              </Badge>
              {snapshot.resourceType === "S3" ? (
                <UiTooltip content={S3_UNVERIFIED_TOOLTIP}>
                  <Badge variant="warning" className="text-[10px]">
                    <HelpCircle aria-hidden="true" className="h-3 w-3 shrink-0" />
                    Health Unverified
                  </Badge>
                </UiTooltip>
              ) : (
                <StatusBadge status={snapshot.observedStatus} />
              )}
              {snapshot.coverageStatus === "CAPACITY_METRICS_ONLY" ? (
                <Badge variant="primary">Capacity Metrics Available</Badge>
              ) : snapshot.coverageStatus === "INSUFFICIENT_SIGNALS" ? (
                <Badge variant="warning">Insufficient Health Signals</Badge>
              ) : (
                <Badge variant="success">Monitoring Data Available</Badge>
              )}
              {snapshot.partialData ? <Badge variant="warning">PartialData</Badge> : null}
            </div>
            <p className="mt-1 font-mono text-[11px] text-foreground-secondary">
              External ID: {snapshot.externalResourceId} · Last fetched{" "}
              <RelativeTime value={snapshot.fetchedAt} />
              {snapshot.observedAt
                ? ` · Latest datapoint ${formatDateTime(snapshot.observedAt)}`
                : ""}
            </p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link to={`/resources/${snapshot.resourceId}`}>Resource Detail</Link>
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {snapshot.s3StorageClassCoverageNote ? (
          <div className="flex items-start gap-2 rounded-lg border border-border-subtle bg-elevated/45 px-3 py-2 text-[11px] text-foreground-secondary">
            <Info
              aria-hidden="true"
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
            />
            <span>{snapshot.s3StorageClassCoverageNote}</span>
          </div>
        ) : null}

        {snapshot.evaluations.length > 0 ? (
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              CloudWatch Threshold Evaluations
            </p>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {snapshot.evaluations.map((ev) => (
                <div
                  key={`${snapshot.resourceId}-${ev.metric}`}
                  className="rounded-lg border border-border-subtle bg-surface px-3 py-2 text-[12px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">{ev.metric}</span>
                    <Badge
                      variant={
                        ev.severity === "CRITICAL"
                          ? "danger"
                          : ev.severity === "WARNING"
                            ? "warning"
                            : ev.severity === "HEALTHY"
                              ? "success"
                              : "neutral"
                      }
                    >
                      {ev.severity}
                    </Badge>
                  </div>
                  <p className="mt-1 text-foreground-secondary">{ev.summary}</p>
                  <p className="mt-0.5 text-[10px] text-muted">{ev.windowDescription}</p>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {snapshot.metrics.map((series) => renderSeriesChart(series))}
        </div>
      </CardContent>
    </Card>
  );
}

export function MonitoringPage() {
  useDocumentTitle("Monitoring");

  const connectionsQuery = useCloudConnectionsQuery();
  const refreshMutation = useRefreshConnectionMonitoringMutation();

  const connections = useMemo(
    () => connectionsQuery.data?.connections ?? [],
    [connectionsQuery.data?.connections],
  );
  const [selectedConnectionId, setSelectedConnectionId] = useState<string>("");
  const [regionFilter, setRegionFilter] = useState<string>("");
  const [typeFilter, setTypeFilter] = useState<"" | "EC2" | "RDS" | "S3">("");
  const [statusFilter, setStatusFilter] = useState<"" | CloudMonitoringStatus>("");
  const [search, setSearch] = useState<string>("");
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

  const monitoringQuery = useConnectionMonitoringQuery(
    effectiveConnectionId || undefined,
    {
      ...(regionFilter ? { region: regionFilter } : {}),
      ...(typeFilter ? { type: typeFilter } : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(search.trim() ? { search: search.trim() } : {}),
    },
    Boolean(effectiveConnectionId),
  );
  const data = monitoringQuery.data;

  const hasFilters = Boolean(regionFilter || typeFilter || statusFilter || search.trim());

  const canRefresh =
    Boolean(activeConnection) &&
    activeConnection?.status === "CONNECTED" &&
    Boolean(data?.enabled) &&
    (data?.budget.requestsRemaining ?? 1) > 0;

  const handleConfirmRefresh = async () => {
    if (!effectiveConnectionId) return;
    setRefreshError(null);
    try {
      const updated = await refreshMutation.mutateAsync({
        connectionId: effectiveConnectionId,
      });
      setConfirmOpen(false);
      toast.success(
        `Refreshed CloudWatch metrics for ${updated.summary.totalMonitoredResources} imported resource(s).`,
        { id: "aws-monitoring-refreshed" },
      );
    } catch (error) {
      const msg = getFriendlyErrorMessage(error);
      setRefreshError(msg);
      toast.error(msg);
    }
  };

  if (connectionsQuery.isLoading) {
    return <LoadingState label="Loading AWS connections..." rows={4} />;
  }

  if (connectionsQuery.isError) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="CloudWatch Monitoring"
          description="Cached AWS CloudWatch observations evaluated independently from recorded health and simulations."
        />
        <ErrorState
          description={getFriendlyErrorMessage(connectionsQuery.error)}
          onRetry={() => void connectionsQuery.refetch()}
        />
      </div>
    );
  }

  const regionChoices = activeConnection?.regions ?? [...SUGGESTED_AWS_REGIONS];

  return (
    <div className="space-y-6">
      <PageHeader
        title="CloudWatch Monitoring"
        description="Read-only AWS CloudWatch EC2, RDS, and daily S3 metrics. Cached signals remain separate from manually recorded health and simulations."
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
              Refresh Metrics
            </Button>
          ) : undefined
        }
      />

      {connections.length === 0 ? (
        <EmptyState
          icon={Cloud}
          title="No AWS Connections Configured"
          description="Connect an AWS account and import EC2, RDS, or S3 resources under Cloud Integrations to inspect CloudWatch telemetry."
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
              <div className="min-w-[220px]">
                <Label htmlFor="monitoring-account-select">AWS Connection</Label>
                <Select
                  id="monitoring-account-select"
                  value={effectiveConnectionId}
                  onChange={(e) => {
                    setSelectedConnectionId(e.target.value);
                    setRegionFilter("");
                  }}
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

              {data ? (
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  <Badge variant="neutral">
                    API requests: {data.budget.requestsUsed}/{data.budget.requestsLimit}
                  </Badge>
                  <Badge variant="neutral">
                    Metric queries today: {data.budget.metricQueriesUsed}
                  </Badge>
                  <Badge variant="neutral">
                    CPU thresholds: {data.thresholds.cpuWarningPercent}% warn /{" "}
                    {data.thresholds.cpuCriticalPercent}% crit
                  </Badge>
                  {data.lastRefreshedAt ? (
                    <span className="text-foreground-secondary">
                      Last refreshed <RelativeTime value={data.lastRefreshedAt} />
                    </span>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>

          {monitoringQuery.isLoading ? (
            <LoadingState label="Loading cached CloudWatch snapshots..." rows={4} />
          ) : monitoringQuery.isError ? (
            <ErrorState
              description={getFriendlyErrorMessage(monitoringQuery.error)}
              onRetry={() => void monitoringQuery.refetch()}
            />
          ) : data ? (
            <>
              {!data.enabled ? (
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
                      AWS CloudWatch Monitoring Disabled
                    </p>
                    <p className="mt-0.5 text-foreground-secondary">
                      CloudWatch metric fetching is disabled by server configuration (
                      <code className="font-mono">AWS_CLOUDWATCH_ENABLED=false</code>).
                      Enable{" "}
                      <code className="font-mono">AWS_CLOUDWATCH_ENABLED=true</code> with
                      read-only{" "}
                      <code className="font-mono">cloudwatch:GetMetricData</code>{" "}
                      permission to refresh metrics manually.
                    </p>
                  </div>
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                <MetricCard
                  label="Monitored Resources"
                  value={data.summary.totalMonitoredResources}
                  sublabel="With cached snapshots"
                  icon={Activity}
                />
                <MetricCard
                  label="Observed Healthy"
                  value={data.summary.healthy}
                  tone="success"
                />
                <MetricCard
                  label="Observed Warning"
                  value={data.summary.warning}
                  tone={data.summary.warning > 0 ? "warning" : "default"}
                />
                <MetricCard
                  label="Observed Critical"
                  value={data.summary.critical}
                  tone={data.summary.critical > 0 ? "danger" : "default"}
                />
                <MetricCard
                  label="Unknown / Stale"
                  value={data.summary.unknown + data.summary.stale}
                  sublabel={`${data.summary.unknown} unknown · ${data.summary.stale} stale`}
                />
              </div>

              <FilterBar
                hasActiveFilters={hasFilters}
                onReset={() => {
                  setRegionFilter("");
                  setTypeFilter("");
                  setStatusFilter("");
                  setSearch("");
                }}
              >
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="Search name, ID, or region..."
                  label="Search monitored resources"
                  className="w-full sm:w-56"
                />
                <Select
                  aria-label="Filter monitored resources by region"
                  value={regionFilter}
                  onChange={(e) => setRegionFilter(e.target.value)}
                  className="w-full sm:w-40"
                >
                  <option value="">All Regions</option>
                  {regionChoices.map((region) => (
                    <option key={region} value={region}>
                      {region}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label="Filter monitored resources by type"
                  value={typeFilter}
                  onChange={(e) =>
                    setTypeFilter(e.target.value as "" | "EC2" | "RDS" | "S3")
                  }
                  className="w-full sm:w-36"
                >
                  <option value="">All Types</option>
                  <option value="EC2">EC2</option>
                  <option value="RDS">RDS</option>
                  <option value="S3">S3</option>
                </Select>
                <Select
                  aria-label="Filter monitored resources by observed status"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as "" | CloudMonitoringStatus)
                  }
                  className="w-full sm:w-40"
                >
                  <option value="">All Statuses</option>
                  {CLOUD_MONITORING_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </Select>
              </FilterBar>

              {data.resources.length === 0 ? (
                <EmptyState
                  icon={Activity}
                  title={
                    hasFilters
                      ? "No monitored resources match your filters"
                      : "No Cached CloudWatch Snapshots Yet"
                  }
                  description={
                    hasFilters
                      ? "Adjust search or filter selections to view cached monitoring snapshots."
                      : "Metrics are fetched manually on demand to prevent unexpected AWS charges. Click Refresh Metrics once your connection is verified and AWS resources are imported."
                  }
                  action={
                    !hasFilters && canRefresh ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setRefreshError(null);
                          setConfirmOpen(true);
                        }}
                      >
                        Refresh Metrics Now
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="space-y-4">
                  {data.resources.map((snap) => (
                    <MonitoringResourceCard key={snap.resourceId} snapshot={snap} />
                  ))}
                </div>
              )}
            </>
          ) : null}
        </>
      )}

      {activeConnection ? (
        <BillableRefreshConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          kind="CLOUDWATCH"
          connectionName={activeConnection.displayName}
          budget={data?.budget}
          loading={refreshMutation.isPending}
          errorMessage={refreshError}
          onConfirm={handleConfirmRefresh}
        />
      ) : null}

      {activeConnection?.lastErrorMessage && activeConnection.status === "ERROR" ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-soft/45 p-3 text-[12px]"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 h-4 w-4 shrink-0 text-danger"
          />
          <span>{activeConnection.lastErrorMessage}</span>
        </div>
      ) : null}
    </div>
  );
}
