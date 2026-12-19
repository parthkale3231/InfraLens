import {
  INCIDENT_SEVERITIES,
  RESOURCE_ENVIRONMENTS,
  RESOURCE_PROVIDERS,
} from "@infralens/shared";
import { AlertTriangle, BarChart3, PieChart as PieChartIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartCard } from "@/components/common/ChartCard.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { Button } from "@/components/ui/Button.tsx";
import type { IncidentStatsResult } from "@/features/incidents/types/incident.ts";
import type { ResourceStatsResult } from "@/features/resources/types/resource.ts";
import {
  formatEnvironmentLabel,
  formatIncidentSeverityLabel,
  formatProviderLabel,
} from "@/lib/utils/formatters.ts";

export interface OverviewChartsProps {
  resourceStats?: ResourceStatsResult;
  resourceStatsLoading: boolean;
  resourceStatsError?: string | null;
  onRetryResourceStats: () => void;
  incidentStats?: IncidentStatsResult;
  incidentStatsLoading: boolean;
  incidentStatsError?: string | null;
  onRetryIncidentStats: () => void;
}

type ClassificationMode = "provider" | "environment";

const CHART_TOOLTIP_STYLE = {
  backgroundColor: "var(--bg-surface)",
  borderColor: "var(--border-default)",
  borderRadius: "8px",
  color: "var(--text-primary)",
  fontSize: "12px",
};

export function OverviewCharts({
  resourceStats,
  resourceStatsLoading,
  resourceStatsError,
  onRetryResourceStats,
  incidentStats,
  incidentStatsLoading,
  incidentStatsError,
  onRetryIncidentStats,
}: OverviewChartsProps) {
  const [classificationMode, setClassificationMode] =
    useState<ClassificationMode>("provider");

  const healthData = useMemo(() => {
    if (!resourceStats || resourceStats.totalResources === 0) {
      return [];
    }

    return [
      {
        key: "HEALTHY",
        name: "Healthy",
        value: resourceStats.healthyResources,
        color: "var(--status-success)",
      },
      {
        key: "WARNING",
        name: "Warning",
        value: resourceStats.warningResources,
        color: "var(--status-warning)",
      },
      {
        key: "CRITICAL",
        name: "Critical",
        value: resourceStats.criticalResources,
        color: "var(--status-danger)",
      },
      {
        key: "UNKNOWN",
        name: "Unknown",
        value: resourceStats.unknownResources,
        color: "var(--status-neutral)",
      },
    ].filter((slice) => slice.value > 0);
  }, [resourceStats]);

  const providerData = useMemo(() => {
    if (!resourceStats || resourceStats.totalResources === 0) {
      return [];
    }

    return RESOURCE_PROVIDERS.map((provider) => ({
      name: formatProviderLabel(provider),
      count: resourceStats.byProvider[provider] ?? 0,
      color: "var(--accent-primary)",
    })).filter((item) => item.count > 0);
  }, [resourceStats]);

  const environmentData = useMemo(() => {
    if (!resourceStats || resourceStats.totalResources === 0) {
      return [];
    }

    return RESOURCE_ENVIRONMENTS.map((environment) => ({
      name: formatEnvironmentLabel(environment),
      count: resourceStats.byEnvironment[environment] ?? 0,
      color: "var(--accent-intelligence)",
    })).filter((item) => item.count > 0);
  }, [resourceStats]);

  const activeClassificationData =
    classificationMode === "provider" ? providerData : environmentData;
  const classifiedTotal = activeClassificationData.reduce(
    (sum, item) => sum + item.count,
    0,
  );

  const severityData = useMemo(() => {
    if (!incidentStats || incidentStats.totalIncidents === 0) {
      return [];
    }

    const colorMap: Record<string, string> = {
      P1: "var(--status-danger)",
      P2: "var(--status-warning)",
      P3: "var(--accent-primary)",
      P4: "var(--status-neutral)",
    };

    return INCIDENT_SEVERITIES.map((severity) => ({
      severity,
      label: formatIncidentSeverityLabel(severity),
      count: incidentStats.severityDistribution[severity] ?? 0,
      color: colorMap[severity] ?? "var(--status-neutral)",
    }));
  }, [incidentStats]);

  return (
    <section
      aria-label="Operational distribution charts"
      className="grid grid-cols-1 gap-4 lg:grid-cols-3"
    >
      <ChartCard
        title="Recorded Resource Health"
        description="Distribution of current inventory health statuses."
        isLoading={resourceStatsLoading}
        errorMessage={resourceStatsError}
        onRetry={onRetryResourceStats}
        isEmpty={healthData.length === 0}
        emptyState={
          <EmptyState
            icon={PieChartIcon}
            title="No resource health data yet"
            description="Register resources to inspect health status distribution."
            action={
              <Button asChild size="sm" variant="outline">
                <Link to="/resources?action=create">Add Resource</Link>
              </Button>
            }
          />
        }
      >
        <div className="relative h-56 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={healthData}
                dataKey="value"
                nameKey="name"
                innerRadius={54}
                outerRadius={78}
                paddingAngle={2}
                stroke="var(--bg-surface)"
                strokeWidth={2}
                isAnimationActive={false}
              >
                {healthData.map((entry) => (
                  <Cell key={entry.key} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
            </PieChart>
          </ResponsiveContainer>

          {resourceStats && resourceStats.totalResources > 0 ? (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {resourceStats.totalResources}
              </span>
              <span className="text-[10px] font-medium uppercase tracking-wider text-muted">
                Resources
              </span>
            </div>
          ) : null}
        </div>

        <ul className="mt-3 grid grid-cols-2 gap-2 text-[12px]">
          {healthData.map((entry) => (
            <li
              key={entry.key}
              className="flex items-center justify-between rounded-md border border-border-subtle bg-elevated/40 px-2.5 py-1.5"
            >
              <span className="inline-flex items-center gap-1.5 text-foreground-secondary">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: entry.color }}
                />
                {entry.name}
              </span>
              <span className="font-mono font-semibold text-foreground tabular-nums">
                {entry.value}
              </span>
            </li>
          ))}
        </ul>
        {resourceStats &&
        resourceStats.totalResources > 0 &&
        resourceStats.healthyResources +
          resourceStats.warningResources +
          resourceStats.criticalResources ===
          0 ? (
          <p className="mt-2 text-center text-[11px] text-foreground-secondary">
            No health observations available
          </p>
        ) : null}
      </ChartCard>

      <ChartCard
        title={
          classificationMode === "provider"
            ? "Inventory by Provider"
            : "Inventory by Environment"
        }
        description={
          classificationMode === "provider"
            ? "Total registered resources grouped by cloud/on-prem platform."
            : "Total registered resources grouped by deployment environment."
        }
        action={
          <div
            role="group"
            aria-label="Inventory classification view"
            className="inline-flex rounded-lg border border-border-subtle bg-elevated p-0.5"
          >
            <button
              type="button"
              aria-pressed={classificationMode === "provider"}
              onClick={() => setClassificationMode("provider")}
              className={`cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                classificationMode === "provider"
                  ? "bg-surface text-foreground shadow-xs"
                  : "text-foreground-secondary hover:text-foreground"
              }`}
            >
              Provider
            </button>
            <button
              type="button"
              aria-pressed={classificationMode === "environment"}
              onClick={() => setClassificationMode("environment")}
              className={`cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                classificationMode === "environment"
                  ? "bg-surface text-foreground shadow-xs"
                  : "text-foreground-secondary hover:text-foreground"
              }`}
            >
              Environment
            </button>
          </div>
        }
        isLoading={resourceStatsLoading}
        errorMessage={resourceStatsError}
        onRetry={onRetryResourceStats}
        isEmpty={activeClassificationData.length === 0}
        emptyState={
          <EmptyState
            icon={BarChart3}
            title="No inventory registered"
            description="Provider and environment breakdowns populate once resources are added."
          />
        }
      >
        <div className="h-56 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={activeClassificationData}
              margin={{ top: 8, right: 8, left: -16, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
              <XAxis
                dataKey="name"
                tick={{ fill: "var(--text-secondary)", fontSize: 11 }}
                interval={0}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: "var(--text-secondary)", fontSize: 11 }}
              />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Bar
                dataKey="count"
                name="Resources"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              >
                {activeClassificationData.map((item) => (
                  <Cell key={item.name} fill={item.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-2.5 text-[12px]">
          <span className="text-foreground-secondary">
            Total in view:{" "}
            <strong className="font-mono text-foreground tabular-nums">
              {classifiedTotal}
            </strong>
          </span>
          <div className="flex flex-wrap gap-2 text-[11px] text-foreground-secondary">
            {activeClassificationData.map((item) => (
              <span key={item.name} className="tabular-nums">
                {item.name}: <strong className="text-foreground">{item.count}</strong>
              </span>
            ))}
          </div>
        </div>
      </ChartCard>

      <ChartCard
        title="Manual Incident Severity"
        description="Manual operational incidents only (simulation drills excluded)."
        isLoading={incidentStatsLoading}
        errorMessage={incidentStatsError}
        onRetry={onRetryIncidentStats}
        isEmpty={severityData.length === 0}
        emptyState={
          <EmptyState
            icon={AlertTriangle}
            title="No manual incidents recorded"
            description="Open a manual incident to track P1–P4 severity and resolution metrics."
            action={
              <Button asChild size="sm" variant="outline">
                <Link to="/incidents">View Incidents</Link>
              </Button>
            }
          />
        }
      >
        <div className="h-56 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={severityData}
              margin={{ top: 8, right: 8, left: -16, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
              <XAxis
                dataKey="severity"
                tick={{ fill: "var(--text-secondary)", fontSize: 11 }}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: "var(--text-secondary)", fontSize: 11 }}
              />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Bar
                dataKey="count"
                name="Incidents"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              >
                {severityData.map((item) => (
                  <Cell key={item.severity} fill={item.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <ul className="mt-3 grid grid-cols-4 gap-1.5 text-center text-[11px]">
          {severityData.map((item) => (
            <li
              key={item.severity}
              className="rounded-md border border-border-subtle bg-elevated/40 px-2 py-1"
            >
              <span className="font-mono font-semibold text-foreground">
                {item.severity}
              </span>
              <span className="ml-1 text-foreground-secondary tabular-nums">
                {item.count}
              </span>
            </li>
          ))}
        </ul>
      </ChartCard>
    </section>
  );
}
