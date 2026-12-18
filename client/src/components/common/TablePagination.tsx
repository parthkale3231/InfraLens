import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/Button.tsx";
import { cn } from "@/lib/utils/cn.ts";

export interface PaginationState {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface TablePaginationProps {
  pagination: PaginationState;
  onPageChange: (nextPage: number) => void;
  itemLabel?: string;
  className?: string;
}

export function TablePagination({
  pagination,
  onPageChange,
  itemLabel = "items",
  className,
}: TablePaginationProps) {
  const { page, limit, total, totalPages, hasNextPage, hasPreviousPage } = pagination;
  const start = total === 0 ? 0 : (page - 1) * limit + 1;
  const end = Math.min(total, page * limit);

  return (
    <div
      className={cn(
        "flex flex-col gap-3 border-t border-border-subtle px-4 py-3 text-[12px] text-foreground-secondary sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <p className="tabular-nums">
        Showing <span className="font-medium text-foreground">{start}</span>–
        <span className="font-medium text-foreground">{end}</span> of{" "}
        <span className="font-medium text-foreground">{total}</span> {itemLabel}
      </p>

      <div className="flex items-center gap-2">
        <span className="mr-1 text-[12px] tabular-nums">
          Page {page} of {Math.max(1, totalPages)}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasPreviousPage}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />
          Previous
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasNextPage}
          onClick={() => onPageChange(page + 1)}
        >
          Next
          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
