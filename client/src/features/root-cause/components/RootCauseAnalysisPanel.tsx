import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Compass,
  Info,
  Network,
  Radar,
  ShieldAlert,
} from "lucide-react";
import { Link } from "react-router-dom";
import { EnvironmentBadge } from "@/components/common/EnvironmentBadge.tsx";
import { MetricCard } from "@/components/common/MetricCard.tsx";
import { ProviderBadge } from "@/components/common/ProviderBadge.tsx";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { ResourceTypeIcon } from "@/components/common/ResourceTypeIcon.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import type { SimulationOverlayResourceDto } from "@/features/simulations/types/simulation.ts";
import { formatRootCauseStatusLabel } from "@/lib/utils/formatters.ts";
import type {
  IncidentRootCauseContextDto,
  RootCauseAnalysisResult,
  RootCauseCandidateDto,
} from "../types/rootCause.ts";

export interface RootCauseAnalysisPanelProps {
  analysis: RootCauseAnalysisResult | null;
  incidentContext?: IncidentRootCauseContextDto;
  analysisStatusOverride?: string;
  extraLimitations?: readonly string[];
  simulationId?: string;
  impactedOverlayResources?: readonly SimulationOverlayResourceDto[];
}

function CandidateCard({
  candidate,
  rank,
  isPrimary,
}: {
  candidate: RootCauseCandidateDto;
  rank: number;
  isPrimary: boolean;
}) {
  return (
    <Card
      data-testid={isPrimary ? "rca-primary-candidate" : `rca-candidate-${rank}`}
      aria-label={
        isPrimary
          ? `Primary suspect ${candidate.name}`
          : `Candidate ${rank} ${candidate.name}`
      }
      className={
        isPrimary
          ? "border-intelligence/45 bg-intelligence-soft/15"
          : "border-border-subtle bg-surface"
      }
    >
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={isPrimary ? "intelligence" : "neutral"}>
                {isPrimary ? `Primary Suspect #${rank}` : `Candidate #${rank}`}
              </Badge>
              <Badge
                variant={
                  candidate.investigationPriority === "HIGH" ? "danger" : "warning"
                }
              >
                {candidate.investigationPriority} Priority
              </Badge>
              <Badge variant="neutral">
                {candidate.relationship === "DIRECT"
                  ? "Direct Dependency (1 hop)"
                  : `Indirect Dependency (${candidate.distance} hops)`}
              </Badge>
              {candidate.evidenceOrigin === "SIMULATED_FAILURE" ? (
                <Badge variant="warning">Simulated Failure State</Badge>
              ) : (
                <Badge variant="neutral">Recorded Health State</Badge>
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <ResourceTypeIcon type={candidate.type} />
              <Link
                to={`/resources/${candidate.resourceId}`}
                className="text-[16px] font-semibold text-foreground hover:text-primary"
              >
                {candidate.name}
              </Link>
              <StatusBadge status={candidate.status} />
              <ProviderBadge provider={candidate.provider} />
              <EnvironmentBadge environment={candidate.environment} />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Button asChild variant="outline" size="sm" className="h-7 text-xs">
              <Link to={`/resources/${candidate.resourceId}`}>Inspect Resource</Link>
            </Button>
            <Button asChild variant="outline" size="sm" className="h-7 text-xs">
              <Link to={`/topology?resourceId=${candidate.resourceId}`}>
                <Network aria-hidden="true" className="h-3 w-3" />
                Topology
              </Link>
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="rounded-lg border border-border-subtle bg-elevated/45 px-3 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Shortest Dependency Path
          </p>
          <nav
            aria-label="Shortest dependency path"
            data-testid="rca-shortest-path"
            className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px]"
          >
            {candidate.dependencyPath.map((hop, idx) => (
              <span key={`${hop.id}-${idx}`} className="inline-flex items-center gap-1.5">
                <Link
                  to={`/resources/${hop.id}`}
                  className="rounded border border-border-subtle bg-surface px-2 py-0.5 font-medium text-foreground hover:border-primary hover:text-primary"
                >
                  {hop.name}
                </Link>
                {idx < candidate.dependencyPath.length - 1 ? (
                  <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
                ) : null}
              </span>
            ))}
          </nav>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Observed Dependency Evidence
            </p>
            <ul
              data-testid="rca-candidate-evidence"
              className="mt-1.5 space-y-1.5 text-[12px] text-foreground"
            >
              {candidate.evidence.map((line, index) => (
                <li key={index} className="flex items-start gap-2">
                  <ShieldAlert
                    aria-hidden="true"
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning"
                  />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Suggested Verification Steps
            </p>
            <ul className="mt-1.5 space-y-1.5 text-[12px] text-foreground-secondary">
              {candidate.recommendations.map((step, index) => (
                <li key={index} className="flex items-start gap-2">
                  <Compass
                    aria-hidden="true"
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
                  />
                  <span>{step}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function RootCauseAnalysisPanel({
  analysis,
  incidentContext,
  analysisStatusOverride,
  extraLimitations = [],
  simulationId,
  impactedOverlayResources = [],
}: RootCauseAnalysisPanelProps) {
  const effectiveStatus =
    analysisStatusOverride ?? analysis?.analysisStatus ?? "INSUFFICIENT_EVIDENCE";

  const combinedLimitations = [
    ...extraLimitations,
    ...(analysis?.evidenceLimitations ?? []),
  ].filter((item, index, arr) => arr.indexOf(item) === index);

  return (
    <div className="space-y-5">
      {incidentContext ? (
        <Card className="border-primary/30 bg-primary-soft/20">
          <CardContent className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-[13px]">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/incidents/${incidentContext.id}`}
                  className="font-mono font-semibold text-primary underline underline-offset-2"
                >
                  {incidentContext.incidentNumber}
                </Link>
                <StatusBadge status={incidentContext.severity} />
                <StatusBadge status={incidentContext.status} />
                <Badge variant="neutral">Scope: Current Infrastructure State</Badge>
              </div>
              <p className="mt-1 text-foreground-secondary">
                Origin snapshot:{" "}
                <strong className="text-foreground">
                  {incidentContext.originResourceSnapshot.name}
                </strong>{" "}
                · Incident opened{" "}
                <RelativeTime
                  value={incidentContext.snapshotCapturedAt}
                  mode="datetime"
                />
              </p>
            </div>
            <Button asChild variant="outline" size="sm" className="shrink-0">
              <Link to={`/incidents/${incidentContext.id}`}>Back to Incident</Link>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {!analysis ? (
        <Card className="border-warning-border bg-warning-soft/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-warning">
              <AlertTriangle aria-hidden="true" className="h-5 w-5" />
              {effectiveStatus === "ORIGIN_RESOURCE_DELETED"
                ? "Origin Resource Deleted from Inventory"
                : "Root Cause Analysis Unavailable"}
            </CardTitle>
            <CardDescription>
              Live forward dependency traversal cannot execute because the origin resource
              is no longer present in current inventory.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {combinedLimitations.length > 0 ? (
              <ul className="space-y-1.5 text-[13px] text-foreground">
                {combinedLimitations.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <Info
                      aria-hidden="true"
                      className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <>
          <Card data-testid="rca-analysis-summary">
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="intelligence">
                    <Radar aria-hidden="true" className="h-3 w-3" />
                    Deterministic Rule-Based Traversal
                  </Badge>
                  {simulationId ? (
                    <Badge variant="warning">Simulated Infrastructure Overlay</Badge>
                  ) : (
                    <Badge variant="neutral">Recorded Resource Health</Badge>
                  )}
                  <Badge
                    variant={
                      analysis.analysisStatus === "CANDIDATES_FOUND"
                        ? "warning"
                        : analysis.analysisStatus === "NO_UNHEALTHY_DEPENDENCIES"
                          ? "success"
                          : "neutral"
                    }
                  >
                    {formatRootCauseStatusLabel(analysis.analysisStatus)}
                  </Badge>
                </div>
                <p
                  data-testid="rca-investigating-target"
                  className="text-[12px] text-foreground-secondary"
                >
                  Investigating:{" "}
                  <Link
                    to={`/resources/${analysis.origin.id}`}
                    className="font-semibold text-foreground underline underline-offset-2 hover:text-primary"
                  >
                    {analysis.origin.name}
                  </Link>{" "}
                  <span className="ml-1 inline-flex items-center gap-1">
                    (Recorded health: <StatusBadge status={analysis.origin.status} />)
                  </span>{" "}
                  · Evaluated <RelativeTime value={analysis.analyzedAt} mode="datetime" />
                </p>
              </div>
              <div className="flex flex-col items-start gap-1.5 sm:items-end">
                <p className="text-[11px] text-foreground-secondary sm:max-w-xs sm:text-right">
                  Candidate rankings identify plausible dependency-chain failure sources
                  for investigation; they do not guarantee confirmed causality.
                </p>
                {simulationId ? (
                  <Link
                    to={`/root-cause?mode=resource&resourceId=${analysis.origin.id}`}
                    className="text-[11px] font-medium text-primary underline underline-offset-2"
                  >
                    Compare against recorded health analysis
                  </Link>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <MetricCard
              label="Reachable Dependencies"
              value={analysis.summary.reachableDependencies}
              tone="primary"
            />
            <MetricCard
              label="Plausible Candidates"
              value={analysis.summary.totalCandidates}
              tone={analysis.summary.totalCandidates > 0 ? "intelligence" : "default"}
            />
            <MetricCard
              label="Critical Status"
              value={analysis.summary.criticalDependencies}
              tone={analysis.summary.criticalDependencies > 0 ? "danger" : "default"}
            />
            <MetricCard
              label="Warning Status"
              value={analysis.summary.warningDependencies}
              tone={analysis.summary.warningDependencies > 0 ? "warning" : "default"}
            />
            <MetricCard
              label="Healthy Status"
              value={analysis.summary.healthyDependencies}
              tone="success"
            />
            <MetricCard
              label="Unknown Status"
              value={analysis.summary.unknownDependencies}
              tone="default"
            />
          </div>

          {analysis.candidates.length === 0 ? (
            <Card data-testid="rca-empty-candidates">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  {analysis.analysisStatus === "NO_UNHEALTHY_DEPENDENCIES" ? (
                    <CheckCircle2 aria-hidden="true" className="h-5 w-5 text-success" />
                  ) : (
                    <AlertCircle aria-hidden="true" className="h-5 w-5 text-warning" />
                  )}
                  {formatRootCauseStatusLabel(analysis.analysisStatus)}
                </CardTitle>
                <CardDescription>
                  {analysis.analysisStatus === "NO_DEPENDENCIES"
                    ? `${analysis.origin.name} has no outgoing dependencies. RootLens inspects downstream dependencies that a component depends on.`
                    : analysis.analysisStatus === "NO_UNHEALTHY_DEPENDENCIES"
                      ? `All ${analysis.summary.reachableDependencies} reachable dependencies report HEALTHY status along dependency paths from ${analysis.origin.name}.`
                      : `No CRITICAL or WARNING dependencies were identified along dependency paths from ${analysis.origin.name}.`}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {simulationId &&
                analysis.analysisStatus === "NO_DEPENDENCIES" &&
                impactedOverlayResources.length > 0 ? (
                  <div className="rounded-lg border border-warning-border bg-warning-soft/35 p-3.5 text-[12px]">
                    <p className="font-semibold text-foreground">
                      Trace from an impacted dependent service instead
                    </p>
                    <p className="mt-1 text-foreground-secondary">
                      The simulated origin has no dependencies of its own. Pick an
                      impacted service below to trace its dependency path back to{" "}
                      <strong>{analysis.origin.name}</strong>:
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {impactedOverlayResources.map((item) => (
                        <Button
                          key={item.resourceId}
                          asChild
                          variant="outline"
                          size="sm"
                          className="h-7 bg-surface text-xs"
                        >
                          <Link
                            to={`/root-cause?mode=simulation&simulationId=${simulationId}&resourceId=${item.resourceId}`}
                          >
                            Investigate {item.name}
                            {item.dependencyDistance !== null
                              ? ` (${item.dependencyDistance} hop${item.dependencyDistance === 1 ? "" : "s"})`
                              : ""}
                          </Link>
                        </Button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {analysis.originRecommendations.length > 0 ? (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Origin Resource Investigation Checks
                    </p>
                    <ul className="mt-2 space-y-1.5 text-[13px] text-foreground">
                      {analysis.originRecommendations.map((rec, index) => (
                        <li key={index} className="flex items-start gap-2">
                          <Compass
                            aria-hidden="true"
                            className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                          />
                          <span>{rec}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : (
            <section aria-label="Ranked root cause candidates" className="space-y-4">
              {analysis.candidates.map((candidate, index) => (
                <CandidateCard
                  key={candidate.resourceId}
                  candidate={candidate}
                  rank={index + 1}
                  isPrimary={index === 0}
                />
              ))}
            </section>
          )}

          {analysis.candidates.length > 0 && analysis.originRecommendations.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Origin Checks ({analysis.origin.name})</CardTitle>
                <CardDescription>
                  Supplementary checks directly on the investigated resource.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-1.5 text-[13px] text-foreground-secondary">
                  {analysis.originRecommendations.map((rec, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <Compass
                        aria-hidden="true"
                        className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                      />
                      <span>{rec}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}

          {analysis.monitoringEvidence && analysis.monitoringEvidence.length > 0 ? (
            <Card data-testid="rca-monitoring-evidence">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-[14px]">
                  <Activity aria-hidden="true" className="h-4 w-4 text-primary" />
                  CloudWatch Monitoring Evidence (Supplementary, Non-Causal)
                </CardTitle>
                <CardDescription>
                  Fresh cached CloudWatch observations along this dependency subgraph.
                  Monitoring signals supplement recorded-health analysis without claiming
                  confirmed causality.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {analysis.monitoringEvidence.map((obs) => (
                  <div
                    key={obs.resourceId}
                    className="rounded-lg border border-border-subtle bg-elevated/40 p-3 text-[12px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/resources/${obs.resourceId}`}
                          className="font-semibold text-foreground hover:text-primary"
                        >
                          {obs.resourceName}
                        </Link>
                        <Badge variant="neutral">{obs.region}</Badge>
                        <StatusBadge status={obs.observedStatus} />
                      </div>
                      <span className="text-[11px] text-foreground-secondary">
                        Path: {obs.dependencyPath.map((hop) => hop.name).join(" -> ")}
                      </span>
                    </div>
                    <ul className="mt-2 space-y-1">
                      {obs.evaluations.map((ev) => (
                        <li
                          key={`${obs.resourceId}-${ev.metric}`}
                          className="text-foreground-secondary"
                        >
                          <strong className="text-foreground">{ev.metric}:</strong>{" "}
                          {ev.observedValue}
                          {ev.unit} (threshold {ev.thresholdOperator} {ev.threshold}
                          {ev.unit}) — {ev.summary}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </>
      )}

      {combinedLimitations.length > 0 ? (
        <Card className="border-border bg-elevated/35">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-[14px]">
              <Info aria-hidden="true" className="h-4 w-4 text-primary" />
              Evidence Scope &amp; Limitations
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1.5 text-[12px] text-foreground-secondary">
              {combinedLimitations.map((note, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span aria-hidden="true">•</span>
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
