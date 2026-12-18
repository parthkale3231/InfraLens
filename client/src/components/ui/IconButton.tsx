import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils/cn.ts";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  "aria-label": string;
  variant?: "ghost" | "outline" | "secondary";
  size?: "sm" | "md";
}

const ICON_BTN_VARIANTS = {
  ghost:
    "bg-transparent text-foreground-secondary hover:bg-elevated hover:text-foreground border border-transparent",
  outline:
    "bg-surface text-foreground-secondary hover:bg-elevated hover:text-foreground border border-border",
  secondary:
    "bg-secondary text-secondary-foreground hover:bg-elevated border border-border-subtle",
} as const;

const ICON_BTN_SIZES = {
  sm: "h-8 w-8",
  md: "h-9 w-9",
} as const;

export function IconButton({
  variant = "ghost",
  size = "md",
  className,
  type = "button",
  children,
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex items-center justify-center rounded-lg transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
        ICON_BTN_VARIANTS[variant],
        ICON_BTN_SIZES[size],
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
