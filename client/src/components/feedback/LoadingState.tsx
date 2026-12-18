import { Skeleton } from "@/components/ui/Skeleton.tsx";
import { Spinner } from "@/components/ui/Spinner.tsx";
import { cn } from "@/lib/utils/cn.ts";

export interface LoadingStateProps {
  label?: string;
  rows?: number;
  className?: string;
}

export function LoadingState({
  label = "Loading workspace...",
  rows = 3,
  className,
}: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-label={label}
      className={cn("rounded-xl border border-border-subtle bg-surface p-5", className)}
    >
      <div className="mb-4 flex items-center gap-2.5 text-[13px] text-foreground-secondary">
        <Spinner size="sm" decorative />
        <span>{label}</span>
      </div>
      <div className="space-y-2.5">
        {Array.from({ length: rows }, (_, idx) => (
          <Skeleton
            key={idx}
            className={cn("h-4", idx === rows - 1 ? "w-2/3" : "w-full")}
          />
        ))}
      </div>
    </div>
  );
}
