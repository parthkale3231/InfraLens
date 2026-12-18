import { Handle, Position, type NodeProps } from "@xyflow/react";
import { memo } from "react";
import { ResourceTypeIcon } from "@/components/common/ResourceTypeIcon.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import { cn } from "@/lib/utils/cn.ts";
import {
  formatEnvironmentLabel,
  formatProviderLabel,
  formatResourceTypeLabel,
} from "@/lib/utils/formatters.ts";
import type { TopologyFlowNode, TopologyVisualRole } from "../utils/topologyLayout.ts";

const ROLE_CARD_STYLES: Readonly<Record<TopologyVisualRole, string>> = {
  default: "border-border bg-surface hover:border-border-strong",
  selected: "border-primary bg-surface ring-2 ring-primary/45",
  "impact-origin": "border-danger bg-surface ring-2 ring-danger/55",
  "impact-direct": "border-warning bg-surface ring-2 ring-warning/45",
  "impact-indirect": "border-warning/85 border-dashed bg-surface ring-1 ring-warning/30",
  "simulation-failed": "border-danger bg-danger-soft/20 ring-2 ring-danger/50",
  "simulation-impacted": "border-warning bg-warning-soft/20 ring-1 ring-warning/50",
};

function TopologyResourceNodeComponent({ data }: NodeProps<TopologyFlowNode>) {
  const { resource, direction, visualRole, impactDistance, simulationOverlay, dimmed } =
    data;

  const targetPos = direction === "LR" ? Position.Left : Position.Top;
  const sourcePos = direction === "LR" ? Position.Right : Position.Bottom;
  const fullTooltip = `${resource.label} (${formatResourceTypeLabel(resource.type)} · ${formatProviderLabel(resource.provider)} · ${formatEnvironmentLabel(resource.environment)} · ${resource.region})`;

  return (
    <div
      data-testid={`topology-node-${resource.id}`}
      title={fullTooltip}
      aria-label={fullTooltip}
      className={cn(
        "w-[264px] rounded-xl border px-3.5 py-3 text-left shadow-sm transition-all",
        ROLE_CARD_STYLES[visualRole],
        dimmed ? "opacity-35" : "opacity-100",
      )}
    >
      <Handle
        type="target"
        position={targetPos}
        aria-label={`Incoming dependency handle for ${resource.label}`}
        className="!h-2.5 !w-2.5 !border-2 !border-surface !bg-primary"
      />

      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <ResourceTypeIcon type={resource.type} />
            <span className="truncate text-[13px] font-semibold text-foreground">
              {resource.label}
            </span>
          </div>
          <p className="mt-0.5 truncate text-[11px] text-foreground-secondary">
            {formatProviderLabel(resource.provider)} ·{" "}
            {formatEnvironmentLabel(resource.environment)} · {resource.region}
          </p>
        </div>
        <StatusBadge status={resource.status} className="shrink-0" />
      </div>

      <div className="mt-2 flex min-h-[20px] flex-wrap items-center gap-1">
        {visualRole === "impact-origin" ? (
          <Badge variant="danger">Failure Origin</Badge>
        ) : impactDistance !== undefined ? (
          <Badge variant="warning">
            {impactDistance === 1
              ? "Direct Impact (1 hop)"
              : `Indirect Impact (${impactDistance} hops)`}
          </Badge>
        ) : null}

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

      <Handle
        type="source"
        position={sourcePos}
        aria-label={`Outgoing dependency handle for ${resource.label}`}
        className="!h-2.5 !w-2.5 !border-2 !border-surface !bg-primary"
      />
    </div>
  );
}

export const TopologyResourceNode = memo(TopologyResourceNodeComponent);
