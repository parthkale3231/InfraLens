import {
  INCIDENT_SEVERITIES,
  INCIDENT_SOURCES,
  INCIDENT_STATUSES,
  type IncidentSeverity,
  type IncidentSource,
  type IncidentStatus,
} from "@infralens/shared";
import { Activity, AlertOctagon, Flame, Plus, Radar, ShieldAlert } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DataTable, type DataTableColumn } from "@/components/common/DataTable.tsx";
import { FilterBar } from "@/components/common/FilterBar.tsx";
import { MetricCard } from "@/components/common/MetricCard.tsx";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { SearchInput } from "@/components/common/SearchInput.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Select } from "@/components/ui/Select.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import {
  formatDurationMs,
  formatEnvironmentLabel,
  formatIncidentSeverityLabel,
  formatIncidentSourceLabel,
  formatIncidentStatusLabel,
} from "@/lib/utils/formatters.ts";
import { ReportIncidentDrawer } from "./components/ReportIncidentDrawer.tsx";
import { useIncidentsListQuery, useIncidentStatsQuery } from "./hooks/useIncidents.ts";
import type { IncidentQueryParams, IncidentSummaryDto } from "./types/incident.ts";

function parseEnumParam<T extends string>(
  raw: string | null,
  allowed: readonly T[],
): T | undefined {
  if (!raw) {
    return undefined;
  }
  return allowed.includes(raw as T) ? (raw as T) : undefined;
}

function parsePositiveIntParam(raw: string | null, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function IncidentsPage() {
  useDocumentTitle("Incidents");
  const [searchParams, setSearchParams] = useSearchParams();

  const createOriginId = searchParams.get("createOriginId") ?? "";
  const [drawerOpenState, setDrawerOpenState] = useState(false);
  const [statsScope, setStatsScope] = useState<IncidentSource>("MANUAL");

  const createDrawerOpen = drawerOpenState || Boolean(createOriginId);

  const queryParams = useMemo<IncidentQueryParams>(() => {
    const search = searchParams.get("search")?.trim() ?? "";
    const status = parseEnumParam(searchParams.get("status"), INCIDENT_STATUSES);
    const severity = parseEnumParam(searchParams.get("severity"), INCIDENT_SEVERITIES);
    const source = parseEnumParam(searchParams.get("source"), INCIDENT_SOURCES);
    const originResourceId = searchParams.get("originResourceId")?.trim() || undefined;
    const page = parsePositiveIntParam(searchParams.get("page"), 1);

    return {
      page,
      limit: 12,
      ...(search ? { search } : {}),
      ...(status ? { status } : {}),
      ...(severity ? { severity } : {}),
      ...(source ? { source } : {}),
      ...(originResourceId ? { originResourceId } : {}),
    };
  }, [searchParams]);

  const listQuery = useIncidentsListQuery(queryParams);
  const statsQuery = useIncidentStatsQuery(statsScope);

  const updateParam = useCallback(
    (patch: Record<string, string | undefined>, resetPage = true) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(patch)) {
            if (!value) {
              next.delete(key);
            } else {
              next.set(key, value);
            }
          }
          if (resetPage) {
            next.delete("page");
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const handleResetFilters = useCallback(() => {
    setSearchParams({}, { replace: true });
  }, [setSearchParams]);

  const hasActiveFilters = Boolean(
    queryParams.search ||
    queryParams.status ||
    queryParams.severity ||
    queryParams.source ||
    queryParams.originResourceId,
  );

  const columns = useMemo<readonly DataTableColumn<IncidentSummaryDto>[]>(
    () => [
      {
        id: "incidentNumber",
        header: "Incident",
        className: "max-w-[300px]",
        cell: (incident) => (
          <div className="min-w-0">
            <Link
              to={`/incidents/${incident.id}`}
              title={`${incident.incidentNumber}: ${incident.title}`}
              className="flex items-center gap-2 font-medium text-foreground hover:text-primary"
            >
              <span className="shrink-0 whitespace-nowrap font-mono text-[12px] font-semibold text-primary">
                {incident.incidentNumber}
              </span>
              <span className="truncate">{incident.title}</span>
            </Link>
            <p
              title={`${incident.originResourceSnapshot.name} (${formatEnvironmentLabel(incident.originResourceSnapshot.environment)})`}
              className="mt-0.5 truncate text-[11px] text-foreground-secondary"
            >
              Origin: {incident.originResourceSnapshot.name} ·{" "}
              {formatEnvironmentLabel(incident.originResourceSnapshot.environment)} ·{" "}
              {incident.timelineCount} event(s)
            </p>
          </div>
        ),
      },
      {
        id: "severity",
        header: "Severity",
        cell: (incident) => <StatusBadge status={incident.severity} />,
      },
      {
        id: "status",
        header: "Status",
        cell: (incident) => <StatusBadge status={incident.status} />,
      },
      {
        id: "source",
        header: "Source",
        cell: (incident) => (
          <Badge variant={incident.source === "SIMULATION" ? "warning" : "primary"}>
            {formatIncidentSourceLabel(incident.source)}
          </Badge>
        ),
      },
      {
        id: "impact",
        header: "Impact",
        align: "right",
        className: "whitespace-nowrap",
        cell: (incident) => (
          <div className="tabular-nums">
            <span className="font-semibold text-foreground">
              {incident.impactSummary.totalAffected}
            </span>{" "}
            <span className="text-[11px] text-foreground-secondary">affected</span>
          </div>
        ),
      },
      {
        id: "openedAt",
        header: "Opened",
        className: "whitespace-nowrap",
        cell: (incident) => (
          <RelativeTime
            value={incident.openedAt}
            className="text-[12px] text-foreground-secondary"
          />
        ),
      },
      {
        id: "actions",
        header: "Actions",
        align: "right",
        className: "whitespace-nowrap",
        cell: (incident) => (
          <div className="flex items-center justify-end gap-1.5">
            <Button asChild variant="outline" size="sm" className="h-7 text-xs">
              <Link to={`/incidents/${incident.id}`}>Investigate</Link>
            </Button>
            {incident.source === "SIMULATION" &&
            incident.simulation?.status === "ACTIVE" ? (
              <Button asChild variant="ghost" size="sm" className="h-7 text-xs">
                <Link
                  to={`/root-cause?mode=simulation&simulationId=${incident.id}&resourceId=${incident.originResourceId}`}
                  title="Investigate in Simulated RootLens"
                >
                  <Radar aria-hidden="true" className="h-3 w-3" />
                  RootLens
                </Link>
              </Button>
            ) : (
              <Button asChild variant="ghost" size="sm" className="h-7 text-xs">
                <Link
                  to={`/root-cause?mode=incident&incidentId=${incident.id}`}
                  title="Investigate in RootLens"
                >
                  <Radar aria-hidden="true" className="h-3 w-3" />
                  RootLens
                </Link>
              </Button>
            )}
          </div>
        ),
      },
    ],
    [],
  );

  const stats = statsQuery.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Incident Management"
        description="Track operational incidents with immutable failure-impact snapshots, lifecycle enforcement, and auditable investigation timelines."
        actions={
          <Button type="button" size="sm" onClick={() => setDrawerOpenState(true)}>
            <Plus aria-hidden="true" className="h-4 w-4" />
            Report Incident
          </Button>
        }
      />

      <section aria-label="Incident analytics summary" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[12px] font-medium text-foreground-secondary">
            Metrics Scope:{" "}
            <strong className="text-foreground">
              {statsScope === "MANUAL"
                ? "Manual Operational Incidents (Default)"
                : "Simulation Drill Incidents Only"}
            </strong>
          </p>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant={statsScope === "MANUAL" ? "primary" : "outline"}
              size="sm"
              className="h-7 text-xs"
              onClick={() => setStatsScope("MANUAL")}
            >
              Manual KPIs
            </Button>
            <Button
              type="button"
              variant={statsScope === "SIMULATION" ? "primary" : "outline"}
              size="sm"
              className="h-7 text-xs"
              onClick={() => setStatsScope("SIMULATION")}
            >
              Simulation KPIs
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label={`Active (${formatIncidentSourceLabel(statsScope)})`}
            value={stats?.activeIncidents ?? "—"}
            sublabel={
              stats
                ? `${stats.openIncidents} open · ${stats.investigatingIncidents} investigating · ${stats.mitigatedIncidents} mitigated`
                : "Loading..."
            }
            icon={Flame}
            tone={(stats?.activeIncidents ?? 0) > 0 ? "danger" : "default"}
          />
          <MetricCard
            label="Active P1 Critical"
            value={stats?.activeCriticalIncidents ?? "—"}
            sublabel="Unresolved severity P1"
            icon={AlertOctagon}
            tone={(stats?.activeCriticalIncidents ?? 0) > 0 ? "danger" : "default"}
          />
          <MetricCard
            label={`MTTR (${formatIncidentSourceLabel(statsScope)})`}
            value={stats ? formatDurationMs(stats.meanTimeToResolutionMs, "N/A") : "—"}
            sublabel={
              stats
                ? `${stats.resolvedIncidents} resolved out of ${stats.totalIncidents}`
                : "Loading..."
            }
            icon={Activity}
            tone="intelligence"
          />
          <MetricCard
            label="Severity P1–P4 Count"
            value={stats?.totalIncidents ?? "—"}
            sublabel={
              stats
                ? `P1:${stats.severityDistribution.P1} P2:${stats.severityDistribution.P2} P3:${stats.severityDistribution.P3} P4:${stats.severityDistribution.P4}`
                : "Loading..."
            }
            icon={ShieldAlert}
          />
        </div>
      </section>

      <FilterBar hasActiveFilters={hasActiveFilters} onReset={handleResetFilters}>
        <SearchInput
          value={queryParams.search ?? ""}
          onChange={(search) => updateParam({ search: search || undefined })}
          placeholder="Search incident # or title..."
          label="Search incidents"
          className="w-full sm:w-64"
        />

        <Select
          aria-label="Filter by incident status"
          value={queryParams.status ?? ""}
          onChange={(event) =>
            updateParam({
              status: (event.target.value as IncidentStatus) || undefined,
            })
          }
          className="w-full sm:w-40"
        >
          <option value="">All Statuses</option>
          {INCIDENT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {formatIncidentStatusLabel(status)}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Filter by incident severity"
          value={queryParams.severity ?? ""}
          onChange={(event) =>
            updateParam({
              severity: (event.target.value as IncidentSeverity) || undefined,
            })
          }
          className="w-full sm:w-40"
        >
          <option value="">All Severities</option>
          {INCIDENT_SEVERITIES.map((severity) => (
            <option key={severity} value={severity}>
              {formatIncidentSeverityLabel(severity)}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Filter by incident source"
          value={queryParams.source ?? ""}
          onChange={(event) =>
            updateParam({
              source: (event.target.value as IncidentSource) || undefined,
            })
          }
          className="w-full sm:w-40"
        >
          <option value="">All Sources</option>
          {INCIDENT_SOURCES.map((source) => (
            <option key={source} value={source}>
              {formatIncidentSourceLabel(source)}
            </option>
          ))}
        </Select>
      </FilterBar>

      <DataTable
        data={listQuery.data?.incidents ?? []}
        columns={columns}
        getRowKey={(row) => row.id}
        isLoading={listQuery.isLoading}
        errorMessage={listQuery.isError ? getFriendlyErrorMessage(listQuery.error) : null}
        onRetry={() => void listQuery.refetch()}
        pagination={listQuery.data?.pagination}
        onPageChange={(nextPage) => updateParam({ page: String(nextPage) }, false)}
        itemLabel="incidents"
        caption="Incidents workspace list"
        emptyState={
          <EmptyState
            icon={Flame}
            title={
              hasActiveFilters
                ? "No incidents match your filters"
                : "No incidents recorded yet"
            }
            description={
              hasActiveFilters
                ? "Clear or adjust your incident filters to see matching records."
                : "Report an operational incident against any resource or trigger a failure simulation drill."
            }
            action={
              hasActiveFilters ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleResetFilters}
                >
                  Reset Filters
                </Button>
              ) : (
                <Button type="button" size="sm" onClick={() => setDrawerOpenState(true)}>
                  <Plus aria-hidden="true" className="h-4 w-4" />
                  Report Incident
                </Button>
              )
            }
          />
        }
        renderMobileCard={(incident) => (
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <Link
                  to={`/incidents/${incident.id}`}
                  className="block font-medium text-foreground hover:text-primary"
                >
                  <span className="mr-1.5 font-mono text-[12px] text-primary">
                    {incident.incidentNumber}
                  </span>
                  <span>{incident.title}</span>
                </Link>
                <p className="mt-0.5 text-[11px] text-foreground-secondary">
                  Origin: {incident.originResourceSnapshot.name} ·{" "}
                  {incident.impactSummary.totalAffected} impacted
                </p>
              </div>
              <StatusBadge status={incident.status} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <div className="flex items-center gap-1.5">
                <StatusBadge status={incident.severity} />
                <Badge variant={incident.source === "SIMULATION" ? "warning" : "primary"}>
                  {formatIncidentSourceLabel(incident.source)}
                </Badge>
              </div>
              <RelativeTime value={incident.openedAt} />
            </div>

            <div className="flex justify-end gap-2 border-t border-border-subtle pt-2">
              <Button asChild variant="outline" size="sm">
                <Link to={`/incidents/${incident.id}`}>Investigate</Link>
              </Button>
            </div>
          </div>
        )}
      />

      <ReportIncidentDrawer
        open={createDrawerOpen}
        onOpenChange={(open) => {
          setDrawerOpenState(open);
          if (!open && createOriginId) {
            updateParam({ createOriginId: undefined }, false);
          }
        }}
        defaultOriginResourceId={createOriginId}
      />
    </div>
  );
}
