import { ArrowLeft, Flame, Radar, RotateCcw, Zap } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { DetailPanel } from "@/components/common/DetailPanel.tsx";
import { MetricCard } from "@/components/common/MetricCard.tsx";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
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
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { formatDurationMs } from "@/lib/utils/formatters.ts";
import { RecoverSimulationDialog } from "./components/RecoverSimulationDialog.tsx";
import { SimulationOverlayTable } from "./components/SimulationOverlayTable.tsx";
import { useSimulationDetailQuery } from "./hooks/useSimulations.ts";

export function SimulationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const detailQuery = useSimulationDetailQuery(id);
  const [recoverOpen, setRecoverOpen] = useState(false);

  const data = detailQuery.data;
  useDocumentTitle(
    data ? `Simulation ${data.simulation.incidentNumber}` : "Simulation Detail",
  );

  if (detailQuery.isLoading) {
    return <LoadingState label="Loading simulation details..." rows={4} />;
  }

  if (detailQuery.isError || !data) {
    return (
      <div className="space-y-4">
        <Button asChild variant="outline" size="sm">
          <Link to="/simulations">
            <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
            Back to Simulations
          </Link>
        </Button>
        <ErrorState
          title="Simulation unavailable"
          description={getFriendlyErrorMessage(
            detailQuery.error,
            "The requested simulation could not be loaded.",
          )}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    );
  }

  const { simulation, overlay, impactSnapshot } = data;
  const isActive = simulation.status === "ACTIVE";

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm">
        <Link to="/simulations">
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
          Back to Simulations
        </Link>
      </Button>

      <PageHeader
        title={`Simulation: ${simulation.targetResourceSnapshot.name}`}
        description={`Linked simulation incident ${simulation.incidentNumber}. Simulated overlays never overwrite recorded resource health.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to={`/incidents/${simulation.incidentId}`}>
                <Flame aria-hidden="true" className="h-3.5 w-3.5" />
                Open Incident ({simulation.incidentNumber})
              </Link>
            </Button>
            {isActive ? (
              <>
                <Button asChild variant="outline" size="sm">
                  <Link
                    to={`/root-cause?mode=simulation&simulationId=${simulation.id}&resourceId=${simulation.targetResourceId}`}
                  >
                    <Radar aria-hidden="true" className="h-3.5 w-3.5" />
                    Simulated RootLens
                  </Link>
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => setRecoverOpen(true)}
                >
                  <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                  Recover Simulation
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={simulation.status} />
        <StatusBadge status={simulation.incidentSeverity} />
        <Badge variant="neutral">
          <Zap aria-hidden="true" className="h-3 w-3" />
          {simulation.type}
        </Badge>
      </div>

      <DetailPanel
        columns={3}
        items={[
          {
            label: "Target Resource",
            value: (
              <Link
                to={`/resources/${simulation.targetResourceId}`}
                className="font-medium text-primary underline underline-offset-2"
              >
                {simulation.targetResourceSnapshot.name}
              </Link>
            ),
          },
          {
            label: "Started At",
            value: <RelativeTime value={simulation.startedAt} mode="datetime" />,
          },
          {
            label: "Recovered At",
            value: simulation.recoveredAt ? (
              <RelativeTime value={simulation.recoveredAt} mode="datetime" />
            ) : (
              "Active (Not yet recovered)"
            ),
          },
          {
            label: "Duration",
            value:
              simulation.durationMs !== undefined
                ? formatDurationMs(simulation.durationMs)
                : "Running",
            mono: true,
          },
          {
            label: "Incident Status",
            value: simulation.incidentStatus,
          },
          {
            label: "Recovery Note",
            value: simulation.recoveryNote ?? "Pending recovery",
          },
        ]}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MetricCard
          label="Total Impacted"
          value={impactSnapshot.totalAffected}
          tone="warning"
        />
        <MetricCard label="Direct Impact" value={impactSnapshot.directlyAffected} />
        <MetricCard label="Indirect Impact" value={impactSnapshot.indirectlyAffected} />
        <MetricCard
          label="Max Depth"
          value={`${impactSnapshot.maximumDepth} hop${impactSnapshot.maximumDepth === 1 ? "" : "s"}`}
        />
      </div>

      {overlay ? (
        <SimulationOverlayTable simulationId={simulation.id} overlay={overlay} />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Captured Blast Radius Snapshot</CardTitle>
          <CardDescription>
            Affected dependent resources captured when the simulation started.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {impactSnapshot.affectedResources.length === 0 ? (
            <p className="text-[13px] text-foreground-secondary">
              Zero upstream dependents were impacted at simulation start.
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {impactSnapshot.affectedResources.map((item) => (
                <li
                  key={item.resourceId}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated/40 px-3 py-2 text-[12px]"
                >
                  <Link
                    to={`/resources/${item.resourceId}`}
                    className="min-w-0 truncate font-medium text-foreground hover:text-primary"
                  >
                    {item.name}
                  </Link>
                  <Badge variant="warning">
                    {item.impactType === "DIRECT" ? "Direct (1)" : `Hop ${item.distance}`}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <RecoverSimulationDialog
        simulation={simulation}
        open={recoverOpen}
        onOpenChange={setRecoverOpen}
      />
    </div>
  );
}
