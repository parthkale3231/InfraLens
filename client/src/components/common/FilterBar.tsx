import { RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { cn } from "@/lib/utils/cn.ts";

export interface FilterBarProps {
  children: ReactNode;
  hasActiveFilters?: boolean;
  onReset?: () => void;
  resetLabel?: string;
  trailing?: ReactNode;
  className?: string;
}

export function FilterBar({
  children,
  hasActiveFilters = false,
  onReset,
  resetLabel = "Reset filters",
  trailing,
  className,
}: FilterBarProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface p-3.5 lg:flex-row lg:items-center lg:justify-between",
        className,
      )}
    >
      <div className="flex flex-1 flex-wrap items-center gap-2.5">{children}</div>
      {(hasActiveFilters && onReset) || trailing ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {hasActiveFilters && onReset ? (
            <Button type="button" variant="ghost" size="sm" onClick={onReset}>
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
              {resetLabel}
            </Button>
          ) : null}
          {trailing}
        </div>
      ) : null}
    </div>
  );
}
