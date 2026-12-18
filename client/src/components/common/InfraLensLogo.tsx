import { cn } from "@/lib/utils/cn.ts";

export interface InfraLensLogoProps {
  collapsed?: boolean;
  className?: string;
}

export function InfraLensLogo({ collapsed = false, className }: InfraLensLogoProps) {
  return (
    <div className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg
        width="28"
        height="28"
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          width="32"
          height="32"
          rx="7"
          className="fill-surface stroke-border"
          strokeWidth="1.5"
        />
        <path
          d="M9 10.5L16 7L23 10.5M9 10.5V21.5L16 25M9 10.5L16 14M23 10.5V21.5L16 25M23 10.5L16 14M16 14V25"
          className="stroke-primary"
          strokeOpacity="0.85"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          cx="16"
          cy="14"
          r="3"
          className="fill-canvas stroke-intelligence"
          strokeWidth="1.8"
        />
        <circle cx="9" cy="10.5" r="1.8" className="fill-primary" />
        <circle cx="23" cy="10.5" r="1.8" className="fill-primary" />
        <circle cx="16" cy="25" r="1.8" className="fill-primary" />
      </svg>

      {!collapsed && (
        <div className="flex flex-col leading-none">
          <span className="text-[15px] font-semibold tracking-tight text-foreground">
            Infra<span className="text-primary">Lens</span>
          </span>
          <span className="mt-0.5 text-[10px] font-medium tracking-wider uppercase text-muted">
            Ops Console
          </span>
        </div>
      )}
    </div>
  );
}
