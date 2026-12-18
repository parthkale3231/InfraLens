import * as Popover from "@radix-ui/react-popover";
import type {
  ResourceEnvironment,
  ResourceStatus,
  ResourceType,
} from "@infralens/shared";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { ResourceTypeIcon } from "@/components/common/ResourceTypeIcon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Input } from "@/components/ui/Input.tsx";
import { Spinner } from "@/components/ui/Spinner.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import { useResourcesListQuery } from "@/features/resources/hooks/useResources.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { cn } from "@/lib/utils/cn.ts";
import { formatEnvironmentLabel, formatProviderLabel } from "@/lib/utils/formatters.ts";

export interface ResourceSelectionOption {
  id: string;
  name: string;
  environment?: ResourceEnvironment;
  type?: ResourceType;
  status?: ResourceStatus;
}

export interface ResourceSelectorProps {
  value: string;
  onChange: (resourceId: string, option?: ResourceSelectionOption) => void;
  selectedLabelFallback?: string;
  environment?: ResourceEnvironment;
  excludeIds?: readonly string[];
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  ariaLabel?: string;
  className?: string;
}

export function ResourceSelector({
  value,
  onChange,
  selectedLabelFallback,
  environment,
  excludeIds = [],
  placeholder = "Select infrastructure resource...",
  disabled = false,
  id,
  ariaLabel = "Select infrastructure resource",
  className,
}: ResourceSelectorProps) {
  const [open, setOpen] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const query = useResourcesListQuery(
    {
      page,
      limit: 12,
      ...(debouncedSearch ? { search: debouncedSearch } : {}),
      ...(environment ? { environment } : {}),
      sortBy: "name",
      sortOrder: "asc",
    },
    open || Boolean(value),
  );

  const excludeSet = new Set(excludeIds);
  const visibleResources = (query.data?.resources ?? []).filter(
    (item) => !excludeSet.has(item.id),
  );

  const matched = query.data?.resources.find((item) => item.id === value);
  const triggerLabel =
    matched?.name ?? selectedLabelFallback ?? (value ? value : placeholder);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          className={cn(
            "flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3 py-1.5 text-left text-[13px] transition-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50",
            value ? "text-foreground" : "text-muted",
            className,
          )}
        >
          <span className="min-w-0 truncate">{triggerLabel}</span>
          <ChevronDown
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-foreground-secondary"
          />
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-50 w-[min(92vw,26rem)] rounded-xl border border-border bg-surface p-2 text-foreground shadow-2xl focus:outline-none"
        >
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
            />
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search resources by name or region..."
              aria-label="Search resources"
              className="h-8 pl-8 text-[12px]"
            />
          </div>

          <div className="mt-2 max-h-64 overflow-y-auto">
            {query.isLoading ? (
              <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-foreground-secondary">
                <Spinner size="sm" />
                <span>Loading resources...</span>
              </div>
            ) : query.isError ? (
              <p className="px-2 py-4 text-center text-[12px] text-danger">
                {getFriendlyErrorMessage(query.error)}
              </p>
            ) : visibleResources.length === 0 ? (
              <p className="px-2 py-5 text-center text-[12px] text-foreground-secondary">
                No matching resources found.
              </p>
            ) : (
              <ul role="listbox" aria-label={ariaLabel} className="space-y-1">
                {visibleResources.map((resource) => {
                  const selected = resource.id === value;
                  return (
                    <li key={resource.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          onChange(resource.id, {
                            id: resource.id,
                            name: resource.name,
                            environment: resource.environment,
                            type: resource.type,
                            status: resource.status,
                          });
                          setOpen(false);
                        }}
                        className={cn(
                          "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-elevated",
                          selected ? "bg-primary-soft/60" : undefined,
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <ResourceTypeIcon type={resource.type} />
                            <span className="truncate text-[13px] font-medium text-foreground">
                              {resource.name}
                            </span>
                            {selected ? (
                              <Check
                                aria-hidden="true"
                                className="h-3.5 w-3.5 shrink-0 text-primary"
                              />
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-foreground-secondary">
                            {formatProviderLabel(resource.provider)} ·{" "}
                            {formatEnvironmentLabel(resource.environment)} ·{" "}
                            {resource.region}
                          </p>
                        </div>
                        <StatusBadge status={resource.status} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {query.data && query.data.pagination.totalPages > 1 ? (
            <div className="mt-2 flex items-center justify-between border-t border-border-subtle pt-2 text-[11px] text-foreground-secondary">
              <span className="tabular-nums">
                Page {query.data.pagination.page} of {query.data.pagination.totalPages}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!query.data.pagination.hasPreviousPage}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                  className="h-7 px-2"
                >
                  <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />
                  Prev
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!query.data.pagination.hasNextPage}
                  onClick={() => setPage((prev) => prev + 1)}
                  className="h-7 px-2"
                >
                  Next
                  <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
