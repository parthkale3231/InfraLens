import type { ReactNode } from "react";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card.tsx";
import { cn } from "@/lib/utils/cn.ts";

export interface ChartCardProps {
  title: string;
  description?: string;
  action?: ReactNode;
  isLoading?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
  isEmpty?: boolean;
  emptyState?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}

export function ChartCard({
  title,
  description,
  action,
  isLoading = false,
  errorMessage,
  onRetry,
  isEmpty = false,
  emptyState,
  children,
  className,
  bodyClassName,
}: ChartCardProps) {
  return (
    <Card className={cn("flex flex-col", className)}>
      <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
        <div className="min-w-0">
          <CardTitle>{title}</CardTitle>
          {description ? (
            <CardDescription className="mt-1">{description}</CardDescription>
          ) : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </CardHeader>
      <CardContent className={cn("flex-1", bodyClassName)}>
        {isLoading ? (
          <LoadingState label={`Loading ${title.toLowerCase()}...`} rows={3} />
        ) : errorMessage ? (
          <ErrorState description={errorMessage} onRetry={onRetry} />
        ) : isEmpty && emptyState ? (
          emptyState
        ) : (
          children
        )}
      </CardContent>
    </Card>
  );
}
