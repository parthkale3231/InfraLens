import { AlertTriangle, ArrowLeft, Camera, Network, Radar, Zap } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { CopyButton } from "@/components/common/CopyButton.tsx";
import { DetailPanel } from "@/components/common/DetailPanel.tsx";
import { EnvironmentBadge } from "@/components/common/EnvironmentBadge.tsx";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { ProviderBadge } from "@/components/common/ProviderBadge.tsx";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { ResourceTypeIcon } from "@/components/common/ResourceTypeIcon.tsx";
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
import { useResourceDetailQuery } from "@/features/resources/hooks/useResources.ts";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { getErrorCode, getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { formatDurationMs, formatIncidentSourceLabel } from "@/lib/utils/formatters.ts";
import { IncidentLifecycleBar } from "./components/IncidentLifecycleBar.tsx";
import { IncidentTimelinePanel } from "./components/IncidentTimelinePanel.tsx";
import { useIncidentDetailQuery } from "./hooks/useIncidents.ts";

export function IncidentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const incidentQuery = useIncidentDetailQuery(id);
  const incident = incidentQuery.data;

  // Check whether the origin resource still exists in live inventory without blocking snapshot rendering.
  const liveOriginQuery = useResourceDetailQuery(
    incident?.originResourceId,
    Boolean(incident?.originResourceId),
  );

  useDocumentTitle(
    incident ? `${incident.incidentNumber} — ${incident.title}` : "Incident Detail",
  );

  if (incidentQuery.isLoading) {
    return <LoadingState label="Loading incident investigation..." rows={5} />;
  }

  if (incidentQuery.isError || !incident) {
    return (
      <div className="space-y-4">
        <Button asChild variant="outline" size="sm">
          <Link to="/incidents">
            <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
            Back to Incidents
          </Link>
        </Button>
        <ErrorState
          title="Incident unavailable"
          description={getFriendlyErrorMessage(
            incidentQuery.error,
            "The requested incident could not be loaded.",
          )}
          onRetry={() => void incidentQuery.refetch()}
        />
      </div>
    );
  }

  const originDeleted =
    liveOriginQuery.isError &&
    getErrorCode(liveOriginQuery.error) === "RESOURCE_NOT_FOUND";

  const resolutionDurationMs =
    incident.resolvedAt !== undefined
      ? new Date(incident.resolvedAt).getTime() - new Date(incident.openedAt).getTime()
      : null;

  const isActiveSimulation =
    incident.source === "SIMULATION" && incident.simulation?.status === "ACTIVE";

  const rootCauseLink = isActiveSimulation
    ? `/root-cause?mode=simulation&simulationId=${incident.id}&resourceId=${incident.originResourceId}`
    : `/root-cause?mode=incident&incidentId=${incident.id}`;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link to="/incidents">
            <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
            Back to Incidents
          </Link>
        </Button>
      </div>

      <PageHeader
        title={`${incident.incidentNumber}: ${incident.title}`}
        description={incident.description}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to={rootCauseLink}>
                <Radar aria-hidden="true" className="h-3.5 w-3.5" />
                {isActiveSimulation ? "Simulated RootLens" : "Run RootLens"}
              </Link>
            </Button>
            {!originDeleted ? (
              <Button asChild variant="outline" size="sm">
                <Link to={`/topology?resourceId=${incident.originResourceId}`}>
                  <Network aria-hidden="true" className="h-3.5 w-3.5" />
                  Origin Topology
                </Link>
              </Button>
            ) : null}
            {incident.source === "SIMULATION" ? (
              <Button asChild variant="outline" size="sm">
                <Link to={`/simulations/${incident.id}`}>
                  <Zap aria-hidden="true" className="h-3.5 w-3.5" />
                  Inspect Simulation
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={incident.severity} />
        <StatusBadge status={incident.status} />
        <Badge variant={incident.source === "SIMULATION" ? "warning" : "primary"}>
          Source: {formatIncidentSourceLabel(incident.source)}
        </Badge>
        {incident.reopenedCount > 0 ? (
          <Badge variant="neutral">Reopened {incident.reopenedCount}x</Badge>
        ) : null}
        <CopyButton
          value={incident.incidentNumber}
          displayText={incident.incidentNumber}
        />
      </div>

      {originDeleted ? (
        <Card className="border-warning-border bg-warning-soft/35">
          <CardContent className="flex items-start gap-3 p-4 text-[13px]">
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 h-5 w-5 shrink-0 text-warning"
            />
            <div>
              <p className="font-semibold text-foreground">
                Origin resource deleted from live inventory
              </p>
              <p className="mt-0.5 text-foreground-secondary">
                <strong>{incident.originResourceSnapshot.name}</strong> has been removed
                from live inventory. The immutable origin and blast-radius snapshots
                captured at incident creation remain intact below.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <IncidentLifecycleBar incident={incident} />

      <DetailPanel
        columns={3}
        items={[
          {
            label: "Opened At",
            value: <RelativeTime value={incident.openedAt} mode="datetime" />,
          },
          {
            label: "Investigation Started",
            value: incident.investigationStartedAt ? (
              <RelativeTime value={incident.investigationStartedAt} mode="datetime" />
            ) : (
              "Not started"
            ),
          },
          {
            label: "Mitigated At",
            value: incident.mitigatedAt ? (
              <RelativeTime value={incident.mitigatedAt} mode="datetime" />
            ) : (
              "Not mitigated"
            ),
          },
          {
            label: "Resolved At",
            value: incident.resolvedAt ? (
              <RelativeTime value={incident.resolvedAt} mode="datetime" />
            ) : (
              "Unresolved"
            ),
          },
          {
            label: "Time to Resolution",
            value:
              resolutionDurationMs !== null
                ? formatDurationMs(resolutionDurationMs)
                : "Pending resolution",
            mono: true,
          },
          {
            label: "Current Origin Resource",
            value: originDeleted ? (
              <span className="text-foreground-secondary">
                {incident.originResourceSnapshot.name} (Deleted from inventory)
              </span>
            ) : (
              <Link
                to={`/resources/${incident.originResourceId}`}
                className="font-medium text-primary underline underline-offset-2"
              >
                {incident.originResourceSnapshot.name}
              </Link>
            ),
          },
        ]}
      />

      {incident.resolutionSummary ? (
        <Card className="border-success-border bg-success-soft/20">
          <CardHeader>
            <CardTitle>Resolution Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground">
              {incident.resolutionSummary}
            </p>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Camera aria-hidden="true" className="h-4 w-4 text-primary" />
                Impact at Incident Creation
              </CardTitle>
              <CardDescription className="mt-1">
                Historical impact snapshot captured when opened (
                <RelativeTime
                  value={incident.impactSnapshot.capturedAt}
                  mode="datetime"
                />
                ). Topology changes made afterward do not alter this record.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <ProviderBadge provider={incident.originResourceSnapshot.provider} />
              <EnvironmentBadge
                environment={incident.originResourceSnapshot.environment}
              />
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3 rounded-lg border border-border-subtle bg-elevated/40 p-3 text-center sm:grid-cols-4 tabular-nums">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-muted">
                Total Affected
              </p>
              <p className="text-lg font-semibold text-foreground">
                {incident.impactSnapshot.totalAffected}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-muted">
                Direct Impact
              </p>
              <p className="text-lg font-semibold text-foreground">
                {incident.impactSnapshot.directlyAffected}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-muted">
                Indirect Impact
              </p>
              <p className="text-lg font-semibold text-foreground">
                {incident.impactSnapshot.indirectlyAffected}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-muted">Max Depth</p>
              <p className="text-lg font-semibold text-foreground">
                {incident.impactSnapshot.maximumDepth} hop
                {incident.impactSnapshot.maximumDepth === 1 ? "" : "s"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-elevated/35 px-3 py-2 text-[12px]">
            <span className="font-semibold text-muted">Origin Snapshot:</span>
            <ResourceTypeIcon type={incident.originResourceSnapshot.type} showLabel />
            <span className="font-medium text-foreground">
              {incident.originResourceSnapshot.name}
            </span>
          </div>

          {incident.impactSnapshot.affectedResources.length === 0 ? (
            <p className="text-[13px] text-foreground-secondary">
              Zero downstream-dependent resources were impacted at creation time.
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {incident.impactSnapshot.affectedResources.map((item) => (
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

      <IncidentTimelinePanel
        incidentId={incident.id}
        incidentStatus={incident.status}
        timeline={incident.timeline}
      />
    </div>
  );
}
