import type { LabelHTMLAttributes } from "react";
import { cn } from "@/lib/utils/cn.ts";

export type LabelProps = LabelHTMLAttributes<HTMLLabelElement>;

export function Label({ className, ...props }: LabelProps) {
  return (
    <label
      className={cn(
        "text-[12px] font-medium text-foreground-secondary leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
        className,
      )}
      {...props}
    />
  );
}
