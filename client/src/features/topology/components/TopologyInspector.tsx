import { ArrowRight, Flame, GitBranch, Radar, Trash2, X, Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { EnvironmentBadge } from "@/components/common/EnvironmentBadge.tsx";
import { ProviderBadge } from "@/components/common/ProviderBadge.tsx";
import { ResourceTypeIcon } from "@/components/common/ResourceTypeIcon.tsx";
import { ResponsiveDrawer } from "@/components/common/ResponsiveDrawer.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { IconButton } from "@/components/ui/IconButton.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import {
  useFailureImpactQuery,
  useResourceDependenciesQuery,
} from "@/features/resources/hooks/useResources.ts";
import type { TopologyNodeDto } from "@/features/resources/types/resource.ts";
import type { SimulationOverlayResourceDto } from "@/features/simulations/types/simulation.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";

export interface TopologyInspectorProps {
  selectedNode: TopologyNodeDto | null;
  blastHighlightActive: boolean;
  onToggleBlastHighlight: (active: boolean) => void;
  onFitImpact?: () => void;
  onSelectNode: (resourceId: string) => void;
  onRequestAddDependency: (sourceNode: TopologyNodeDto) => void;
  onRequestRemoveDependency: (sourceId: string, targetId: string, label: string) => void;
  onRequestSimulateFailure: (node: TopologyNodeDto) => void;
  onClose: () => void;
  simulationOverlay?: SimulationOverlayResourceDto;
  mobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
}

function TopologyInspectorBody({
  selectedNode,
  blastHighlightActive,
  onToggleBlastHighlight,
  onFitImpact,
  onSelectNode,
  onRequestAddDependency,
  onRequestRemoveDependency,
  onRequestSimulateFailure,
  simulationOverlay,
}: Omit<TopologyInspectorProps, "onClose" | "mobileOpen" | "onMobileOpenChange">) {
  const depsQuery = useResourceDependenciesQuery(selectedNode?.id);
  const impactQuery = useFailureImpactQuery(selectedNode?.id);

  if (!selectedNode) {
    return null;
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2 border-b border-border-subtle pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={selectedNode.status} />
          <ProviderBadge provider={selectedNode.provider} />
          <EnvironmentBadge environment={selectedNode.environment} />
          {simulationOverlay && simulationOverlay.simulationState !== "UNAFFECTED" ? (
            <Badge
              variant={
                simulationOverlay.simulationState === "FAILED" ? "danger" : "warning"
              }
            >
              Sim: {simulationOverlay.simulationState}
            </Badge>
          ) : null}
        </div>
        <p className="text-[12px] text-foreground-secondary">
          Region: <span className="font-mono text-foreground">{selectedNode.region}</span>
        </p>

        <div className="flex flex-wrap gap-1.5 pt-1">
          <Button asChild variant="outline" size="sm" className="h-7 text-xs">
            <Link to={`/resources/${selectedNode.id}`}>Details</Link>
          </Button>
          <Button asChild variant="outline" size="sm" className="h-7 text-xs">
            <Link to={`/root-cause?resourceId=${selectedNode.id}`}>
              <Radar aria-hidden="true" className="h-3 w-3" />
              RootLens
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm" className="h-7 text-xs">
            <Link to={`/incidents?createOriginId=${selectedNode.id}`}>
              <Flame aria-hidden="true" className="h-3 w-3" />
              Incident
            </Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={() => onRequestSimulateFailure(selectedNode)}
          >
            <Zap aria-hidden="true" className="h-3 w-3" />
            Simulate
          </Button>
        </div>
      </div>

      <section aria-label="Failure impact blast radius" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-foreground">
            Failure Blast Radius
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            {blastHighlightActive && onFitImpact ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={onFitImpact}
              >
                Fit Impact
              </Button>
            ) : null}
            <Button
              type="button"
              variant={blastHighlightActive ? "primary" : "outline"}
              size="sm"
              className="h-7 text-xs"
              onClick={() => onToggleBlastHighlight(!blastHighlightActive)}
            >
              {blastHighlightActive ? "Highlighting Impact" : "Highlight Impact"}
            </Button>
          </div>
        </div>

        {impactQuery.isLoading ? (
          <LoadingState label="Calculating blast radius..." rows={2} />
        ) : impactQuery.isError ? (
          <ErrorState
            description={getFriendlyErrorMessage(impactQuery.error)}
            onRetry={() => void impactQuery.refetch()}
          />
        ) : impactQuery.data ? (
          <div className="space-y-2.5">
            <div className="grid grid-cols-3 gap-2 rounded-lg border border-border-subtle bg-elevated/40 p-2.5 text-center tabular-nums">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted">
                  Affected
                </p>
                <p className="text-[15px] font-semibold text-foreground">
                  {impactQuery.data.summary.totalAffected}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted">
                  Direct / Indirect
                </p>
                <p className="text-[15px] font-semibold text-foreground">
                  {impactQuery.data.summary.directlyAffected}/
                  {impactQuery.data.summary.indirectlyAffected}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted">
                  Max Depth
                </p>
                <p className="text-[15px] font-semibold text-foreground">
                  {impactQuery.data.summary.maximumDepth}
                </p>
              </div>
            </div>

            {impactQuery.data.affectedResources.length > 0 ? (
              <ul className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {impactQuery.data.affectedResources.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onSelectNode(item.id)}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated/35 px-2.5 py-1.5 text-left text-[12px] transition-colors hover:border-border-strong"
                    >
                      <span className="truncate font-medium text-foreground">
                        {item.name}
                      </span>
                      <Badge variant="warning">
                        {item.impactType === "DIRECT"
                          ? "Direct (1)"
                          : `Hop ${item.distance}`}
                      </Badge>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[12px] text-foreground-secondary">
                No upstream dependents affected if this resource fails.
              </p>
            )}
          </div>
        ) : null}
      </section>

      <section
        aria-label="Direct relationships"
        className="space-y-3 border-t border-border-subtle pt-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-foreground">
            Depends On ({depsQuery.data?.dependencyCount ?? 0})
          </h3>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={() => onRequestAddDependency(selectedNode)}
          >
            <GitBranch aria-hidden="true" className="h-3 w-3" />
            Add
          </Button>
        </div>

        {depsQuery.isLoading ? (
          <LoadingState label="Loading relationships..." rows={2} />
        ) : depsQuery.data && depsQuery.data.dependencies.length > 0 ? (
          <ul className="space-y-1.5">
            {depsQuery.data.dependencies.map((dep) => (
              <li
                key={dep.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated/35 px-2.5 py-1.5 text-[12px]"
              >
                <button
                  type="button"
                  onClick={() => onSelectNode(dep.id)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left font-medium text-foreground hover:text-primary"
                >
                  <ResourceTypeIcon type={dep.type} />
                  <span className="truncate">{dep.name}</span>
                </button>
                <IconButton
                  aria-label={`Remove dependency from ${selectedNode.label} to ${dep.name}`}
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    onRequestRemoveDependency(
                      selectedNode.id,
                      dep.id,
                      `${selectedNode.label} -> ${dep.name}`,
                    )
                  }
                >
                  <Trash2 aria-hidden="true" className="h-3.5 w-3.5 text-danger" />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-foreground-secondary">
            Does not depend on any resources.
          </p>
        )}

        <div>
          <h3 className="text-[13px] font-semibold text-foreground">
            Used By ({depsQuery.data?.dependentCount ?? 0})
          </h3>
          {depsQuery.data && depsQuery.data.dependents.length > 0 ? (
            <ul className="mt-2 space-y-1.5">
              {depsQuery.data.dependents.map((dep) => (
                <li
                  key={dep.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated/35 px-2.5 py-1.5 text-[12px]"
                >
                  <button
                    type="button"
                    onClick={() => onSelectNode(dep.id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left font-medium text-foreground hover:text-primary"
                  >
                    <ResourceTypeIcon type={dep.type} />
                    <span className="truncate">{dep.name}</span>
                    <ArrowRight
                      aria-hidden="true"
                      className="h-3 w-3 shrink-0 text-muted"
                    />
                  </button>
                  <IconButton
                    aria-label={`Remove dependency from ${dep.name} to ${selectedNode.label}`}
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      onRequestRemoveDependency(
                        dep.id,
                        selectedNode.id,
                        `${dep.name} -> ${selectedNode.label}`,
                      )
                    }
                  >
                    <Trash2 aria-hidden="true" className="h-3.5 w-3.5 text-danger" />
                  </IconButton>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[12px] text-foreground-secondary">
              No resources directly depend on this component.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

export function TopologyInspector(props: TopologyInspectorProps) {
  const { selectedNode, onClose, mobileOpen, onMobileOpenChange } = props;
  if (!selectedNode) {
    return null;
  }

  return (
    <>
      <aside
        aria-label="Selected topology node inspector"
        className="hidden w-88 shrink-0 flex-col rounded-xl border border-border-subtle bg-surface lg:flex xl:w-96"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border-subtle px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ResourceTypeIcon type={selectedNode.type} />
              <h2 className="truncate text-[15px] font-semibold text-foreground">
                {selectedNode.label}
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-foreground-secondary">
              Node &amp; Blast Radius Inspector
            </p>
          </div>
          <IconButton
            aria-label="Close inspector"
            size="sm"
            variant="ghost"
            onClick={onClose}
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </IconButton>
        </div>

        <div className="max-h-[580px] overflow-y-auto p-4">
          <TopologyInspectorBody {...props} />
        </div>
      </aside>

      <ResponsiveDrawer
        open={mobileOpen}
        onOpenChange={onMobileOpenChange}
        title={selectedNode.label}
        description="Node dependencies and failure blast radius"
        overlayClassName="lg:hidden"
        className="lg:hidden"
      >
        <TopologyInspectorBody {...props} />
      </ResponsiveDrawer>
    </>
  );
}
