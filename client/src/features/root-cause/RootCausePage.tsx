import { Flame, Radar, RefreshCw, Server, Zap } from "lucide-react";
import { useCallback, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { IncidentSelector } from "@/components/common/IncidentSelector.tsx";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { ResourceSelector } from "@/components/common/ResourceSelector.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/common/Tabs.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Card, CardContent } from "@/components/ui/Card.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { useActiveSimulationQuery } from "@/features/simulations/hooks/useSimulations.ts";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { RootCauseAnalysisPanel } from "./components/RootCauseAnalysisPanel.tsx";
import {
  useIncidentRootCauseQuery,
  useResourceRootCauseQuery,
  useSimulationRootCauseQuery,
} from "./hooks/useRootCause.ts";

type RootCauseMode = "resource" | "incident" | "simulation";

function parseMode(
  raw: string | null,
  hasIncidentId: boolean,
  hasSimulationId: boolean,
): RootCauseMode {
  if (raw === "simulation" || (!raw && hasSimulationId)) {
    return "simulation";
  }
  if (raw === "incident" || (!raw && hasIncidentId)) {
    return "incident";
  }
  return "resource";
}

export function RootCausePage() {
  useDocumentTitle("RootLens");
  const [searchParams, setSearchParams] = useSearchParams();

  const resourceId = searchParams.get("resourceId")?.trim() ?? "";
  const incidentId = searchParams.get("incidentId")?.trim() ?? "";
  const simulationIdParam = searchParams.get("simulationId")?.trim() ?? "";
  const mode = parseMode(
    searchParams.get("mode"),
    Boolean(incidentId),
    Boolean(simulationIdParam),
  );

  const activeSimulationQuery = useActiveSimulationQuery();
  const activeSimulation = activeSimulationQuery.data?.simulation ?? null;
  const activeOverlay = activeSimulationQuery.data?.overlay ?? null;
  const impactedOverlayResources = useMemo(
    () =>
      (activeOverlay?.resources ?? [])
        .filter((item) => item.simulationState === "IMPACTED")
        .sort(
          (a, b) =>
            (a.dependencyDistance ?? 999) - (b.dependencyDistance ?? 999) ||
            a.name.localeCompare(b.name),
        ),
    [activeOverlay?.resources],
  );
  const effectiveSimulationId =
    simulationIdParam ||
    (activeSimulation?.status === "ACTIVE" ? activeSimulation.id : "");

  const effectiveSimResourceId =
    mode === "simulation"
      ? resourceId ||
        impactedOverlayResources[0]?.resourceId ||
        activeSimulation?.targetResourceId ||
        ""
      : "";

  const resourceRcaQuery = useResourceRootCauseQuery(
    resourceId || undefined,
    mode === "resource" && Boolean(resourceId),
  );
  const incidentRcaQuery = useIncidentRootCauseQuery(
    incidentId || undefined,
    mode === "incident" && Boolean(incidentId),
  );
  const simulationRcaQuery = useSimulationRootCauseQuery(
    effectiveSimulationId || undefined,
    effectiveSimResourceId || undefined,
    mode === "simulation" &&
      Boolean(effectiveSimulationId) &&
      Boolean(effectiveSimResourceId),
  );

  const updateParams = useCallback(
    (patch: Record<string, string | undefined>) => {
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
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const handleModeChange = (nextMode: string) => {
    if (nextMode === "resource" || nextMode === "incident" || nextMode === "simulation") {
      updateParams({ mode: nextMode });
    }
  };

  const activeQuery = useMemo(() => {
    if (mode === "incident") {
      return incidentRcaQuery;
    }
    if (mode === "simulation") {
      return simulationRcaQuery;
    }
    return resourceRcaQuery;
  }, [incidentRcaQuery, mode, resourceRcaQuery, simulationRcaQuery]);

  const canRunRefresh =
    (mode === "resource" && Boolean(resourceId)) ||
    (mode === "incident" && Boolean(incidentId)) ||
    (mode === "simulation" &&
      Boolean(effectiveSimulationId) &&
      Boolean(effectiveSimResourceId));

  return (
    <div className="space-y-6">
      <PageHeader
        title="RootLens Analysis"
        description="Deterministic forward-BFS dependency analysis ranking plausible failing components using explicit rule-based evidence."
        actions={
          canRunRefresh ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={activeQuery.isFetching}
              onClick={() => void activeQuery.refetch()}
            >
              <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
              Re-run Analysis
            </Button>
          ) : null
        }
      />

      <Card>
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Tabs value={mode} onValueChange={handleModeChange}>
              <TabsList aria-label="RootLens analysis context">
                <TabsTrigger value="resource">
                  <Server aria-hidden="true" className="h-3.5 w-3.5" />
                  Resource Analysis
                </TabsTrigger>
                <TabsTrigger value="incident">
                  <Flame aria-hidden="true" className="h-3.5 w-3.5" />
                  Incident Analysis
                </TabsTrigger>
                <TabsTrigger value="simulation">
                  <Zap aria-hidden="true" className="h-3.5 w-3.5" />
                  Simulation Analysis
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          {mode === "resource" ? (
            <div className="max-w-lg">
              <Label htmlFor="rca-resource-selector">
                Target Resource to Investigate
              </Label>
              <div className="mt-1.5">
                <ResourceSelector
                  id="rca-resource-selector"
                  value={resourceId}
                  onChange={(nextId) =>
                    updateParams({ mode: "resource", resourceId: nextId })
                  }
                  placeholder="Select an infrastructure resource..."
                />
              </div>
            </div>
          ) : null}

          {mode === "incident" ? (
            <div className="max-w-lg">
              <Label htmlFor="rca-incident-selector">Incident Context</Label>
              <div className="mt-1.5">
                <IncidentSelector
                  id="rca-incident-selector"
                  value={incidentId}
                  onChange={(nextId) =>
                    updateParams({ mode: "incident", incidentId: nextId })
                  }
                  placeholder="Select an incident to investigate..."
                />
              </div>
            </div>
          ) : null}

          {mode === "simulation" ? (
            <div className="space-y-3">
              {!effectiveSimulationId ? (
                <div className="rounded-lg border border-border-subtle bg-elevated/45 p-3.5 text-[13px]">
                  <p className="font-medium text-foreground">
                    No active failure simulation running
                  </p>
                  <p className="mt-1 text-foreground-secondary">
                    Simulated RootLens evaluates the active simulation overlay without
                    modifying recorded resource health. Start a simulation first.
                  </p>
                  <Button asChild size="sm" variant="outline" className="mt-3">
                    <Link to="/simulations">Open Simulations</Link>
                  </Button>
                </div>
              ) : (
                <div className="max-w-lg">
                  <Label htmlFor="rca-sim-resource-selector">
                    Investigate Resource Under Active Simulation
                  </Label>
                  <div className="mt-1.5">
                    <ResourceSelector
                      id="rca-sim-resource-selector"
                      value={effectiveSimResourceId}
                      selectedLabelFallback={
                        impactedOverlayResources.find(
                          (item) => item.resourceId === effectiveSimResourceId,
                        )?.name ?? activeSimulation?.targetResourceSnapshot.name
                      }
                      onChange={(nextId) =>
                        updateParams({
                          mode: "simulation",
                          simulationId: effectiveSimulationId,
                          resourceId: nextId,
                        })
                      }
                      placeholder="Select affected or upstream resource..."
                    />
                  </div>
                  {impactedOverlayResources.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-foreground-secondary">
                        Impacted services:
                      </span>
                      {impactedOverlayResources.map((item) => (
                        <button
                          key={item.resourceId}
                          type="button"
                          onClick={() =>
                            updateParams({
                              mode: "simulation",
                              simulationId: effectiveSimulationId,
                              resourceId: item.resourceId,
                            })
                          }
                          className={`cursor-pointer rounded-md border px-2 py-0.5 font-medium transition-colors ${
                            effectiveSimResourceId === item.resourceId
                              ? "border-primary bg-primary-soft text-primary"
                              : "border-border-subtle bg-elevated text-foreground-secondary hover:text-foreground"
                          }`}
                        >
                          {item.name}
                          {item.dependencyDistance !== null
                            ? ` (${item.dependencyDistance} hop${item.dependencyDistance === 1 ? "" : "s"})`
                            : ""}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {!canRunRefresh ? (
        <EmptyState
          icon={Radar}
          title="Select an analysis target"
          description="Choose a resource, incident, or active simulation above to evaluate upstream dependencies with RootLens."
        />
      ) : activeQuery.isLoading ? (
        <LoadingState label="Running deterministic forward-BFS traversal..." rows={4} />
      ) : activeQuery.isError ? (
        <ErrorState
          description={getFriendlyErrorMessage(activeQuery.error)}
          onRetry={() => void activeQuery.refetch()}
        />
      ) : mode === "resource" && resourceRcaQuery.data ? (
        <RootCauseAnalysisPanel analysis={resourceRcaQuery.data} />
      ) : mode === "incident" && incidentRcaQuery.data ? (
        <RootCauseAnalysisPanel
          analysis={incidentRcaQuery.data.analysis}
          incidentContext={incidentRcaQuery.data.incident}
          analysisStatusOverride={incidentRcaQuery.data.analysisStatus}
          extraLimitations={incidentRcaQuery.data.evidenceLimitations}
        />
      ) : mode === "simulation" && simulationRcaQuery.data ? (
        <RootCauseAnalysisPanel
          analysis={simulationRcaQuery.data.analysis}
          extraLimitations={simulationRcaQuery.data.evidenceLimitations}
          simulationId={simulationRcaQuery.data.simulation.id}
          impactedOverlayResources={impactedOverlayResources}
        />
      ) : null}
    </div>
  );
}
