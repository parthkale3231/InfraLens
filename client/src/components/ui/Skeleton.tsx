import { cn } from "@/lib/utils/cn.ts";

export interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-elevated", className)}
    />
  );
}
