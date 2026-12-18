import type { TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils/cn.ts";

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement>;

export function Textarea({ className, ...props }: TextareaProps) {
  return (
    <textarea
      className={cn(
        "flex min-h-[84px] w-full rounded-lg border border-border bg-elevated px-3 py-2 text-[13px] text-foreground placeholder:text-muted transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
