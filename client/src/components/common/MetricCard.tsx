import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Card } from "@/components/ui/Card.tsx";
import { cn } from "@/lib/utils/cn.ts";

export type MetricCardTone =
  "default" | "primary" | "success" | "warning" | "danger" | "intelligence";

const TONE_ICON_STYLES: Readonly<Record<MetricCardTone, string>> = {
  default: "border-border-subtle bg-elevated text-foreground-secondary",
  primary: "border-primary/30 bg-primary-soft text-primary",
  success: "border-success-border bg-success-soft text-success",
  warning: "border-warning-border bg-warning-soft text-warning",
  danger: "border-danger-border bg-danger-soft text-danger",
  intelligence: "border-intelligence/35 bg-intelligence-soft text-intelligence",
};

export interface MetricCardProps {
  label: string;
  value: ReactNode;
  sublabel?: ReactNode;
  icon?: LucideIcon;
  tone?: MetricCardTone;
  to?: string;
  onClick?: () => void;
  className?: string;
}

export function MetricCard({
  label,
  value,
  sublabel,
  icon: Icon,
  tone = "default",
  to,
  onClick,
  className,
}: MetricCardProps) {
  const content = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
          {label}
        </p>
        <div className="mt-1.5 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
          {value}
        </div>
        {sublabel ? (
          <div className="mt-1 text-[12px] text-foreground-secondary">{sublabel}</div>
        ) : null}
      </div>
      {Icon ? (
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border",
            TONE_ICON_STYLES[tone],
          )}
        >
          <Icon aria-hidden="true" className="h-4 w-4" />
        </span>
      ) : null}
    </div>
  );

  if (to) {
    return (
      <Link
        to={to}
        className={cn(
          "block rounded-xl border border-border-subtle bg-surface p-4 transition-colors hover:border-border-strong hover:bg-elevated/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          className,
        )}
      >
        {content}
      </Link>
    );
  }

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "w-full cursor-pointer rounded-xl border border-border-subtle bg-surface p-4 text-left transition-colors hover:border-border-strong hover:bg-elevated/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          className,
        )}
      >
        {content}
      </button>
    );
  }

  return <Card className={cn("p-4", className)}>{content}</Card>;
}
