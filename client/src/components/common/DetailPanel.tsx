import type { ReactNode } from "react";
import { cn } from "@/lib/utils/cn.ts";

export interface DetailItem {
  label: string;
  value: ReactNode;
  mono?: boolean;
  fullWidth?: boolean;
}

export interface DetailPanelProps {
  items: readonly DetailItem[];
  columns?: 2 | 3;
  className?: string;
}

export function DetailPanel({ items, columns = 2, className }: DetailPanelProps) {
  return (
    <dl
      className={cn(
        "grid gap-3.5",
        columns === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2",
        className,
      )}
    >
      {items.map((item) => (
        <div
          key={item.label}
          className={cn(
            "min-w-0 rounded-lg border border-border-subtle bg-elevated/40 px-3.5 py-2.5",
            item.fullWidth ? "sm:col-span-full" : undefined,
          )}
        >
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            {item.label}
          </dt>
          <dd
            className={cn(
              "mt-1 break-words text-[13px] text-foreground",
              item.mono ? "font-mono text-[12px]" : undefined,
            )}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
