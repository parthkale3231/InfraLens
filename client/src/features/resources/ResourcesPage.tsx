import {
  RESOURCE_ENVIRONMENTS,
  RESOURCE_PROVIDERS,
  RESOURCE_SORT_FIELDS,
  RESOURCE_SOURCES,
  RESOURCE_STATUSES,
  RESOURCE_TYPES,
  type ResourceEnvironment,
  type ResourceProvider,
  type ResourceSortField,
  type ResourceSource,
  type ResourceStatus,
  type ResourceType,
} from "@infralens/shared";
import {
  AlertTriangle,
  Edit3,
  Eye,
  Network,
  Plus,
  Radar,
  Server,
  Trash2,
  Zap,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CurrencyDisplay } from "@/components/common/CurrencyDisplay.tsx";
import { DataTable, type DataTableColumn } from "@/components/common/DataTable.tsx";
import { EnvironmentBadge } from "@/components/common/EnvironmentBadge.tsx";
import { FilterBar } from "@/components/common/FilterBar.tsx";
import { MetricCard } from "@/components/common/MetricCard.tsx";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { ProviderBadge } from "@/components/common/ProviderBadge.tsx";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { ResourceTypeIcon } from "@/components/common/ResourceTypeIcon.tsx";
import { SearchInput } from "@/components/common/SearchInput.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { IconButton } from "@/components/ui/IconButton.tsx";
import { Select } from "@/components/ui/Select.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import { StartSimulationDialog } from "@/features/simulations/components/StartSimulationDialog.tsx";
import { useSimulationOverlayMap } from "@/features/simulations/hooks/useSimulations.ts";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import {
  formatEnvironmentLabel,
  formatProviderLabel,
  formatResourceSourceLabel,
  formatResourceStatusLabel,
  formatResourceTypeLabel,
} from "@/lib/utils/formatters.ts";
import { DeleteResourceDialog } from "./components/DeleteResourceDialog.tsx";
import { ResourceFormDrawer } from "./components/ResourceFormDrawer.tsx";
import {
  ObservedHealthBadge,
  ProviderStateBadge,
  ResourceHealthPopover,
} from "./components/ResourceHealthIndicators.tsx";
import { useResourcesListQuery, useResourceStatsQuery } from "./hooks/useResources.ts";
import type { ResourceDto, ResourceQueryParams } from "./types/resource.ts";

function parseEnumParam<T extends string>(
  raw: string | null,
  allowed: readonly T[],
): T | undefined {
  if (!raw) {
    return undefined;
  }
  return allowed.includes(raw as T) ? (raw as T) : undefined;
}

function parsePositiveIntParam(raw: string | null, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function ResourcesPage() {
  useDocumentTitle("Resources");
  const [searchParams, setSearchParams] = useSearchParams();

  const [drawerOpenState, setDrawerOpenState] = useState(false);
  const [editingResource, setEditingResource] = useState<ResourceDto | null>(null);
  const [deletingResource, setDeletingResource] = useState<ResourceDto | null>(null);
  const [simTargetResource, setSimTargetResource] = useState<ResourceDto | null>(null);

  const createFromUrl = searchParams.get("action") === "create";
  const drawerOpen = drawerOpenState || createFromUrl;

  const queryParams = useMemo<ResourceQueryParams>(() => {
    const search = searchParams.get("search")?.trim() ?? "";
    const provider = parseEnumParam(searchParams.get("provider"), RESOURCE_PROVIDERS);
    const type = parseEnumParam(searchParams.get("type"), RESOURCE_TYPES);
    const environment = parseEnumParam(
      searchParams.get("environment"),
      RESOURCE_ENVIRONMENTS,
    );
    const status = parseEnumParam(searchParams.get("status"), RESOURCE_STATUSES);
    const source = parseEnumParam(searchParams.get("source"), RESOURCE_SOURCES);
    const sortBy =
      parseEnumParam(searchParams.get("sortBy"), RESOURCE_SORT_FIELDS) ?? "createdAt";
    const sortOrder = searchParams.get("sortOrder") === "asc" ? "asc" : "desc";
    const page = parsePositiveIntParam(searchParams.get("page"), 1);

    return {
      page,
      limit: 12,
      ...(search ? { search } : {}),
      ...(provider ? { provider } : {}),
      ...(type ? { type } : {}),
      ...(environment ? { environment } : {}),
      ...(status ? { status } : {}),
      ...(source ? { source } : {}),
      sortBy,
      sortOrder,
    };
  }, [searchParams]);

  const listQuery = useResourcesListQuery(queryParams);
  const statsQuery = useResourceStatsQuery();
  const { overlayByResourceId } = useSimulationOverlayMap();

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

  const handleSortChange = useCallback(
    (sortKey: string) => {
      const nextSortBy = sortKey as ResourceSortField;
      const isSameColumn = queryParams.sortBy === nextSortBy;
      const nextOrder = isSameColumn && queryParams.sortOrder === "desc" ? "asc" : "desc";
      updateParam({ sortBy: nextSortBy, sortOrder: nextOrder });
    },
    [queryParams.sortBy, queryParams.sortOrder, updateParam],
  );

  const handleResetFilters = useCallback(() => {
    setSearchParams({}, { replace: true });
  }, [setSearchParams]);

  const hasActiveFilters = Boolean(
    queryParams.search ||
    queryParams.provider ||
    queryParams.type ||
    queryParams.environment ||
    queryParams.status ||
    queryParams.source,
  );

  const columns = useMemo<readonly DataTableColumn<ResourceDto>[]>(
    () => [
      {
        id: "name",
        header: "Resource",
        sortKey: "name",
        className: "max-w-[240px]",
        cell: (resource) => (
          <div className="min-w-0">
            <Link
              to={`/resources/${resource.id}`}
              title={resource.name}
              className="inline-flex max-w-full items-center gap-2 font-medium text-foreground hover:text-primary"
            >
              <ResourceTypeIcon type={resource.type} />
              <span className="truncate">{resource.name}</span>
            </Link>
            <p className="mt-0.5 text-[11px] text-foreground-secondary">
              {formatResourceTypeLabel(resource.type)} · {resource.region}
              {resource.externalResourceId ? ` · ${resource.externalResourceId}` : ""}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <Badge
                variant={resource.source === "CLOUD_IMPORT" ? "primary" : "neutral"}
                className="text-[10px]"
              >
                {formatResourceSourceLabel(resource.source ?? "MANUAL")}
              </Badge>
              {resource.providerState ? (
                <ProviderStateBadge
                  providerState={resource.providerState}
                  resourceType={resource.type}
                />
              ) : null}
              {resource.syncStatus && resource.syncStatus !== "SYNCED" ? (
                <StatusBadge status={resource.syncStatus} />
              ) : null}
            </div>
          </div>
        ),
      },
      {
        id: "provider",
        header: "Provider",
        cell: (resource) => <ProviderBadge provider={resource.provider} />,
      },
      {
        id: "environment",
        header: "Environment",
        sortKey: "environment",
        cell: (resource) => <EnvironmentBadge environment={resource.environment} />,
      },
      {
        id: "status",
        header: "Health Status",
        sortKey: "status",
        cell: (resource) => {
          const simOverlay = overlayByResourceId.get(resource.id);
          const isAwsCloud =
            resource.source === "CLOUD_IMPORT" &&
            resource.provider === "AWS" &&
            (resource.type === "EC2" ||
              resource.type === "RDS" ||
              resource.type === "S3");
          return (
            <div className="flex flex-col items-start gap-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge status={resource.status} />
                {simOverlay && simOverlay.simulationState !== "UNAFFECTED" ? (
                  <StatusBadge status={simOverlay.simulationState} />
                ) : null}
                <ResourceHealthPopover
                  resource={resource}
                  simulationState={simOverlay?.simulationState}
                />
              </div>
              {isAwsCloud ? (
                <div className="flex flex-wrap items-center gap-1 text-[10px] text-foreground-secondary">
                  <span>CloudWatch:</span>
                  <ObservedHealthBadge
                    resourceType={resource.type}
                    monitoring={resource.monitoring}
                  />
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        id: "monthlyCostUsd",
        header: "Monthly Cost",
        sortKey: "monthlyCostUsd",
        align: "right",
        cell: (resource) =>
          resource.source === "CLOUD_IMPORT" &&
          resource.costEstimateSet === false &&
          resource.monthlyCostUsd === "0.00" ? (
            <span className="text-[12px] text-muted" title="Estimated manually">
              Unset estimate
            </span>
          ) : (
            <CurrencyDisplay
              amountUsd={resource.monthlyCostUsd}
              className="text-[13px] font-medium"
            />
          ),
      },
      {
        id: "updatedAt",
        header: "Updated",
        sortKey: "updatedAt",
        cell: (resource) => (
          <RelativeTime
            value={resource.updatedAt}
            className="text-[12px] text-foreground-secondary"
          />
        ),
      },
      {
        id: "actions",
        header: "Actions",
        align: "right",
        cell: (resource) => (
          <div className="flex items-center justify-end gap-1">
            <Link
              to={`/resources/${resource.id}`}
              aria-label={`Inspect ${resource.name}`}
              title={`Inspect ${resource.name}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-foreground-secondary transition-colors hover:bg-elevated hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Eye aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
            <Link
              to={`/topology?resourceId=${resource.id}`}
              aria-label={`Open ${resource.name} in Topology`}
              title={`Open ${resource.name} in Topology`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-foreground-secondary transition-colors hover:bg-elevated hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Network aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
            <Link
              to={`/root-cause?resourceId=${resource.id}`}
              aria-label={`Analyze root cause for ${resource.name}`}
              title={`Analyze root cause for ${resource.name}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-foreground-secondary transition-colors hover:bg-elevated hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Radar aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
            <IconButton
              aria-label={`Simulate failure for ${resource.name}`}
              title={`Simulate failure for ${resource.name}`}
              size="sm"
              variant="ghost"
              onClick={() => setSimTargetResource(resource)}
            >
              <Zap aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton
              aria-label={`Edit ${resource.name}`}
              title={`Edit ${resource.name}`}
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditingResource(resource);
                setDrawerOpenState(true);
              }}
            >
              <Edit3 aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton
              aria-label={`Delete ${resource.name}`}
              title={`Delete ${resource.name}`}
              size="sm"
              variant="ghost"
              onClick={() => setDeletingResource(resource)}
            >
              <Trash2 aria-hidden="true" className="h-3.5 w-3.5 text-danger" />
            </IconButton>
          </div>
        ),
      },
    ],
    [overlayByResourceId],
  );

  const stats = statsQuery.data;
  const listData = listQuery.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Infrastructure Resources"
        description="Manage cloud and on-premises components, recorded health statuses, tags, and monthly cost allocations."
        actions={
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setEditingResource(null);
              setDrawerOpenState(true);
            }}
          >
            <Plus aria-hidden="true" className="h-4 w-4" />
            Add Resource
          </Button>
        }
      />

      {stats
        ? (() => {
            const observedHealth =
              stats.observedHealthResources ??
              stats.healthyResources + stats.warningResources + stats.criticalResources;
            const costEstimated = stats.costEstimatedResources ?? stats.totalResources;
            const allEstimatesUnset = stats.totalResources > 0 && costEstimated === 0;
            return (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                <MetricCard
                  label="Inventory Size"
                  value={stats.totalResources}
                  sublabel={
                    stats.totalResources === 0
                      ? "No health observations available"
                      : observedHealth === 0
                        ? "No health observations available"
                        : `${observedHealth}/${stats.totalResources} observed · ${stats.healthPercentage.toFixed(0)}% healthy`
                  }
                  icon={Server}
                />
                <MetricCard
                  label="Healthy Resources"
                  value={stats.healthyResources}
                  sublabel={
                    stats.totalResources > 0 && observedHealth === 0
                      ? "No health observations yet"
                      : "Normal operating state"
                  }
                  tone="success"
                />
                <MetricCard
                  label="Unknown Health"
                  value={stats.unknownResources}
                  sublabel={
                    stats.unknownResources > 0
                      ? `${observedHealth} of ${stats.totalResources} observed`
                      : "All resources observed"
                  }
                  tone={stats.unknownResources > 0 ? "warning" : "default"}
                />
                <MetricCard
                  label="Degraded / Critical"
                  value={stats.criticalResources + stats.warningResources}
                  sublabel={`${stats.criticalResources} critical · ${stats.warningResources} warning`}
                  tone={stats.criticalResources > 0 ? "danger" : "warning"}
                />
                <MetricCard
                  label="Estimated Monthly Cost"
                  value={
                    allEstimatesUnset ? (
                      "No estimates available"
                    ) : (
                      <CurrencyDisplay amountUsd={stats.monthlyCostUsd} />
                    )
                  }
                  sublabel={
                    allEstimatesUnset ? (
                      `0 of ${stats.totalResources} resources have estimates`
                    ) : costEstimated < stats.totalResources ? (
                      <span>
                        Estimated for {costEstimated} of {stats.totalResources} resources
                      </span>
                    ) : (
                      <span>
                        Recorded allocations ·{" "}
                        <CurrencyDisplay amountUsd={stats.annualCostUsd} />
                        /yr
                      </span>
                    )
                  }
                  tone="primary"
                />
              </div>
            );
          })()
        : null}

      <FilterBar hasActiveFilters={hasActiveFilters} onReset={handleResetFilters}>
        <SearchInput
          value={queryParams.search ?? ""}
          onChange={(search) => updateParam({ search: search || undefined })}
          placeholder="Search name, region, or tag..."
          label="Search resources"
          className="w-full sm:w-64"
        />

        <Select
          aria-label="Filter by provider"
          value={queryParams.provider ?? ""}
          onChange={(event) =>
            updateParam({
              provider: (event.target.value as ResourceProvider) || undefined,
            })
          }
          className="w-full sm:w-36"
        >
          <option value="">All Providers</option>
          {RESOURCE_PROVIDERS.map((provider) => (
            <option key={provider} value={provider}>
              {formatProviderLabel(provider)}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Filter by resource type"
          value={queryParams.type ?? ""}
          onChange={(event) =>
            updateParam({ type: (event.target.value as ResourceType) || undefined })
          }
          className="w-full sm:w-40"
        >
          <option value="">All Types</option>
          {RESOURCE_TYPES.map((type) => (
            <option key={type} value={type}>
              {formatResourceTypeLabel(type)}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Filter by environment"
          value={queryParams.environment ?? ""}
          onChange={(event) =>
            updateParam({
              environment: (event.target.value as ResourceEnvironment) || undefined,
            })
          }
          className="w-full sm:w-40"
        >
          <option value="">All Environments</option>
          {RESOURCE_ENVIRONMENTS.map((environment) => (
            <option key={environment} value={environment}>
              {formatEnvironmentLabel(environment)}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Filter by health status"
          value={queryParams.status ?? ""}
          onChange={(event) =>
            updateParam({ status: (event.target.value as ResourceStatus) || undefined })
          }
          className="w-full sm:w-36"
        >
          <option value="">All Statuses</option>
          {RESOURCE_STATUSES.map((status) => (
            <option key={status} value={status}>
              {formatResourceStatusLabel(status)}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Filter by resource source"
          value={queryParams.source ?? ""}
          onChange={(event) =>
            updateParam({ source: (event.target.value as ResourceSource) || undefined })
          }
          className="w-full sm:w-36"
        >
          <option value="">All Sources</option>
          {RESOURCE_SOURCES.map((source) => (
            <option key={source} value={source}>
              {formatResourceSourceLabel(source)}
            </option>
          ))}
        </Select>
      </FilterBar>

      {(listData?.resources ?? []).some((resource) => resource.syncStatus === "STALE") ? (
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
              Stale Cloud Resources Detected
            </p>
            <p className="mt-0.5 text-foreground-secondary">
              One or more AWS-imported resources were absent during the latest complete
              cloud sync and are flagged STALE. Their recorded health, manual costs,
              dependencies, and incident history remain intact.
            </p>
          </div>
        </div>
      ) : null}

      <DataTable
        data={listData?.resources ?? []}
        columns={columns}
        getRowKey={(row) => row.id}
        isLoading={listQuery.isLoading}
        errorMessage={listQuery.isError ? getFriendlyErrorMessage(listQuery.error) : null}
        onRetry={() => void listQuery.refetch()}
        pagination={listData?.pagination}
        onPageChange={(nextPage) => updateParam({ page: String(nextPage) }, false)}
        itemLabel="resources"
        sortBy={queryParams.sortBy}
        sortOrder={queryParams.sortOrder}
        onSortChange={handleSortChange}
        caption="Infrastructure resources inventory"
        emptyState={
          <EmptyState
            icon={Server}
            title={
              hasActiveFilters
                ? "No resources match your filters"
                : "No infrastructure resources yet"
            }
            description={
              hasActiveFilters
                ? "Adjust your search query or clear filters to see more inventory resources."
                : "Register your first service, database, cache, or gateway to start mapping dependencies and investigating incidents."
            }
            action={
              hasActiveFilters ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleResetFilters}
                >
                  Reset Filters
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setEditingResource(null);
                    setDrawerOpenState(true);
                  }}
                >
                  <Plus aria-hidden="true" className="h-4 w-4" />
                  Add First Resource
                </Button>
              )
            }
          />
        }
        renderMobileCard={(resource) => {
          const simOverlay = overlayByResourceId.get(resource.id);
          return (
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link
                    to={`/resources/${resource.id}`}
                    className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-foreground hover:text-primary"
                  >
                    <ResourceTypeIcon type={resource.type} />
                    <span className="truncate">{resource.name}</span>
                  </Link>
                  <p className="mt-0.5 text-[11px] text-foreground-secondary">
                    {formatProviderLabel(resource.provider)} · {resource.region}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <div className="flex items-center gap-1">
                    <StatusBadge status={resource.status} />
                    <ResourceHealthPopover
                      resource={resource}
                      simulationState={simOverlay?.simulationState}
                    />
                  </div>
                  {resource.providerState ? (
                    <ProviderStateBadge
                      providerState={resource.providerState}
                      resourceType={resource.type}
                    />
                  ) : null}
                  {resource.source === "CLOUD_IMPORT" && resource.provider === "AWS" ? (
                    <ObservedHealthBadge
                      resourceType={resource.type}
                      monitoring={resource.monitoring}
                    />
                  ) : null}
                  {resource.syncStatus && resource.syncStatus !== "SYNCED" ? (
                    <StatusBadge status={resource.syncStatus} />
                  ) : null}
                  {simOverlay && simOverlay.simulationState !== "UNAFFECTED" ? (
                    <StatusBadge status={simOverlay.simulationState} />
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <EnvironmentBadge environment={resource.environment} />
                <CurrencyDisplay amountUsd={resource.monthlyCostUsd} suffix="/mo" />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-border-subtle pt-2">
                <Button asChild variant="outline" size="sm">
                  <Link to={`/resources/${resource.id}`}>Inspect</Link>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEditingResource(resource);
                    setDrawerOpenState(true);
                  }}
                >
                  Edit
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setDeletingResource(resource)}
                  className="text-danger"
                >
                  Delete
                </Button>
              </div>
            </div>
          );
        }}
      />

      <ResourceFormDrawer
        open={drawerOpen}
        onOpenChange={(open) => {
          setDrawerOpenState(open);
          if (!open) {
            setEditingResource(null);
            if (createFromUrl) {
              updateParam({ action: undefined }, false);
            }
          }
        }}
        resource={editingResource}
      />

      <DeleteResourceDialog
        resource={deletingResource}
        open={Boolean(deletingResource)}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingResource(null);
          }
        }}
      />

      <StartSimulationDialog
        open={Boolean(simTargetResource)}
        onOpenChange={(open) => {
          if (!open) {
            setSimTargetResource(null);
          }
        }}
        defaultResourceId={simTargetResource?.id ?? ""}
        defaultResourceName={simTargetResource?.name}
      />
    </div>
  );
}
