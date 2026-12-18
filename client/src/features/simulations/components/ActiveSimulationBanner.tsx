import { Activity, ExternalLink, Radar, RotateCcw, Zap } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import { useActiveSimulationQuery } from "../hooks/useSimulations.ts";
import type { SimulationDto } from "../types/simulation.ts";
import { RecoverSimulationDialog } from "./RecoverSimulationDialog.tsx";

export function ActiveSimulationBanner() {
  const { data } = useActiveSimulationQuery();
  const [recoverTarget, setRecoverTarget] = useState<SimulationDto | null>(null);

  const simulation = data?.simulation;
  const isBannerVisible = Boolean(simulation && simulation.status === "ACTIVE");
  const preferredRcaResourceId =
    data?.overlay?.resources
      .filter((item) => item.simulationState === "IMPACTED")
      .sort(
        (a, b) =>
          (a.dependencyDistance ?? 999) - (b.dependencyDistance ?? 999) ||
          a.name.localeCompare(b.name),
      )[0]?.resourceId ??
    simulation?.targetResourceId ??
    "";

  if (!isBannerVisible && !recoverTarget) {
    return null;
  }

  return (
    <>
      {isBannerVisible && simulation ? (
        <div
          role="region"
          aria-label="Active failure simulation"
          className="border-b border-warning-border bg-warning-soft/75 px-4 py-2.5 text-foreground sm:px-6 lg:px-8"
        >
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-warning">
                <Zap aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                Simulation Overlay Active
              </span>
              <span className="text-foreground-secondary">·</span>
              <span className="font-medium text-foreground">
                Target:{" "}
                <Link
                  to={`/resources/${simulation.targetResourceId}`}
                  className="underline decoration-border-strong underline-offset-2 hover:text-primary"
                >
                  {simulation.targetResourceSnapshot.name}
                </Link>
              </span>
              <StatusBadge status={simulation.incidentSeverity} />
              <span className="text-foreground-secondary">
                Blast radius:{" "}
                <strong className="font-semibold text-foreground tabular-nums">
                  {simulation.impactSummary.totalAffected}
                </strong>{" "}
                impacted
              </span>
              <span className="text-foreground-secondary">
                Incident:{" "}
                <Link
                  to={`/incidents/${simulation.incidentId}`}
                  className="font-mono font-medium text-foreground underline decoration-border-strong underline-offset-2 hover:text-primary"
                >
                  {simulation.incidentNumber}
                </Link>
              </span>
              <span className="text-foreground-secondary">
                Started <RelativeTime value={simulation.startedAt} />
              </span>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-7 bg-surface/90 text-xs"
              >
                <Link to={`/simulations/${simulation.id}`}>
                  <Activity aria-hidden="true" className="h-3 w-3" />
                  Inspect
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-7 bg-surface/90 text-xs"
              >
                <Link
                  to={`/root-cause?mode=simulation&simulationId=${simulation.id}&resourceId=${preferredRcaResourceId}`}
                >
                  <Radar aria-hidden="true" className="h-3 w-3" />
                  Simulated RootLens
                  <ExternalLink aria-hidden="true" className="h-2.5 w-2.5" />
                </Link>
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setRecoverTarget(simulation)}
              >
                <RotateCcw aria-hidden="true" className="h-3 w-3" />
                Recover
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <RecoverSimulationDialog
        simulation={recoverTarget}
        open={Boolean(recoverTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setRecoverTarget(null);
          }
        }}
      />
    </>
  );
}
