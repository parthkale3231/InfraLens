import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  DollarSign,
  Flame,
  HelpCircle,
  Radar,
  RefreshCw,
  Server,
  Terminal,
  Zap,
} from "lucide-react";
import { Suspense, lazy, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CurrencyDisplay } from "@/components/common/CurrencyDisplay.tsx";
import { MetricCard } from "@/components/common/MetricCard.tsx";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { ResourceTypeIcon } from "@/components/common/ResourceTypeIcon.tsx";
import { SectionHeader } from "@/components/common/SectionHeader.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Card, CardContent } from "@/components/ui/Card.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import {
  useIncidentsListQuery,
  useIncidentStatsQuery,
} from "@/features/incidents/hooks/useIncidents.ts";
import {
  useResourcesListQuery,
  useResourceStatsQuery,
} from "@/features/resources/hooks/useResources.ts";
import { useActiveSimulationQuery } from "@/features/simulations/hooks/useSimulations.ts";
import { useApiHealthQuery } from "@/hooks/useApiHealthQuery.ts";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import {
  formatDateTime,
  formatExactTimestampTooltip,
  formatRelativeTime,
} from "@/lib/utils/dateTime.ts";
import {
  formatCurrencyWithCode,
  formatDurationMs,
  formatEnvironmentLabel,
} from "@/lib/utils/formatters.ts";
const OverviewCharts = lazy(async () => {
  const mod = await import("./components/OverviewCharts.tsx");
  return { default: mod.OverviewCharts };
});

function formatUptime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;

  if (hrs > 0) {
    return `${hrs}h ${mins}m ${secs}s`;
  }
  if (mins > 0) {
    return `${mins}m ${secs}s`;
  }
  return `${secs}s`;
}

export function OverviewPage() {
  useDocumentTitle("Overview");
  const healthQuery = useApiHealthQuery();
  const resourceStatsQuery = useResourceStatsQuery();
  const manualIncidentStatsQuery = useIncidentStatsQuery("MANUAL");
  const criticalResourcesQuery = useResourcesListQuery({
    page: 1,
    limit: 5,
    status: "CRITICAL",
    sortBy: "updatedAt",
    sortOrder: "desc",
  });
  const recentIncidentsQuery = useIncidentsListQuery({
    page: 1,
    limit: 5,
    source: "MANUAL",
  });
  const activeSimQuery = useActiveSimulationQuery();

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timerId = window.setInterval(() => {
      setNow(new Date());
    }, 30_000);

    return () => {
      window.clearInterval(timerId);
    };
  }, []);

  const exactTimestamp = formatExactTimestampTooltip(healthQuery.data?.timestamp);
  const formattedTimestamp = formatDateTime(healthQuery.data?.timestamp);
  const relativeTimestamp = formatRelativeTime(healthQuery.data?.timestamp, now);

  const resourceStats = resourceStatsQuery.data;
  const incidentStats = manualIncidentStatsQuery.data;
  const activeSim = activeSimQuery.data?.simulation ?? null;

  const observedHealthResources = resourceStats
    ? (resourceStats.observedHealthResources ??
      resourceStats.healthyResources +
        resourceStats.warningResources +
        resourceStats.criticalResources)
    : 0;
  const monitoringCoverage = resourceStats?.monitoringCoverage;
  const costEstimatedResources = resourceStats
    ? (resourceStats.costEstimatedResources ?? resourceStats.totalResources)
    : 0;
  const allEstimatesUnset =
    Boolean(resourceStats) &&
    (resourceStats?.totalResources ?? 0) > 0 &&
    costEstimatedResources === 0;
  const cachedAwsCost = resourceStats?.cachedAwsCostSummary;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operations Overview"
        description="Monitor recorded infrastructure inventory, active manual incidents, MTTR, and estimated cost allocations."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to="/resources?action=create">Add Resource</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/topology">Open Topology</Link>
            </Button>
            <Button asChild size="sm">
              <Link to="/incidents">Report Incident</Link>
            </Button>
          </div>
        }
      />

      <section aria-label="API connectivity status" className="space-y-3">
        {healthQuery.isPending ? (
          <LoadingState label="Checking API availability..." rows={1} />
        ) : healthQuery.isError ? (
          <ErrorState
            title="API unavailable"
            description="The InfraLens service could not be reached. Retry once the API server is running."
            onRetry={() => void healthQuery.refetch()}
          />
        ) : (
          <Card>
            <CardContent className="p-4 sm:px-5 sm:py-3.5">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-success-border bg-success-soft text-success">
                      <Server aria-hidden="true" className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                        API status
                      </p>
                      <div className="mt-0.5 flex items-center gap-2">
                        <Badge variant="success">Available</Badge>
                        {healthQuery.data?.environment ? (
                          <span className="truncate font-mono text-[11px] text-foreground-secondary">
                            {healthQuery.data.environment}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-elevated text-foreground-secondary">
                      <Clock aria-hidden="true" className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                        Uptime
                      </p>
                      <p className="mt-0.5 font-mono text-[13px] font-medium text-foreground">
                        {formatUptime(healthQuery.data?.uptime ?? 0)}
                      </p>
                    </div>
                  </div>

                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-elevated text-foreground-secondary">
                      <Terminal aria-hidden="true" className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                        Last checked
                      </p>
                      <p
                        title={exactTimestamp}
                        className="mt-0.5 truncate text-[12px] font-medium text-foreground"
                      >
                        {formattedTimestamp}{" "}
                        <span className="text-foreground-secondary">
                          ({relativeTimestamp})
                        </span>
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid="toggle-technical-details"
                    aria-expanded={detailsOpen}
                    onClick={() => setDetailsOpen((prev) => !prev)}
                  >
                    {detailsOpen ? (
                      <>
                        Hide details
                        <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
                      </>
                    ) : (
                      <>
                        Details
                        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="refresh-health-button"
                    onClick={() => void healthQuery.refetch()}
                    disabled={healthQuery.isFetching}
                  >
                    <RefreshCw
                      aria-hidden="true"
                      className={`h-3.5 w-3.5 ${healthQuery.isFetching ? "animate-spin" : ""}`}
                    />
                    Refresh
                  </Button>
                </div>
              </div>

              {detailsOpen ? (
                <div className="mt-3 grid grid-cols-1 gap-2 border-t border-border-subtle pt-3 text-[12px] sm:grid-cols-3">
                  <div>
                    <span className="text-muted">Probe message: </span>
                    <span className="text-foreground">{healthQuery.data?.message}</span>
                  </div>
                  <div>
                    <span className="text-muted">Process scope: </span>
                    <span className="text-foreground">API process uptime</span>
                  </div>
                  <div>
                    <span className="text-muted">Timestamp: </span>
                    <span className="font-mono text-foreground">
                      {exactTimestamp ?? "—"}
                    </span>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        )}
      </section>

      {activeSim && activeSim.status === "ACTIVE" ? (
        <Card className="border-warning-border bg-warning-soft/35">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <Zap aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
              <div className="text-[13px]">
                <p className="font-semibold text-foreground">
                  Simulation Overlay Running on {activeSim.targetResourceSnapshot.name}
                </p>
                <p className="mt-0.5 text-foreground-secondary">
                  Recorded resource metrics below remain authoritative while the active
                  simulation models {activeSim.impactSummary.totalAffected} impacted
                  dependent(s).
                </p>
              </div>
            </div>
            <Button asChild variant="outline" size="sm" className="shrink-0">
              <Link to={`/simulations/${activeSim.id}`}>Inspect Simulation</Link>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {resourceStats && resourceStats.totalResources === 0 ? (
        <Card className="border-primary/30 bg-primary-soft/20">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-[13px]">
              <p className="font-semibold text-foreground">
                Welcome to your InfraLens workspace
              </p>
              <p className="mt-0.5 text-foreground-secondary">
                No infrastructure resources are registered yet. Add your first service,
                database, or gateway to unlock dependency mapping, incident tracking, and
                RootLens analysis.
              </p>
            </div>
            <Button asChild size="sm" className="shrink-0">
              <Link to="/resources?action=create">Add First Resource</Link>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <section aria-label="Operational KPI summary" className="space-y-3">
        {resourceStatsQuery.isError ? (
          <ErrorState
            description={getFriendlyErrorMessage(resourceStatsQuery.error)}
            onRetry={() => void resourceStatsQuery.refetch()}
          />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
              <MetricCard
                label="Total Resources"
                value={resourceStats?.totalResources ?? "—"}
                sublabel={
                  !resourceStats
                    ? "Loading..."
                    : observedHealthResources === 0
                      ? "No health observations available"
                      : `${resourceStats.healthPercentage.toFixed(0)}% recorded healthy (${observedHealthResources}/${resourceStats.totalResources} observed)`
                }
                icon={Server}
                tone="default"
                to="/resources"
              />
              <MetricCard
                label="Healthy Resources"
                value={resourceStats?.healthyResources ?? "—"}
                sublabel={
                  !resourceStats
                    ? "Loading..."
                    : observedHealthResources === 0
                      ? "No health observations available"
                      : "Recorded healthy"
                }
                icon={CheckCircle2}
                tone={(resourceStats?.healthyResources ?? 0) > 0 ? "success" : "default"}
                to="/resources?status=HEALTHY"
              />
              <MetricCard
                label="Warning Resources"
                value={resourceStats?.warningResources ?? "—"}
                sublabel={!resourceStats ? "Loading..." : "Recorded warning"}
                icon={AlertTriangle}
                tone={(resourceStats?.warningResources ?? 0) > 0 ? "warning" : "default"}
                to="/resources?status=WARNING"
              />
              <MetricCard
                label="Critical Resources"
                value={resourceStats?.criticalResources ?? "—"}
                sublabel={!resourceStats ? "Loading..." : "Recorded critical"}
                icon={AlertOctagon}
                tone={(resourceStats?.criticalResources ?? 0) > 0 ? "danger" : "default"}
                to="/resources?status=CRITICAL"
              />
              <MetricCard
                label="Unknown Health"
                value={resourceStats?.unknownResources ?? "—"}
                sublabel={
                  !resourceStats
                    ? "Loading..."
                    : resourceStats.unknownResources > 0
                      ? `Unknown or unverified (${observedHealthResources} of ${resourceStats.totalResources} observed)`
                      : "All resources verified"
                }
                icon={HelpCircle}
                tone={(resourceStats?.unknownResources ?? 0) > 0 ? "warning" : "default"}
                to="/resources?status=UNKNOWN"
              />
              <MetricCard
                label="Monitoring Coverage"
                value={
                  !resourceStats
                    ? "—"
                    : monitoringCoverage && monitoringCoverage.supportedResources > 0
                      ? `${monitoringCoverage.monitoredResources}/${monitoringCoverage.supportedResources}`
                      : "0/0"
                }
                sublabel={
                  !resourceStats
                    ? "Loading..."
                    : !monitoringCoverage || monitoringCoverage.supportedResources === 0
                      ? "No cloud monitoring targets"
                      : monitoringCoverage.monitoredResources === 0
                        ? "0% covered · No snapshots yet"
                        : `${monitoringCoverage.coveragePercentage.toFixed(0)}% covered · ${monitoringCoverage.healthVerifiedResources} health · ${monitoringCoverage.capacityOnlyResources} capacity${monitoringCoverage.staleSnapshotResources > 0 ? ` · ${monitoringCoverage.staleSnapshotResources} stale` : ""}`
                }
                icon={Radar}
                tone={
                  monitoringCoverage && monitoringCoverage.staleSnapshotResources > 0
                    ? "warning"
                    : monitoringCoverage && monitoringCoverage.monitoredResources > 0
                      ? "primary"
                      : "default"
                }
                to="/monitoring"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <MetricCard
                label="Active Incidents"
                value={incidentStats?.activeIncidents ?? "—"}
                sublabel={
                  incidentStats
                    ? `${incidentStats.activeCriticalIncidents} active P1 critical (Manual)`
                    : "Loading..."
                }
                icon={Flame}
                tone={(incidentStats?.activeIncidents ?? 0) > 0 ? "danger" : "default"}
                to="/incidents?source=MANUAL"
              />
              <MetricCard
                label="Manual MTTR"
                value={
                  incidentStats
                    ? formatDurationMs(incidentStats.meanTimeToResolutionMs, "N/A")
                    : "—"
                }
                sublabel={
                  incidentStats
                    ? `${incidentStats.resolvedIncidents} resolved manual incidents`
                    : "Loading..."
                }
                icon={Activity}
                tone="intelligence"
                to="/incidents?source=MANUAL&status=RESOLVED"
              />
              <MetricCard
                label="Estimated Monthly Cost"
                value={
                  !resourceStats ? (
                    "—"
                  ) : allEstimatesUnset ? (
                    "No estimates available"
                  ) : (
                    <CurrencyDisplay amountUsd={resourceStats.monthlyCostUsd} />
                  )
                }
                sublabel={
                  !resourceStats ? (
                    "Loading..."
                  ) : allEstimatesUnset ? (
                    `0 of ${resourceStats.totalResources} resources have estimates`
                  ) : costEstimatedResources < resourceStats.totalResources ? (
                    <span>
                      Estimated for {costEstimatedResources} of{" "}
                      {resourceStats.totalResources} resources
                    </span>
                  ) : (
                    <span>
                      Recorded allocations ·{" "}
                      <CurrencyDisplay amountUsd={resourceStats.annualCostUsd} />
                      /yr
                    </span>
                  )
                }
                icon={DollarSign}
                tone="primary"
                to="/resources?sortBy=monthlyCostUsd&sortOrder=desc"
              />
            </div>

            {cachedAwsCost?.available ? (
              <Card className="border-primary/25 bg-primary-soft/15">
                <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-0.5 text-[13px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        AWS Account Expenditure (Cached):{" "}
                        {cachedAwsCost.multiCurrencyDetected
                          ? "Mixed currencies"
                          : formatCurrencyWithCode(
                              cachedAwsCost.currentMonthToDateAmount,
                              cachedAwsCost.currency,
                              "Data unavailable",
                            )}
                      </span>
                      <Badge variant={cachedAwsCost.stale ? "warning" : "primary"}>
                        {cachedAwsCost.stale ? "Stale Cache" : "Cached Cost Explorer"}
                      </Badge>
                      {cachedAwsCost.estimated ? (
                        <Badge variant="warning">Estimated AWS Billing</Badge>
                      ) : null}
                    </div>
                    <p className="text-[12px] text-foreground-secondary">
                      {cachedAwsCost.connectionName ?? "AWS Account"}{" "}
                      {cachedAwsCost.maskedAccountId
                        ? `(${cachedAwsCost.maskedAccountId}) `
                        : ""}
                      month-to-date UnblendedCost
                      {cachedAwsCost.fetchedAt ? (
                        <>
                          {" "}
                          · Refreshed <RelativeTime value={cachedAwsCost.fetchedAt} />
                        </>
                      ) : null}
                      . Kept separate from manual inventory cost allocations.
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm" className="shrink-0">
                    <Link to="/costs">Open Cost Analytics</Link>
                  </Button>
                </CardContent>
              </Card>
            ) : null}
          </>
        )}
      </section>

      <Suspense fallback={<LoadingState label="Loading charts..." rows={3} />}>
        <OverviewCharts
          resourceStats={resourceStats}
          resourceStatsLoading={resourceStatsQuery.isLoading}
          resourceStatsError={
            resourceStatsQuery.isError
              ? getFriendlyErrorMessage(resourceStatsQuery.error)
              : null
          }
          onRetryResourceStats={() => void resourceStatsQuery.refetch()}
          incidentStats={incidentStats}
          incidentStatsLoading={manualIncidentStatsQuery.isLoading}
          incidentStatsError={
            manualIncidentStatsQuery.isError
              ? getFriendlyErrorMessage(manualIncidentStatsQuery.error)
              : null
          }
          onRetryIncidentStats={() => void manualIncidentStatsQuery.refetch()}
        />
      </Suspense>

      <section
        aria-label="Critical attention and recent incidents"
        className="grid grid-cols-1 gap-5 lg:grid-cols-2"
      >
        <div className="space-y-3">
          <SectionHeader
            title="Critical Resources"
            description="Resources currently recorded in CRITICAL state."
            action={
              <Button asChild variant="ghost" size="sm">
                <Link to="/resources?status=CRITICAL">
                  View all
                  <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                </Link>
              </Button>
            }
          />
          {criticalResourcesQuery.isLoading ? (
            <LoadingState label="Loading critical resources..." rows={3} />
          ) : criticalResourcesQuery.isError ? (
            <ErrorState
              description={getFriendlyErrorMessage(criticalResourcesQuery.error)}
              onRetry={() => void criticalResourcesQuery.refetch()}
            />
          ) : (criticalResourcesQuery.data?.resources.length ?? 0) === 0 ? (
            <EmptyState
              icon={Server}
              title="No critical resources"
              description="Zero inventory resources currently report CRITICAL recorded health."
            />
          ) : (
            <div className="space-y-2">
              {criticalResourcesQuery.data?.resources.map((resource) => (
                <Card key={resource.id} className="p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        to={`/resources/${resource.id}`}
                        className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary"
                      >
                        <ResourceTypeIcon type={resource.type} />
                        <span className="truncate">{resource.name}</span>
                      </Link>
                      <p className="mt-0.5 text-[12px] text-foreground-secondary">
                        {formatEnvironmentLabel(resource.environment)} · {resource.region}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={resource.status} />
                      <Button asChild variant="outline" size="sm" className="h-7 text-xs">
                        <Link to={`/root-cause?resourceId=${resource.id}`}>
                          <Radar aria-hidden="true" className="h-3 w-3" />
                          RootLens
                        </Link>
                      </Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <SectionHeader
            title="Recent Manual Incidents"
            description="Latest operational incidents excluding simulation drills."
            action={
              <Button asChild variant="ghost" size="sm">
                <Link to="/incidents?source=MANUAL">
                  View all
                  <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                </Link>
              </Button>
            }
          />
          {recentIncidentsQuery.isLoading ? (
            <LoadingState label="Loading recent incidents..." rows={3} />
          ) : recentIncidentsQuery.isError ? (
            <ErrorState
              description={getFriendlyErrorMessage(recentIncidentsQuery.error)}
              onRetry={() => void recentIncidentsQuery.refetch()}
            />
          ) : (recentIncidentsQuery.data?.incidents.length ?? 0) === 0 ? (
            <EmptyState
              icon={Flame}
              title="No manual incidents yet"
              description="Reported production or staging incidents will appear here."
            />
          ) : (
            <div className="space-y-2">
              {recentIncidentsQuery.data?.incidents.map((incident) => (
                <Card key={incident.id} className="p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        to={`/incidents/${incident.id}`}
                        className="flex items-center gap-2 font-medium text-foreground hover:text-primary"
                      >
                        <span className="font-mono text-[12px] text-primary">
                          {incident.incidentNumber}
                        </span>
                        <span className="truncate">{incident.title}</span>
                      </Link>
                      <p className="mt-0.5 text-[12px] text-foreground-secondary">
                        Origin: {incident.originResourceSnapshot.name} ·{" "}
                        {incident.impactSummary.totalAffected} impacted ·{" "}
                        <RelativeTime value={incident.openedAt} />
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={incident.severity} />
                      <StatusBadge status={incident.status} />
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
