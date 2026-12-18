import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { ReactNode } from "react";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { Card } from "@/components/ui/Card.tsx";
import { cn } from "@/lib/utils/cn.ts";
import { TablePagination, type PaginationState } from "./TablePagination.tsx";

export interface DataTableColumn<T> {
  id: string;
  header: string;
  sortKey?: string;
  align?: "left" | "right";
  className?: string;
  headerClassName?: string;
  cell: (row: T) => ReactNode;
}

export interface DataTableProps<T> {
  data: readonly T[];
  columns: readonly DataTableColumn<T>[];
  getRowKey: (row: T) => string;
  isLoading?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
  emptyState?: ReactNode;
  pagination?: PaginationState;
  onPageChange?: (nextPage: number) => void;
  itemLabel?: string;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  onSortChange?: (sortKey: string) => void;
  onRowClick?: (row: T) => void;
  renderMobileCard?: (row: T) => ReactNode;
  caption?: string;
  className?: string;
}

export function DataTable<T>({
  data,
  columns,
  getRowKey,
  isLoading = false,
  errorMessage,
  onRetry,
  emptyState,
  pagination,
  onPageChange,
  itemLabel = "items",
  sortBy,
  sortOrder,
  onSortChange,
  onRowClick,
  renderMobileCard,
  caption,
  className,
}: DataTableProps<T>) {
  if (isLoading) {
    return (
      <Card className={cn("p-4", className)}>
        <LoadingState label={`Loading ${itemLabel}...`} rows={5} />
      </Card>
    );
  }

  if (errorMessage) {
    return (
      <ErrorState description={errorMessage} onRetry={onRetry} className={className} />
    );
  }

  if (data.length === 0 && emptyState) {
    return <>{emptyState}</>;
  }

  return (
    <Card className={cn("overflow-hidden", className)}>
      {renderMobileCard ? (
        <div className="divide-y divide-border-subtle md:hidden">
          {data.map((row) => (
            <div key={getRowKey(row)} className="p-4">
              {renderMobileCard(row)}
            </div>
          ))}
        </div>
      ) : null}

      <div
        className={cn("overflow-x-auto", renderMobileCard ? "hidden md:block" : "block")}
      >
        <table className="w-full border-collapse text-left text-[13px]">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            <tr className="border-b border-border-subtle bg-elevated/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
              {columns.map((column) => {
                const isSortable = Boolean(column.sortKey && onSortChange);
                const isActiveSort = Boolean(column.sortKey && sortBy === column.sortKey);

                return (
                  <th
                    key={column.id}
                    scope="col"
                    className={cn(
                      "whitespace-nowrap px-4 py-3",
                      column.align === "right" ? "text-right" : "text-left",
                      column.headerClassName,
                    )}
                  >
                    {isSortable && column.sortKey ? (
                      <button
                        type="button"
                        onClick={() => onSortChange?.(column.sortKey as string)}
                        className={cn(
                          "inline-flex cursor-pointer items-center gap-1 rounded hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
                          column.align === "right" ? "flex-row-reverse" : "",
                        )}
                      >
                        <span>{column.header}</span>
                        {isActiveSort ? (
                          sortOrder === "asc" ? (
                            <ArrowUp
                              aria-hidden="true"
                              className="h-3 w-3 text-primary"
                            />
                          ) : (
                            <ArrowDown
                              aria-hidden="true"
                              className="h-3 w-3 text-primary"
                            />
                          )
                        ) : (
                          <ArrowUpDown
                            aria-hidden="true"
                            className="h-3 w-3 opacity-60"
                          />
                        )}
                      </button>
                    ) : (
                      column.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {data.map((row) => (
              <tr
                key={getRowKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={cn(
                  "transition-colors hover:bg-elevated/35",
                  onRowClick ? "cursor-pointer" : undefined,
                )}
              >
                {columns.map((column) => (
                  <td
                    key={column.id}
                    className={cn(
                      "px-4 py-3 align-middle",
                      column.align === "right" ? "text-right" : "text-left",
                      column.className,
                    )}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {pagination && onPageChange ? (
        <TablePagination
          pagination={pagination}
          onPageChange={onPageChange}
          itemLabel={itemLabel}
        />
      ) : null}
    </Card>
  );
}
