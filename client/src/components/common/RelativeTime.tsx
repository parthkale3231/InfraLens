import {
  formatDateTime,
  formatExactTimestampTooltip,
  formatRelativeTime,
  type DateTimeInput,
} from "@/lib/utils/dateTime.ts";
import { cn } from "@/lib/utils/cn.ts";

export interface RelativeTimeProps {
  value: DateTimeInput;
  mode?: "relative" | "datetime";
  fallback?: string;
  className?: string;
}

export function RelativeTime({
  value,
  mode = "relative",
  fallback = "Unavailable",
  className,
}: RelativeTimeProps) {
  const tooltip = formatExactTimestampTooltip(value);
  const label =
    mode === "relative"
      ? formatRelativeTime(value, new Date(), { fallback })
      : formatDateTime(value, { fallback });

  if (!tooltip) {
    return <span className={cn("text-foreground-secondary", className)}>{label}</span>;
  }

  return (
    <time
      dateTime={tooltip}
      title={`${formatDateTime(value)} (${tooltip})`}
      className={cn("whitespace-nowrap", className)}
    >
      {label}
    </time>
  );
}
