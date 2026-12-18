import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button.tsx";
import { cn } from "@/lib/utils/cn.ts";

export interface ErrorStateProps {
  title?: string;
  description: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

export function ErrorState({
  title = "Unable to load data",
  description,
  onRetry,
  retryLabel = "Retry",
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-danger-border bg-danger-soft/40 px-6 py-10 text-center",
        className,
      )}
    >
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-danger-border bg-surface text-danger">
        <AlertCircle aria-hidden="true" className="h-5 w-5" />
      </div>
      <h2 className="text-[15px] font-semibold text-foreground">{title}</h2>
      <p className="mt-1.5 max-w-md text-[13px] text-foreground-secondary">
        {description}
      </p>
      {onRetry && (
        <div className="mt-4">
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
            {retryLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
