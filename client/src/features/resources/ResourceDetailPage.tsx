import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Edit3,
  Flame,
  Info,
  Network,
  Radar,
  RefreshCw,
  Server,
  Trash2,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { CopyButton } from "@/components/common/CopyButton.tsx";
import { CurrencyDisplay } from "@/components/common/CurrencyDisplay.tsx";
import { DetailPanel } from "@/components/common/DetailPanel.tsx";
import { EnvironmentBadge } from "@/components/common/EnvironmentBadge.tsx";
import { MetricCard } from "@/components/common/MetricCard.tsx";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { ProviderBadge } from "@/components/common/ProviderBadge.tsx";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { ResourceTypeIcon } from "@/components/common/ResourceTypeIcon.tsx";
import { SectionHeader } from "@/components/common/SectionHeader.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import { BillableRefreshConfirmDialog } from "@/features/integrations/components/BillableRefreshConfirmDialog.tsx";
import {
  useRefreshResourceMetricsMutation,
  useResourceMetricsQuery,
} from "@/features/integrations/hooks/useCloudIntegrations.ts";
import { StartSimulationDialog } from "@/features/simulations/components/StartSimulationDialog.tsx";
import { useSimulationOverlayMap } from "@/features/simulations/hooks/useSimulations.ts";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { formatDateTime } from "@/lib/utils/dateTime.ts";
import {
  formatMetricValue,
  formatResourceSourceLabel,
  formatResourceTypeLabel,
} from "@/lib/utils/formatters.ts";
import { DeleteResourceDialog } from "./components/DeleteResourceDialog.tsx";
import { ResourceFormDrawer } from "./components/ResourceFormDrawer.tsx";
import { S3_UNVERIFIED_TOOLTIP } from "./components/resourceHealthHelpers.ts";
import {
  MonitoringCoverageBadge,
  ObservedHealthBadge,
  ProviderStateBadge,
} from "./components/ResourceHealthIndicators.tsx";
import {
  useFailureImpactQuery,
  useResourceDependenciesQuery,
  useResourceDetailQuery,
} from "./hooks/useResources.ts";

export function ResourceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const detailQuery = useResourceDetailQuery(id);
  const depsQuery = useResourceDependenciesQuery(id);
  const impactQuery = useFailureImpactQuery(id);
  const { overlayByResourceId } = useSimulationOverlayMap();

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [simOpen, setSimOpen] = useState(false);
  const [metricsConfirmOpen, setMetricsConfirmOpen] = useState(false);
  const [metricsRefreshError, setMetricsRefreshError] = useState<string | null>(null);

  const resource = detailQuery.data;
  const isCloudMetricsCandidate = Boolean(
    resource &&
    resource.source === "CLOUD_IMPORT" &&
    resource.provider === "AWS" &&
    (resource.type === "EC2" || resource.type === "RDS" || resource.type === "S3"),
  );
  const metricsQuery = useResourceMetricsQuery(resource?.id, isCloudMetricsCandidate);
  const refreshMetricsMutation = useRefreshResourceMetricsMutation();
  useDocumentTitle(resource ? resource.name : "Resource Detail");

  if (detailQuery.isLoading) {
    return <LoadingState label="Loading resource details..." rows={4} />;
  }

  if (detailQuery.isError || !resource) {
    return (
      <div className="space-y-4">
        <Button asChild variant="outline" size="sm">
          <Link to="/resources">
            <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
            Back to Resources
          </Link>
        </Button>
        <ErrorState
          title="Resource unavailable"
          description={getFriendlyErrorMessage(
            detailQuery.error,
            "This resource does not exist or could not be loaded.",
          )}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    );
  }

  const simOverlay = overlayByResourceId.get(resource.id);
  const metadataEntries = Object.entries(resource.metadata);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link to="/resources">
            <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
            Back to Resources
          </Link>
        </Button>
      </div>

      <PageHeader
        title={resource.name}
        description={`${formatResourceTypeLabel(resource.type)} in ${resource.region}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to={`/topology?resourceId=${resource.id}`}>
                <Network aria-hidden="true" className="h-3.5 w-3.5" />
                Topology
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to={`/root-cause?resourceId=${resource.id}`}>
                <Radar aria-hidden="true" className="h-3.5 w-3.5" />
                RootLens
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to={`/incidents?createOriginId=${resource.id}`}>
                <Flame aria-hidden="true" className="h-3.5 w-3.5" />
                Report Incident
              </Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSimOpen(true)}
            >
              <Zap aria-hidden="true" className="h-3.5 w-3.5" />
              Simulate Failure
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEditOpen(true)}
            >
              <Edit3 aria-hidden="true" className="h-3.5 w-3.5" />
              Edit
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
              Delete
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={resource.status} />
        <ProviderBadge provider={resource.provider} />
        {resource.providerState ? (
          <ProviderStateBadge
            providerState={resource.providerState}
            resourceType={resource.type}
          />
        ) : null}
        <EnvironmentBadge environment={resource.environment} />
        <Badge variant="neutral">
          <ResourceTypeIcon type={resource.type} showLabel />
        </Badge>
        <Badge variant={resource.source === "CLOUD_IMPORT" ? "primary" : "neutral"}>
          {formatResourceSourceLabel(resource.source ?? "MANUAL")}
        </Badge>
        {isCloudMetricsCandidate ? (
          <>
            <ObservedHealthBadge
              resourceType={resource.type}
              monitoring={
                metricsQuery.data?.snapshot
                  ? {
                      hasSnapshot: true,
                      observedStatus: metricsQuery.data.snapshot.observedStatus,
                      coverageStatus: metricsQuery.data.snapshot.coverageStatus,
                      stale: metricsQuery.data.snapshot.stale,
                      partialData: metricsQuery.data.snapshot.partialData,
                      evaluations: metricsQuery.data.snapshot.evaluations,
                      metricsSummary: [],
                    }
                  : resource.monitoring
              }
            />
            <MonitoringCoverageBadge
              resourceType={resource.type}
              monitoring={
                metricsQuery.data?.snapshot
                  ? {
                      hasSnapshot: true,
                      observedStatus: metricsQuery.data.snapshot.observedStatus,
                      coverageStatus: metricsQuery.data.snapshot.coverageStatus,
                      stale: metricsQuery.data.snapshot.stale,
                      partialData: metricsQuery.data.snapshot.partialData,
                      evaluations: metricsQuery.data.snapshot.evaluations,
                      metricsSummary: [],
                    }
                  : resource.monitoring
              }
            />
          </>
        ) : null}
        {resource.syncStatus ? <StatusBadge status={resource.syncStatus} /> : null}
        {simOverlay && simOverlay.simulationState !== "UNAFFECTED" ? (
          <Badge variant={simOverlay.simulationState === "FAILED" ? "danger" : "warning"}>
            Simulation Overlay: {simOverlay.simulationState}
          </Badge>
        ) : null}
      </div>

      {resource.syncStatus === "STALE" ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-warning-border bg-warning-soft/45 p-3 text-[12px]"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 h-4 w-4 shrink-0 text-warning"
          />
          <div>
            <p className="font-semibold text-foreground">
              Stale Cloud Sync Warning — Resource Missing in Latest Complete AWS Discovery
            </p>
            <p className="mt-0.5 text-foreground-secondary">
              This imported resource was not returned during the most recent complete
              discovery of its AWS account, service, and region (it may have been deleted
              or terminated in AWS). InfraLens preserved your recorded health status,
              manual cost estimate, dependencies, incidents, and simulation history.
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Monthly Cost"
          value={
            resource.costEstimateSet === false ? (
              "Unset estimate"
            ) : (
              <CurrencyDisplay amountUsd={resource.monthlyCostUsd} />
            )
          }
          sublabel={
            resource.source === "CLOUD_IMPORT" ? (
              <span>
                {resource.costEstimateSet === false
                  ? "Manual estimate unset (not AWS billing)"
                  : "Manual estimate (independent from AWS Cost Explorer)"}
              </span>
            ) : (
              <span>
                Annualized{" "}
                <CurrencyDisplay amountUsd={Number(resource.monthlyCostUsd) * 12} />
              </span>
            )
          }
          tone="primary"
        />
        <MetricCard
          label="Depends On"
          value={depsQuery.data?.dependencyCount ?? "—"}
          sublabel="Direct upstream dependencies"
          icon={Network}
        />
        <MetricCard
          label="Used By"
          value={depsQuery.data?.dependentCount ?? "—"}
          sublabel="Direct downstream dependents"
          icon={Server}
        />
        <MetricCard
          label="Potential Blast Radius"
          value={impactQuery.data?.summary.totalAffected ?? "—"}
          sublabel={
            impactQuery.data
              ? `${impactQuery.data.summary.directlyAffected} direct · ${impactQuery.data.summary.indirectlyAffected} indirect`
              : "Calculating impact..."
          }
          tone={
            (impactQuery.data?.summary.totalAffected ?? 0) > 0 ? "warning" : "default"
          }
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Resource Attributes</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <DetailPanel
            columns={3}
            items={[
              {
                label: "Resource ID",
                value: <CopyButton value={resource.id} displayText={resource.id} />,
              },
              { label: "Region", value: resource.region, mono: true },
              {
                label: "Recorded Health (Manual)",
                value: <StatusBadge status={resource.status} />,
              },
              {
                label: "Created",
                value: <RelativeTime value={resource.createdAt} mode="datetime" />,
              },
              {
                label: "Last Updated",
                value: <RelativeTime value={resource.updatedAt} mode="datetime" />,
              },
              ...(resource.source === "CLOUD_IMPORT"
                ? [
                    {
                      label: "AWS Resource ID",
                      value: resource.externalResourceId ? (
                        <CopyButton
                          value={resource.externalResourceId}
                          displayText={resource.externalResourceId}
                        />
                      ) : (
                        "—"
                      ),
                    },
                    {
                      label: "AWS Provider State",
                      value: (
                        <ProviderStateBadge
                          providerState={resource.providerState}
                          resourceType={resource.type}
                        />
                      ),
                    },
                    {
                      label: "CloudWatch Observed Health",
                      value: (
                        <ObservedHealthBadge
                          resourceType={resource.type}
                          monitoring={resource.monitoring}
                        />
                      ),
                    },
                    {
                      label: "Monitoring Coverage",
                      value: (
                        <MonitoringCoverageBadge
                          resourceType={resource.type}
                          monitoring={resource.monitoring}
                        />
                      ),
                    },
                    {
                      label: "Observation Timestamp",
                      value: resource.monitoring?.observedAt ? (
                        <RelativeTime
                          value={resource.monitoring.observedAt}
                          mode="datetime"
                        />
                      ) : (
                        "No observation yet"
                      ),
                    },
                    {
                      label: "Last Successful Sync",
                      value:
                        resource.syncStatus === "STALE" ? (
                          <span className="text-warning">
                            Missing on latest sync{" "}
                            {resource.lastSyncedAt ? (
                              <RelativeTime
                                value={resource.lastSyncedAt}
                                mode="datetime"
                              />
                            ) : null}
                          </span>
                        ) : resource.lastSyncedAt ? (
                          <RelativeTime value={resource.lastSyncedAt} mode="datetime" />
                        ) : (
                          "Never"
                        ),
                    },
                  ]
                : []),
              {
                label: "Tags",
                value:
                  resource.tags.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {resource.tags.map((tag) => (
                        <Badge key={tag} variant="neutral" className="font-mono">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  ) : (
                    "None"
                  ),
              },
            ]}
          />

          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Operational Metadata
            </p>
            {metadataEntries.length === 0 ? (
              <p className="mt-1 text-[13px] text-foreground-secondary">
                No custom metadata attributes recorded.
              </p>
            ) : (
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {metadataEntries.map(([key, value]) => (
                  <div
                    key={key}
                    className="rounded-lg border border-border-subtle bg-elevated/40 px-3 py-2 text-[12px]"
                  >
                    <span className="font-mono text-muted">{key}: </span>
                    <span className="font-medium text-foreground">{String(value)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <SectionHeader
              title="Depends On (Upstream)"
              description="Target resources that this component directly requires."
              action={
                <Button asChild variant="ghost" size="sm">
                  <Link to={`/topology?resourceId=${resource.id}`}>Manage edges</Link>
                </Button>
              }
            />
          </CardHeader>
          <CardContent>
            {depsQuery.isLoading ? (
              <LoadingState label="Loading upstream dependencies..." rows={2} />
            ) : depsQuery.data && depsQuery.data.dependencies.length > 0 ? (
              <ul className="space-y-2">
                {depsQuery.data.dependencies.map((dep) => (
                  <li key={dep.id}>
                    <Link
                      to={`/resources/${dep.id}`}
                      className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-elevated/40 px-3 py-2 transition-colors hover:border-border-strong"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium text-foreground">
                          <ResourceTypeIcon type={dep.type} />
                          <span className="truncate">{dep.name}</span>
                        </div>
                        <p className="text-[11px] text-foreground-secondary">
                          {resource.name} <ArrowRight className="inline h-3 w-3" />{" "}
                          {dep.name}
                        </p>
                      </div>
                      <StatusBadge status={dep.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-foreground-secondary">
                No outgoing dependencies recorded.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <SectionHeader
              title="Used By (Downstream Dependents)"
              description="Components directly relying on this resource."
            />
          </CardHeader>
          <CardContent>
            {depsQuery.isLoading ? (
              <LoadingState label="Loading downstream dependents..." rows={2} />
            ) : depsQuery.data && depsQuery.data.dependents.length > 0 ? (
              <ul className="space-y-2">
                {depsQuery.data.dependents.map((dependent) => (
                  <li key={dependent.id}>
                    <Link
                      to={`/resources/${dependent.id}`}
                      className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-elevated/40 px-3 py-2 transition-colors hover:border-border-strong"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium text-foreground">
                          <ResourceTypeIcon type={dependent.type} />
                          <span className="truncate">{dependent.name}</span>
                        </div>
                        <p className="text-[11px] text-foreground-secondary">
                          {dependent.name} <ArrowRight className="inline h-3 w-3" />{" "}
                          {resource.name}
                        </p>
                      </div>
                      <StatusBadge status={dependent.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-foreground-secondary">
                No downstream dependents rely on this resource.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <SectionHeader
            title="Blast Radius Preview"
            description="Predicted upstream impact via reverse BFS traversal if this resource fails."
            action={
              <Button asChild variant="outline" size="sm">
                <Link to={`/topology?resourceId=${resource.id}`}>
                  Visualize in Topology
                </Link>
              </Button>
            }
          />
        </CardHeader>
        <CardContent>
          {impactQuery.isLoading ? (
            <LoadingState label="Calculating blast radius..." rows={2} />
          ) : impactQuery.isError ? (
            <ErrorState
              description={getFriendlyErrorMessage(impactQuery.error)}
              onRetry={() => void impactQuery.refetch()}
            />
          ) : impactQuery.data && impactQuery.data.affectedResources.length > 0 ? (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {impactQuery.data.affectedResources.map((item) => (
                <li key={item.id}>
                  <Link
                    to={`/resources/${item.id}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated/40 px-3 py-2 text-[12px] transition-colors hover:border-border-strong"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{item.name}</p>
                      <p className="text-[11px] text-foreground-secondary">
                        {item.impactType} · {item.distance} hop
                        {item.distance === 1 ? "" : "s"}
                      </p>
                    </div>
                    <StatusBadge status={item.status} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-foreground-secondary">
              Zero upstream dependents would be impacted by a failure on this resource.
            </p>
          )}
        </CardContent>
      </Card>

      {isCloudMetricsCandidate ? (
        <Card>
          <CardHeader>
            <SectionHeader
              title="AWS CloudWatch Monitoring (Cached)"
              description="Observed AWS CloudWatch telemetry remains independent from manually recorded resource health."
              action={
                <div className="flex items-center gap-2">
                  <Button asChild variant="ghost" size="sm">
                    <Link to="/monitoring">Open Monitoring</Link>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={
                      !metricsQuery.data?.enabled ||
                      (metricsQuery.data?.budget?.requestsRemaining ?? 1) <= 0 ||
                      refreshMetricsMutation.isPending
                    }
                    onClick={() => {
                      setMetricsRefreshError(null);
                      setMetricsConfirmOpen(true);
                    }}
                  >
                    <RefreshCw
                      aria-hidden="true"
                      className={`h-3.5 w-3.5 ${refreshMetricsMutation.isPending ? "animate-spin" : ""}`}
                    />
                    Refresh Metrics
                  </Button>
                </div>
              }
            />
          </CardHeader>
          <CardContent className="space-y-3">
            {metricsQuery.isLoading ? (
              <LoadingState label="Loading cached CloudWatch snapshot..." rows={2} />
            ) : metricsQuery.isError ? (
              <ErrorState
                description={getFriendlyErrorMessage(metricsQuery.error)}
                onRetry={() => void metricsQuery.refetch()}
              />
            ) : metricsQuery.data?.snapshot ? (
              <>
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    <Activity aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
                    Observed CloudWatch Health:
                  </span>
                  <ObservedHealthBadge
                    resourceType={resource.type}
                    monitoring={{
                      hasSnapshot: true,
                      observedStatus: metricsQuery.data.snapshot.observedStatus,
                      coverageStatus: metricsQuery.data.snapshot.coverageStatus,
                      stale: metricsQuery.data.snapshot.stale,
                      partialData: metricsQuery.data.snapshot.partialData,
                      evaluations: metricsQuery.data.snapshot.evaluations,
                      metricsSummary: [],
                    }}
                  />
                  <MonitoringCoverageBadge
                    resourceType={resource.type}
                    monitoring={{
                      hasSnapshot: true,
                      observedStatus: metricsQuery.data.snapshot.observedStatus,
                      coverageStatus: metricsQuery.data.snapshot.coverageStatus,
                      stale: metricsQuery.data.snapshot.stale,
                      partialData: metricsQuery.data.snapshot.partialData,
                      evaluations: metricsQuery.data.snapshot.evaluations,
                      metricsSummary: [],
                    }}
                  />
                  {metricsQuery.data.snapshot.observedAt ? (
                    <span className="text-foreground-secondary">
                      Observed{" "}
                      <RelativeTime value={metricsQuery.data.snapshot.observedAt} />
                    </span>
                  ) : null}
                  <span className="text-foreground-secondary">
                    · Fetched{" "}
                    <RelativeTime value={metricsQuery.data.snapshot.fetchedAt} />
                  </span>
                </div>

                {metricsQuery.data.snapshot.s3StorageClassCoverageNote ? (
                  <div className="flex items-start gap-2 rounded-lg border border-border-subtle bg-elevated/45 px-3 py-2 text-[11px] text-foreground-secondary">
                    <Info
                      aria-hidden="true"
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
                    />
                    <span>{metricsQuery.data.snapshot.s3StorageClassCoverageNote}</span>
                  </div>
                ) : null}

                {metricsQuery.data.snapshot.evaluations.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      CloudWatch Threshold Evaluations
                    </p>
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                      {metricsQuery.data.snapshot.evaluations.map((ev) => (
                        <div
                          key={`${resource.id}-${ev.metric}`}
                          className="rounded-lg border border-border-subtle bg-surface px-3 py-2 text-[12px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground">
                              {ev.metric}
                            </span>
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
                          <p className="mt-0.5 text-[10px] text-muted">
                            Threshold {ev.thresholdOperator} {ev.threshold}
                            {ev.unit === "%" ? "%" : ` ${ev.unit}`} ·{" "}
                            {ev.windowDescription}
                            {ev.observedAt
                              ? ` · Observed ${formatDateTime(ev.observedAt)}`
                              : ""}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {metricsQuery.data.snapshot.metrics.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-lg border border-border-subtle bg-elevated/40 px-3 py-2 text-[12px]"
                    >
                      <p className="font-medium text-foreground">{m.label}</p>
                      <p className="mt-0.5 font-mono text-[14px] font-semibold text-foreground">
                        {m.hasData
                          ? formatMetricValue(m.latestValue, m.unit)
                          : "No data reported"}
                      </p>
                      <p className="text-[10px] text-muted">
                        {m.stat} · {m.namespace}
                      </p>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="space-y-2">
                {resource.type === "S3" ? (
                  <p className="text-[12px] text-foreground-secondary">
                    {S3_UNVERIFIED_TOOLTIP}
                  </p>
                ) : null}
                <p className="text-[13px] text-foreground-secondary">
                  No cached CloudWatch snapshot yet.
                  {metricsQuery.data?.enabled
                    ? " Click Refresh Metrics to fetch metrics manually from AWS."
                    : " CloudWatch monitoring is currently disabled by server configuration."}
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      <ResourceFormDrawer
        open={editOpen}
        onOpenChange={setEditOpen}
        resource={resource}
      />

      <DeleteResourceDialog
        resource={resource}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={() => navigate("/resources", { replace: true })}
      />

      <StartSimulationDialog
        open={simOpen}
        onOpenChange={setSimOpen}
        defaultResourceId={resource.id}
        defaultResourceName={resource.name}
      />

      {isCloudMetricsCandidate ? (
        <BillableRefreshConfirmDialog
          open={metricsConfirmOpen}
          onOpenChange={setMetricsConfirmOpen}
          kind="CLOUDWATCH"
          connectionName={resource.name}
          budget={metricsQuery.data?.budget}
          loading={refreshMetricsMutation.isPending}
          errorMessage={metricsRefreshError}
          onConfirm={async () => {
            setMetricsRefreshError(null);
            try {
              await refreshMetricsMutation.mutateAsync(resource.id);
              setMetricsConfirmOpen(false);
              toast.success("CloudWatch metrics refreshed for this resource.", {
                id: "resource-metrics-refreshed",
              });
            } catch (err) {
              const msg = getFriendlyErrorMessage(err);
              setMetricsRefreshError(msg);
              toast.error(msg);
            }
          }}
        />
      ) : null}
    </div>
  );
}
