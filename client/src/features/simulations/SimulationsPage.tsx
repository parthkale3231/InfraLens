import { SIMULATION_STATUSES, type SimulationStatus } from "@infralens/shared";
import { Activity, Plus, Radar, RotateCcw, Zap } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DataTable, type DataTableColumn } from "@/components/common/DataTable.tsx";
import { FilterBar } from "@/components/common/FilterBar.tsx";
import { MetricCard } from "@/components/common/MetricCard.tsx";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { ResourceTypeIcon } from "@/components/common/ResourceTypeIcon.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card.tsx";
import { Select } from "@/components/ui/Select.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { formatDurationMs, formatSimulationStatusLabel } from "@/lib/utils/formatters.ts";
import { RecoverSimulationDialog } from "./components/RecoverSimulationDialog.tsx";
import { SimulationOverlayTable } from "./components/SimulationOverlayTable.tsx";
import { StartSimulationDialog } from "./components/StartSimulationDialog.tsx";
import {
  useActiveSimulationQuery,
  useSimulationsListQuery,
} from "./hooks/useSimulations.ts";
import type { SimulationDto, SimulationQueryParams } from "./types/simulation.ts";

function parseStatusParam(raw: string | null): SimulationStatus | undefined {
  if (!raw) {
    return undefined;
  }
  return SIMULATION_STATUSES.includes(raw as SimulationStatus)
    ? (raw as SimulationStatus)
    : undefined;
}

function parsePositiveInt(raw: string | null): number {
  if (!raw) {
    return 1;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export function SimulationsPage() {
  useDocumentTitle("Simulations");
  const [searchParams, setSearchParams] = useSearchParams();

  const [startOpen, setStartOpen] = useState(false);
  const [recoverTarget, setRecoverTarget] = useState<SimulationDto | null>(null);

  const queryParams = useMemo<SimulationQueryParams>(() => {
    const status = parseStatusParam(searchParams.get("status"));
    const page = parsePositiveInt(searchParams.get("page"));
    return {
      page,
      limit: 10,
      ...(status ? { status } : {}),
    };
  }, [searchParams]);

  const activeQuery = useActiveSimulationQuery();
  const historyQuery = useSimulationsListQuery(queryParams);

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

  const activeSimulation = activeQuery.data?.simulation ?? null;
  const activeOverlay = activeQuery.data?.overlay ?? null;

  const columns = useMemo<readonly DataTableColumn<SimulationDto>[]>(
    () => [
      {
        id: "target",
        header: "Target Resource",
        cell: (sim) => (
          <div className="min-w-[180px]">
            <Link
              to={`/simulations/${sim.id}`}
              className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary"
            >
              <ResourceTypeIcon type={sim.targetResourceSnapshot.type} />
              <span>{sim.targetResourceSnapshot.name}</span>
            </Link>
            <p className="mt-0.5 font-mono text-[11px] text-foreground-secondary">
              {sim.incidentNumber}
            </p>
          </div>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: (sim) => <StatusBadge status={sim.status} />,
      },
      {
        id: "severity",
        header: "Severity",
        cell: (sim) => <StatusBadge status={sim.incidentSeverity} />,
      },
      {
        id: "impact",
        header: "Impacted",
        align: "right",
        cell: (sim) => (
          <span className="font-semibold tabular-nums">
            {sim.impactSummary.totalAffected}
          </span>
        ),
      },
      {
        id: "duration",
        header: "Duration",
        cell: (sim) => (
          <span className="font-mono text-[12px] text-foreground-secondary">
            {sim.durationMs !== undefined ? formatDurationMs(sim.durationMs) : "Running"}
          </span>
        ),
      },
      {
        id: "startedAt",
        header: "Started",
        cell: (sim) => <RelativeTime value={sim.startedAt} />,
      },
      {
        id: "actions",
        header: "Actions",
        align: "right",
        cell: (sim) => (
          <div className="flex items-center justify-end gap-1.5">
            <Button asChild variant="outline" size="sm" className="h-7 text-xs">
              <Link to={`/simulations/${sim.id}`}>Inspect</Link>
            </Button>
            <Button asChild variant="ghost" size="sm" className="h-7 text-xs">
              <Link to={`/incidents/${sim.incidentId}`}>Incident</Link>
            </Button>
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Failure Simulations"
        description="Run non-destructive failure drills with real blast-radius calculation, simulated RootLens evidence, and safe recovery."
        actions={
          !activeSimulation ? (
            <Button type="button" size="sm" onClick={() => setStartOpen(true)}>
              <Plus aria-hidden="true" className="h-4 w-4" />
              Start Failure Simulation
            </Button>
          ) : null
        }
      />

      <section aria-label="Active simulation workspace">
        {activeQuery.isLoading ? (
          <LoadingState label="Checking active failure simulations..." rows={3} />
        ) : activeQuery.isError ? (
          <ErrorState
            description={getFriendlyErrorMessage(activeQuery.error)}
            onRetry={() => void activeQuery.refetch()}
          />
        ) : activeSimulation && activeSimulation.status === "ACTIVE" ? (
          <div className="space-y-4">
            <Card className="border-warning-border bg-warning-soft/25">
              <CardHeader>
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="danger">
                        <Zap aria-hidden="true" className="h-3 w-3" />
                        Active Simulation
                      </Badge>
                      <StatusBadge status={activeSimulation.incidentSeverity} />
                      <Link
                        to={`/incidents/${activeSimulation.incidentId}`}
                        className="font-mono text-[12px] font-semibold text-primary underline underline-offset-2"
                      >
                        {activeSimulation.incidentNumber}
                      </Link>
                    </div>
                    <CardTitle className="mt-2">
                      Simulated Failure: {activeSimulation.targetResourceSnapshot.name}
                    </CardTitle>
                    <CardDescription className="mt-1">
                      Started{" "}
                      <RelativeTime value={activeSimulation.startedAt} mode="datetime" />.
                      Active non-destructive failure overlay — recorded resource health
                      remains unchanged.
                    </CardDescription>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button asChild variant="outline" size="sm">
                      <Link
                        to={`/root-cause?mode=simulation&simulationId=${activeSimulation.id}&resourceId=${
                          activeOverlay?.resources
                            .filter((item) => item.simulationState === "IMPACTED")
                            .sort(
                              (a, b) =>
                                (a.dependencyDistance ?? 999) -
                                  (b.dependencyDistance ?? 999) ||
                                a.name.localeCompare(b.name),
                            )[0]?.resourceId ?? activeSimulation.targetResourceId
                        }`}
                      >
                        <Radar aria-hidden="true" className="h-3.5 w-3.5" />
                        Simulated RootLens
                      </Link>
                    </Button>
                    <Button asChild variant="outline" size="sm">
                      <Link to={`/simulations/${activeSimulation.id}`}>
                        <Activity aria-hidden="true" className="h-3.5 w-3.5" />
                        Full Details
                      </Link>
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={() => setRecoverTarget(activeSimulation)}
                    >
                      <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                      Recover Simulation
                    </Button>
                  </div>
                </div>
              </CardHeader>

              <CardContent>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <MetricCard
                    label="Affected Dependents"
                    value={activeSimulation.impactSummary.totalAffected}
                    tone="warning"
                  />
                  <MetricCard
                    label="Direct Impact"
                    value={activeSimulation.impactSummary.directlyAffected}
                  />
                  <MetricCard
                    label="Indirect Impact"
                    value={activeSimulation.impactSummary.indirectlyAffected}
                  />
                  <MetricCard
                    label="Max Depth"
                    value={`${activeSimulation.impactSummary.maximumDepth} hops`}
                  />
                </div>
              </CardContent>
            </Card>

            {activeOverlay ? (
              <SimulationOverlayTable
                simulationId={activeSimulation.id}
                overlay={activeOverlay}
              />
            ) : null}
          </div>
        ) : (
          <EmptyState
            icon={Zap}
            title="No active failure simulation"
            description="Select any infrastructure resource to simulate a non-destructive outage, inspect blast radius, and test RootLens without altering real recorded statuses."
            action={
              <Button type="button" size="sm" onClick={() => setStartOpen(true)}>
                <Zap aria-hidden="true" className="h-3.5 w-3.5" />
                Start Failure Simulation
              </Button>
            }
          />
        )}
      </section>

      <section aria-label="Simulation execution history" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-foreground">
            Simulation History
          </h2>
        </div>

        <FilterBar
          hasActiveFilters={Boolean(queryParams.status)}
          onReset={() => setSearchParams({}, { replace: true })}
        >
          <Select
            aria-label="Filter simulations by status"
            value={queryParams.status ?? ""}
            onChange={(event) =>
              updateParam({
                status: (event.target.value as SimulationStatus) || undefined,
              })
            }
            className="w-full sm:w-44"
          >
            <option value="">All Statuses</option>
            {SIMULATION_STATUSES.map((status) => (
              <option key={status} value={status}>
                {formatSimulationStatusLabel(status)}
              </option>
            ))}
          </Select>
        </FilterBar>

        <DataTable
          data={historyQuery.data?.simulations ?? []}
          columns={columns}
          getRowKey={(row) => row.id}
          isLoading={historyQuery.isLoading}
          errorMessage={
            historyQuery.isError ? getFriendlyErrorMessage(historyQuery.error) : null
          }
          onRetry={() => void historyQuery.refetch()}
          pagination={historyQuery.data?.pagination}
          onPageChange={(nextPage) => updateParam({ page: String(nextPage) }, false)}
          itemLabel="simulations"
          caption="Simulation execution history"
          emptyState={
            <EmptyState
              icon={Activity}
              title="No simulation history recorded"
              description="Completed or active failure simulations will be archived here with recovery notes and durations."
            />
          }
          renderMobileCard={(sim) => (
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <Link
                    to={`/simulations/${sim.id}`}
                    className="font-medium text-foreground hover:text-primary"
                  >
                    {sim.targetResourceSnapshot.name}
                  </Link>
                  <p className="font-mono text-[11px] text-foreground-secondary">
                    {sim.incidentNumber} · {sim.impactSummary.totalAffected} impacted
                  </p>
                </div>
                <StatusBadge status={sim.status} />
              </div>
              <div className="flex items-center justify-between text-[12px] text-foreground-secondary">
                <span>
                  {sim.durationMs !== undefined
                    ? `Duration: ${formatDurationMs(sim.durationMs)}`
                    : "Running"}
                </span>
                <RelativeTime value={sim.startedAt} />
              </div>
            </div>
          )}
        />
      </section>

      <StartSimulationDialog open={startOpen} onOpenChange={setStartOpen} />
      <RecoverSimulationDialog
        simulation={recoverTarget}
        open={Boolean(recoverTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setRecoverTarget(null);
          }
        }}
      />
    </div>
  );
}
