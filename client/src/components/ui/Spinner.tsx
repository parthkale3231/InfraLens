import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils/cn.ts";

export interface SpinnerProps {
  size?: "sm" | "md" | "lg";
  className?: string;
  label?: string;
  decorative?: boolean;
}

const SPINNER_SIZES = {
  sm: "h-3.5 w-3.5",
  md: "h-5 w-5",
  lg: "h-7 w-7",
} as const;

export function Spinner({
  size = "md",
  className,
  label = "Loading",
  decorative = false,
}: SpinnerProps) {
  return (
    <span
      role={decorative ? undefined : "status"}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : label}
      className="inline-flex items-center"
    >
      <Loader2
        aria-hidden="true"
        className={cn("animate-spin text-primary", SPINNER_SIZES[size], className)}
      />
    </span>
  );
}
