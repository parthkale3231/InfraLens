import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Clock,
  Lock,
  RefreshCw,
  Server,
  Terminal,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { SectionHeader } from "@/components/common/SectionHeader.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { NAV_GROUPS } from "@/components/layout/navigation.ts";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card.tsx";
import { useApiHealthQuery } from "@/hooks/useApiHealthQuery.ts";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import {
  formatDateTime,
  formatExactTimestampTooltip,
  formatRelativeTime,
} from "@/lib/utils/dateTime.ts";

function formatUptime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;

  if (hrs > 0) {
    return `${hrs}h ${mins}m ${secs}s`;
  }

  if (mins > 0) {
    return `${mins}m ${secs}s`;
  }

  return `${secs}s`;
}

export function OverviewPage() {
  useDocumentTitle("Overview");
  const healthQuery = useApiHealthQuery();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timerId = window.setInterval(() => {
      setNow(new Date());
    }, 30_000);

    return () => {
      window.clearInterval(timerId);
    };
  }, []);

  const moduleCards = NAV_GROUPS.flatMap((group) => group.items).filter(
    (item) => item.id !== "overview" && item.id !== "settings",
  );

  const exactTimestamp = formatExactTimestampTooltip(healthQuery.data?.timestamp);
  const formattedTimestamp = formatDateTime(healthQuery.data?.timestamp);
  const relativeTimestamp = formatRelativeTime(healthQuery.data?.timestamp, now);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operations Overview"
        description="Monitor infrastructure, investigate incidents, and understand service dependencies."
      />

      <section aria-label="API connectivity status" className="space-y-3">
        {healthQuery.isPending ? (
          <LoadingState label="Checking API availability..." rows={1} />
        ) : healthQuery.isError ? (
          <ErrorState
            title="API unavailable"
            description="The InfraLens service could not be reached. Retry once the API server is running."
            onRetry={() => void healthQuery.refetch()}
          />
        ) : (
          <Card>
            <CardContent className="p-4 sm:px-5 sm:py-4">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="grid min-w-0 flex-1 grid-cols-1 gap-3.5 sm:grid-cols-3 sm:gap-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-success-border bg-success-soft text-success">
                      <Server aria-hidden="true" className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium uppercase tracking-wider text-muted">
                        API status
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant="success"
                          title="Backend HTTP API availability (independent of cloud infrastructure health)"
                        >
                          Available
                        </Badge>
                      </div>
                    </div>
                  </div>

                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-elevated text-primary">
                      <Clock aria-hidden="true" className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium uppercase tracking-wider text-muted">
                        Uptime
                      </div>
                      <div
                        className="mt-0.5 truncate font-mono text-[13px] font-medium text-foreground"
                        title="API server process runtime (separate from cloud infrastructure SLA)"
                      >
                        {formatUptime(healthQuery.data.uptime)}
                      </div>
                    </div>
                  </div>

                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-elevated text-foreground-secondary">
                      <Terminal aria-hidden="true" className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium uppercase tracking-wider text-muted">
                        Last checked
                      </div>
                      <div
                        className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[13px] font-medium text-foreground"
                        title={exactTimestamp}
                      >
                        <span className="truncate">{formattedTimestamp}</span>
                        {relativeTimestamp !== "Unavailable" && (
                          <span className="text-[11px] font-normal text-foreground-secondary">
                            ({relativeTimestamp})
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border-subtle pt-3 lg:border-t-0 lg:pt-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setDetailsOpen((prev) => !prev)}
                    aria-expanded={detailsOpen}
                    aria-controls="api-technical-details"
                    data-testid="toggle-technical-details"
                  >
                    <span>Technical details</span>
                    {detailsOpen ? (
                      <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
                    )}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    loading={healthQuery.isFetching}
                    onClick={() => void healthQuery.refetch()}
                    data-testid="refresh-health-button"
                  >
                    <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                    Refresh
                  </Button>
                </div>
              </div>

              {detailsOpen && (
                <div
                  id="api-technical-details"
                  className="mt-3 grid grid-cols-1 gap-2 rounded-lg border border-border-subtle bg-elevated/60 px-3.5 py-2.5 text-[12px] sm:grid-cols-3"
                >
                  <div className="min-w-0">
                    <span className="text-muted">Environment: </span>
                    <span className="font-mono text-foreground">
                      {healthQuery.data.environment}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-muted">Endpoint: </span>
                    <span className="font-mono text-foreground">/api/v1/health</span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-muted">ISO timestamp: </span>
                    <span className="break-all font-mono text-foreground">
                      {healthQuery.data.timestamp}
                    </span>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <div className="flex items-start gap-2.5 rounded-xl border border-border-subtle bg-surface/75 px-4 py-3 text-[13px] text-foreground-secondary">
          <Lock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <p className="min-w-0 leading-relaxed">
            <span className="font-medium text-foreground">
              Sign in required for workspace data.
            </span>{" "}
            Inventory, topology, incidents, RootLens analysis, and simulations unlock with
            an authenticated session.
          </p>
        </div>
      </section>

      <section aria-labelledby="modules-heading" className="space-y-3">
        <SectionHeader
          title="Workspace Modules"
          description="Explore each operational area across your infrastructure."
        />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {moduleCards.map((item) => {
            const Icon = item.icon;
            return (
              <Card
                key={item.id}
                className="flex flex-col justify-between transition-colors duration-150 hover:border-border-strong"
              >
                <CardHeader className="pb-2">
                  <div className="mb-1.5 flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-elevated text-primary">
                    <Icon aria-hidden="true" className="h-4 w-4" />
                  </div>
                  <CardTitle>{item.label}</CardTitle>
                  <CardDescription className="leading-relaxed">
                    {item.description}
                  </CardDescription>
                </CardHeader>
                <CardContent className="pt-2">
                  <Link
                    to={item.path}
                    className="inline-flex items-center gap-1.5 rounded-md text-[12px] font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <span>Open {item.label}</span>
                    <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                  </Link>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}
