import type { SimulationOverlayState } from "@infralens/shared";
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  Clock,
  HelpCircle,
  Info,
  ShieldAlert,
} from "lucide-react";
import { Link } from "react-router-dom";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/Popover.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { formatMetricValue } from "@/lib/utils/formatters.ts";
import type { ResourceDto, ResourceMonitoringSummaryDto } from "../types/resource.ts";
import {
  getMonitoringCoverageLabel,
  resolveProviderStateDescriptor,
  S3_UNVERIFIED_TOOLTIP,
} from "./resourceHealthHelpers.ts";

export function ProviderStateBadge({
  providerState,
  resourceType,
}: {
  providerState?: string;
  resourceType?: string;
}) {
  if (!providerState) {
    return <span className="text-[11px] text-muted">N/A (manual)</span>;
  }

  const descriptor = resolveProviderStateDescriptor(providerState, resourceType);
  const badge = (
    <Badge
      variant={descriptor.variant}
      className={
        descriptor.variant === "neutral" ? "font-mono text-[10px]" : "text-[10px]"
      }
    >
      {descriptor.variant === "success" ? (
        <CheckCircle2 aria-hidden="true" className="h-3 w-3 shrink-0" />
      ) : null}
      {descriptor.label}
    </Badge>
  );

  if (descriptor.tooltip) {
    return <Tooltip content={descriptor.tooltip}>{badge}</Tooltip>;
  }

  return badge;
}

export function MonitoringCoverageBadge({
  resourceType,
  monitoring,
}: {
  resourceType: string;
  monitoring?: ResourceMonitoringSummaryDto;
}) {
  const info = getMonitoringCoverageLabel(resourceType, monitoring);
  return (
    <Tooltip content={info.tooltip}>
      <Badge variant={info.variant} className="text-[10px]">
        {info.label}
      </Badge>
    </Tooltip>
  );
}

export function ObservedHealthBadge({
  resourceType,
  monitoring,
}: {
  resourceType: string;
  monitoring?: ResourceMonitoringSummaryDto;
}) {
  if (resourceType === "S3") {
    return (
      <Tooltip content={S3_UNVERIFIED_TOOLTIP}>
        <Badge variant="warning" className="text-[10px]">
          <HelpCircle aria-hidden="true" className="h-3 w-3 shrink-0" />
          Health Unverified
        </Badge>
      </Tooltip>
    );
  }

  if (
    !monitoring ||
    !monitoring.hasSnapshot ||
    monitoring.coverageStatus === "NOT_MONITORED"
  ) {
    return (
      <Tooltip content="No CloudWatch observation cached yet. Open Monitoring to run a manual refresh.">
        <Badge variant="neutral" className="text-[10px]">
          No Observation
        </Badge>
      </Tooltip>
    );
  }

  if (monitoring.stale) {
    return (
      <div className="inline-flex flex-wrap items-center gap-1">
        <StatusBadge status="STALE" />
        {monitoring.lastEvaluatedStatus &&
        monitoring.lastEvaluatedStatus !== "UNKNOWN" ? (
          <span className="text-[10px] text-foreground-secondary">
            (last {monitoring.lastEvaluatedStatus.toLowerCase()})
          </span>
        ) : null}
      </div>
    );
  }

  return <StatusBadge status={monitoring.observedStatus} />;
}

export function ResourceHealthPopover({
  resource,
  simulationState,
}: {
  resource: ResourceDto;
  simulationState?: SimulationOverlayState;
}) {
  const isCloudImport = resource.source === "CLOUD_IMPORT";
  const monitoring = resource.monitoring;
  const isS3 = resource.provider === "AWS" && resource.type === "S3";

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Inspect health details for ${resource.name}`}
          className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-elevated/60 px-1.5 py-0.5 text-[11px] font-medium text-foreground-secondary transition-colors hover:border-border hover:bg-elevated hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer"
        >
          <Info aria-hidden="true" className="h-3 w-3 text-primary" />
          <span>Details</span>
          <ChevronDown aria-hidden="true" className="h-3 w-3 opacity-70" />
        </button>
      </PopoverTrigger>

      <PopoverContent align="end" className="w-[350px] max-w-[92vw] space-y-3">
        <div className="flex items-start justify-between gap-2 border-b border-border-subtle pb-2">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold text-foreground">
              {resource.name}
            </p>
            <p className="text-[11px] text-foreground-secondary">
              Separated Health & Cloud Signals
            </p>
          </div>
          <Link
            to={`/resources/${resource.id}`}
            className="shrink-0 text-[11px] font-medium text-primary hover:underline"
          >
            Inspect resource
          </Link>
        </div>

        <dl className="space-y-2 text-[12px]">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-foreground-secondary">Recorded Health</dt>
            <dd className="flex items-center gap-1.5">
              <StatusBadge status={resource.status} />
            </dd>
          </div>

          {isCloudImport ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-foreground-secondary">AWS Provider State</dt>
                <dd>
                  <ProviderStateBadge
                    providerState={resource.providerState}
                    resourceType={resource.type}
                  />
                </dd>
              </div>

              <div className="flex items-center justify-between gap-2">
                <dt className="text-foreground-secondary">CloudWatch Observed</dt>
                <dd>
                  <ObservedHealthBadge
                    resourceType={resource.type}
                    monitoring={monitoring}
                  />
                </dd>
              </div>

              <div className="flex items-center justify-between gap-2">
                <dt className="text-foreground-secondary">Monitoring Coverage</dt>
                <dd>
                  <MonitoringCoverageBadge
                    resourceType={resource.type}
                    monitoring={monitoring}
                  />
                </dd>
              </div>

              <div className="flex items-center justify-between gap-2">
                <dt className="text-foreground-secondary">Last Successful Sync</dt>
                <dd className="text-right text-[11px] text-foreground">
                  {resource.syncStatus === "STALE" ? (
                    <span className="text-warning">
                      Missing in latest sync{" "}
                      {resource.lastSyncedAt ? (
                        <RelativeTime value={resource.lastSyncedAt} />
                      ) : null}
                    </span>
                  ) : resource.lastSyncedAt ? (
                    <RelativeTime value={resource.lastSyncedAt} mode="datetime" />
                  ) : (
                    <span className="text-muted">Not synced yet</span>
                  )}
                </dd>
              </div>

              {monitoring?.observedAt ? (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-foreground-secondary">Observation Time</dt>
                  <dd className="text-[11px] text-foreground">
                    <RelativeTime value={monitoring.observedAt} mode="datetime" />
                  </dd>
                </div>
              ) : null}
            </>
          ) : (
            <p className="rounded-md border border-border-subtle bg-elevated/45 px-2.5 py-1.5 text-[11px] text-foreground-secondary">
              Manual inventory resource. Health is managed explicitly through your
              operational assessment.
            </p>
          )}

          {simulationState && simulationState !== "UNAFFECTED" ? (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <dt className="text-foreground-secondary">Simulation Overlay</dt>
              <dd>
                <StatusBadge status={simulationState} />
              </dd>
            </div>
          ) : null}
        </dl>

        {isS3 ? (
          <div className="flex items-start gap-1.5 rounded-md border border-warning-border/70 bg-warning-soft/35 p-2 text-[11px] text-foreground-secondary">
            <ShieldAlert
              aria-hidden="true"
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning"
            />
            <span>{S3_UNVERIFIED_TOOLTIP}</span>
          </div>
        ) : null}

        {monitoring?.hasSnapshot &&
        (monitoring.evaluations.length > 0 || monitoring.metricsSummary.length > 0) ? (
          <div className="space-y-1.5 border-t border-border-subtle pt-2">
            <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
              <Activity aria-hidden="true" className="h-3 w-3 text-primary" />
              Cached CloudWatch Evidence
            </p>

            {monitoring.evaluations.length > 0 ? (
              <ul className="space-y-1">
                {monitoring.evaluations.map((ev) => (
                  <li
                    key={`${resource.id}-${ev.metric}`}
                    className="rounded border border-border-subtle bg-elevated/40 px-2 py-1 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">{ev.metric}</span>
                      <span className="font-mono text-[10px] text-foreground-secondary">
                        Threshold {ev.thresholdOperator} {ev.threshold}
                        {ev.unit === "%" ? "%" : ` ${ev.unit}`}
                      </span>
                    </div>
                    <p className="text-[10px] text-foreground-secondary">{ev.summary}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {monitoring.metricsSummary
                  .filter((m) => m.hasData)
                  .slice(0, 4)
                  .map((m) => (
                    <div
                      key={m.id}
                      className="rounded border border-border-subtle bg-elevated/40 px-2 py-1 text-[11px]"
                    >
                      <p className="truncate text-[10px] text-foreground-secondary">
                        {m.label}
                      </p>
                      <p className="font-mono font-semibold text-foreground">
                        {formatMetricValue(m.latestValue, m.unit)}
                      </p>
                    </div>
                  ))}
              </div>
            )}

            {monitoring.fetchedAt ? (
              <p className="flex items-center gap-1 text-[10px] text-muted">
                <Clock aria-hidden="true" className="h-2.5 w-2.5" />
                Snapshot fetched <RelativeTime value={monitoring.fetchedAt} />
                {monitoring.stale ? " (stale)" : ""}
              </p>
            ) : null}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
