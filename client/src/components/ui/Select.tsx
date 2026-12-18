import type { SelectHTMLAttributes } from "react";
import { cn } from "@/lib/utils/cn.ts";

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement>;

export function Select({ className, children, ...props }: SelectProps) {
  return (
    <select
      className={cn(
        "flex h-9 w-full rounded-lg border border-border bg-elevated px-3 py-1.5 text-[13px] text-foreground transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}
