import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/common/ThemeToggle.tsx";
import { AuthIllustration } from "./AuthIllustration.tsx";

export interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}

function BrandWordmark({ darkPanel = false }: { darkPanel?: boolean }) {
  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <svg
        width="30"
        height="30"
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          width="32"
          height="32"
          rx="7"
          fill={darkPanel ? "#111b2b" : "var(--bg-surface)"}
          stroke={darkPanel ? "#263449" : "var(--border-default)"}
          strokeWidth="1.5"
        />
        <path
          d="M9 10.5L16 7L23 10.5M9 10.5V21.5L16 25M9 10.5L16 14M23 10.5V21.5L16 25M23 10.5L16 14M16 14V25"
          stroke={darkPanel ? "#22d3ee" : "var(--accent-primary)"}
          strokeOpacity="0.88"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          cx="16"
          cy="14"
          r="3"
          fill={darkPanel ? "#080d16" : "var(--bg-canvas)"}
          stroke={darkPanel ? "#a78bfa" : "var(--accent-intelligence)"}
          strokeWidth="1.8"
        />
        <circle
          cx="9"
          cy="10.5"
          r="1.8"
          fill={darkPanel ? "#22d3ee" : "var(--accent-primary)"}
        />
        <circle
          cx="23"
          cy="10.5"
          r="1.8"
          fill={darkPanel ? "#22d3ee" : "var(--accent-primary)"}
        />
        <circle
          cx="16"
          cy="25"
          r="1.8"
          fill={darkPanel ? "#22d3ee" : "var(--accent-primary)"}
        />
      </svg>
      <div className="flex flex-col leading-none">
        <span
          className={
            darkPanel
              ? "text-[16px] font-semibold tracking-tight text-[#f1f5f9]"
              : "text-[16px] font-semibold tracking-tight text-foreground"
          }
        >
          Infra
          <span className={darkPanel ? "text-[#22d3ee]" : "text-primary"}>Lens</span>
        </span>
        <span
          className={
            darkPanel
              ? "mt-0.5 text-[10px] font-medium tracking-wider uppercase text-[#8596ad]"
              : "mt-0.5 text-[10px] font-medium tracking-wider uppercase text-muted"
          }
        >
          Ops Console
        </span>
      </div>
    </div>
  );
}

export function AuthLayout({ title, subtitle, children, footer }: AuthLayoutProps) {
  return (
    <div className="flex min-h-screen w-full flex-col bg-canvas text-foreground lg:flex-row">
      {/* Left Infrastructure Topology Panel (~55% desktop, dark midnight navy) */}
      <aside
        aria-label="InfraLens platform overview"
        className="relative hidden lg:flex lg:w-[55%] lg:flex-col lg:justify-between overflow-hidden border-r border-[#1d2a3d] bg-[#080d16] p-10 xl:p-14 text-[#f1f5f9]"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-35"
          style={{
            backgroundImage: "radial-gradient(#263449 1px, transparent 1px)",
            backgroundSize: "24px 24px",
          }}
        />

        <div className="relative z-10">
          <BrandWordmark darkPanel />
        </div>

        <div className="relative z-10 my-auto flex flex-col gap-8 py-8">
          <div className="max-w-lg space-y-3">
            <h2 className="text-[28px] leading-[1.2] font-semibold tracking-tight text-[#f1f5f9] xl:text-[32px]">
              Understand your infrastructure.
              <br />
              Investigate failures faster.
            </h2>
            <p className="text-[14px] leading-relaxed text-[#94a3b8]">
              Map service dependencies, investigate incidents, and simulate infrastructure
              failures from one workspace.
            </p>
          </div>

          <AuthIllustration />
        </div>

        <div className="relative z-10 flex items-center gap-4 text-[12px] text-[#8596ad]">
          <span>Cookie-backed workspace sessions</span>
          <span aria-hidden="true">•</span>
          <span>Strict user-owned infrastructure boundaries</span>
        </div>
      </aside>

      {/* Right Authentication Form Panel (~45% desktop, full width mobile) */}
      <main className="flex min-h-screen w-full flex-col justify-between bg-canvas px-4 py-6 sm:px-8 lg:w-[45%] lg:px-12 lg:py-8">
        <div className="flex items-center justify-between">
          <div className="lg:hidden">
            <BrandWordmark />
          </div>
          <div className="ml-auto">
            <ThemeToggle />
          </div>
        </div>

        <div className="mx-auto my-auto w-full max-w-[420px] py-8">
          <div className="mb-6 space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {title}
            </h1>
            <p className="text-[13px] leading-relaxed text-foreground-secondary">
              {subtitle}
            </p>
          </div>

          {children}

          {footer && (
            <div className="mt-6 border-t border-border-subtle pt-5 text-center text-[13px] text-foreground-secondary">
              {footer}
            </div>
          )}
        </div>

        <div className="text-center text-[11px] text-muted lg:text-left">
          InfraLens Operations Console
        </div>
      </main>
    </div>
  );
}
