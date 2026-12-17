import {
  MAX_ROOT_CAUSE_CANDIDATES,
  ROOT_CAUSE_ANALYSIS_METHOD,
  ROOT_CAUSE_EVIDENCE_SOURCE,
  ROOT_CAUSE_SIMULATED_EVIDENCE_SOURCE,
  type CandidateEvidenceOrigin,
  type DependencyRelationship,
  type InvestigationPriority,
  type ResourceEnvironment,
  type ResourceProvider,
  type ResourceStatus,
  type ResourceType,
  type RootCauseAnalysisStatus,
  type RootCauseEvidenceSource,
} from "@infralens/shared";
import { buildForwardAdjacencyList, type GraphEdge } from "./dependencyGraph.js";
import { getInvestigationRecommendations } from "./investigationRecommendations.js";

export interface RootCauseGraphNode {
  id: string;
  name: string;
  type: ResourceType;
  provider: ResourceProvider;
  environment: ResourceEnvironment;
  status: ResourceStatus;
  region: string;
}

export interface RootCausePathNode {
  id: string;
  name: string;
}

export interface RootCauseCandidate {
  resourceId: string;
  name: string;
  type: ResourceType;
  provider: ResourceProvider;
  environment: ResourceEnvironment;
  region: string;
  status: Extract<ResourceStatus, "CRITICAL" | "WARNING">;
  evidenceOrigin: CandidateEvidenceOrigin;
  distance: number;
  relationship: DependencyRelationship;
  investigationPriority: InvestigationPriority;
  dependencyPath: RootCausePathNode[];
  evidence: string[];
  recommendations: string[];
}

export interface RootCauseSummary {
  reachableDependencies: number;
  criticalDependencies: number;
  warningDependencies: number;
  healthyDependencies: number;
  unknownDependencies: number;
  totalCandidates: number;
}

export interface RootCauseAnalysisResult {
  analysisMethod: typeof ROOT_CAUSE_ANALYSIS_METHOD;
  analysisStatus: RootCauseAnalysisStatus;
  analyzedAt: string;
  evidenceSource: RootCauseEvidenceSource;
  origin: RootCauseGraphNode;
  summary: RootCauseSummary;
  primaryCandidate: RootCauseCandidate | null;
  candidates: RootCauseCandidate[];
  evidenceLimitations: string[];
  originRecommendations: string[];
}

export interface DiscoveredDependency {
  node: RootCauseGraphNode;
  distance: number;
}

export interface DiscoveryResult {
  reachable: DiscoveredDependency[];
  predecessors: Map<string, string>;
}

export interface SimulatedFailureInjection {
  targetResourceId: string;
  simulationId: string;
}

export interface RootCauseAnalysisOptions {
  maxCandidates?: number;
  analyzedAt?: string;
  simulatedFailure?: SimulatedFailureInjection;
}

const STATUS_SEVERITY_RANK: Readonly<Record<"CRITICAL" | "WARNING", number>> = {
  CRITICAL: 0,
  WARNING: 1,
};

function compareNodesDeterministically(
  a: RootCauseGraphNode,
  b: RootCauseGraphNode,
): number {
  return (
    a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id)
  );
}

/**
 * Component 1: Iterative forward BFS candidate discovery (`source -> target`).
 *
 * - Traverses outgoing dependency relationships using an indexed queue (`O(V + E)`),
 *   marking nodes visited when enqueued so cycles, self-loops, and diamond graphs
 *   terminate safely without duplicates.
 * - Enforces same-environment boundaries and skips dangling targets without
 *   traversing past missing resources.
 * - Sorts outgoing neighbors deterministically before enqueuing so equal-length
 *   shortest paths yield deterministic predecessors.
 */
export function discoverReachableDependencies(
  nodesById: ReadonlyMap<string, RootCauseGraphNode>,
  forwardAdjacency: ReadonlyMap<string, readonly string[]>,
  origin: RootCauseGraphNode,
): DiscoveryResult {
  const visited = new Set<string>([origin.id]);
  const predecessors = new Map<string, string>();
  const queue: Array<{ id: string; distance: number }> = [{ id: origin.id, distance: 0 }];
  let head = 0;

  const reachable: DiscoveredDependency[] = [];

  while (head < queue.length) {
    const current = queue[head++];
    if (!current) {
      continue;
    }

    const neighborIds = forwardAdjacency.get(current.id);
    if (!neighborIds || neighborIds.length === 0) {
      continue;
    }

    const validNeighbors: RootCauseGraphNode[] = [];
    for (const neighborId of neighborIds) {
      if (visited.has(neighborId)) {
        continue;
      }

      const neighborNode = nodesById.get(neighborId);
      if (!neighborNode || neighborNode.environment !== origin.environment) {
        continue;
      }

      validNeighbors.push(neighborNode);
    }

    validNeighbors.sort(compareNodesDeterministically);

    for (const neighborNode of validNeighbors) {
      if (visited.has(neighborNode.id)) {
        continue;
      }

      visited.add(neighborNode.id);
      predecessors.set(neighborNode.id, current.id);

      const nextDistance = current.distance + 1;
      queue.push({ id: neighborNode.id, distance: nextDistance });
      reachable.push({ node: neighborNode, distance: nextDistance });
    }
  }

  return { reachable, predecessors };
}

/**
 * Reconstructs the shortest dependency path `origin -> ... -> target` from BFS
 * predecessor pointers. Invoked only for returned candidates (`O(K * depth)`).
 */
export function reconstructDependencyPath(
  originId: string,
  targetId: string,
  predecessors: ReadonlyMap<string, string>,
  nodesById: ReadonlyMap<string, RootCauseGraphNode>,
): RootCausePathNode[] {
  const reversed: RootCausePathNode[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined = targetId;

  while (cursor !== undefined && !seen.has(cursor)) {
    seen.add(cursor);
    const node = nodesById.get(cursor);
    if (!node) {
      break;
    }

    reversed.push({ id: node.id, name: node.name });
    if (cursor === originId) {
      break;
    }

    cursor = predecessors.get(cursor);
  }

  return reversed.reverse();
}

function buildCandidateEvidence(
  origin: RootCauseGraphNode,
  candidate: RootCauseGraphNode,
  distance: number,
  dependencyPath: readonly RootCausePathNode[],
  evidenceOrigin: CandidateEvidenceOrigin,
  recordedStatus: ResourceStatus,
  simulationId?: string,
): string[] {
  const statusStatement =
    evidenceOrigin === "SIMULATED_FAILURE"
      ? `${candidate.name} has a simulated CRITICAL state injected by active failure simulation${simulationId ? ` ${simulationId}` : ""} (recorded health status remains ${recordedStatus}).`
      : `${candidate.name} has a recorded ${candidate.status} health status.`;

  const evidence: string[] = [statusStatement];

  if (distance === 1) {
    evidence.push(`${origin.name} directly depends on ${candidate.name}.`);
  } else {
    const chain = dependencyPath.map((hop) => hop.name).join(" -> ");
    evidence.push(
      `${origin.name} transitively depends on ${candidate.name} via ${chain} (hop distance ${distance}).`,
    );
  }

  return evidence;
}

function resolveAnalysisStatus(
  origin: RootCauseGraphNode,
  summary: RootCauseSummary,
): RootCauseAnalysisStatus {
  if (summary.reachableDependencies === 0) {
    return "NO_DEPENDENCIES";
  }

  if (summary.totalCandidates > 0) {
    return "CANDIDATES_FOUND";
  }

  if (
    summary.unknownDependencies > 0 ||
    origin.status === "CRITICAL" ||
    origin.status === "WARNING" ||
    origin.status === "UNKNOWN"
  ) {
    return "INSUFFICIENT_EVIDENCE";
  }

  return "NO_UNHEALTHY_DEPENDENCIES";
}

function buildEvidenceLimitations(
  origin: RootCauseGraphNode,
  summary: RootCauseSummary,
): string[] {
  const limitations: string[] = [];

  if (summary.reachableDependencies === 0) {
    limitations.push(
      `Resource ${origin.name} has no reachable same-environment dependencies.`,
    );
  }

  if (summary.unknownDependencies > 0) {
    limitations.push(
      `${summary.unknownDependencies} reachable dependency resource(s) have UNKNOWN recorded health status and could not be verified as healthy or unhealthy.`,
    );
  }

  if (origin.status === "UNKNOWN") {
    limitations.push(
      `Reported resource ${origin.name} itself has UNKNOWN recorded health status.`,
    );
  }

  if (
    summary.reachableDependencies > 0 &&
    summary.totalCandidates === 0 &&
    (origin.status === "CRITICAL" || origin.status === "WARNING")
  ) {
    limitations.push(
      summary.unknownDependencies === 0
        ? `All ${summary.reachableDependencies} reachable dependencies report HEALTHY status; recorded dependency states do not implicate an underlying dependency, so investigate ${origin.name} directly.`
        : `No reachable dependency reports CRITICAL or WARNING status; investigate ${origin.name} and verify dependencies with UNKNOWN status.`,
    );
  }

  return limitations;
}

/**
 * Component 2 & 3: Evaluates discovered dependencies, ranks unhealthy candidates
 * deterministically without statistical fabrication, attaches factual evidence,
 * and pairs type-specific investigation recommendations.
 */
export function evaluateAndRankRootCauseCandidates(
  origin: RootCauseGraphNode,
  discovery: DiscoveryResult,
  nodesById: ReadonlyMap<string, RootCauseGraphNode>,
  maxCandidates = MAX_ROOT_CAUSE_CANDIDATES,
  simulatedFailure?: SimulatedFailureInjection,
  recordedStatusById?: ReadonlyMap<string, ResourceStatus>,
): {
  summary: RootCauseSummary;
  candidates: RootCauseCandidate[];
} {
  let criticalDependencies = 0;
  let warningDependencies = 0;
  let healthyDependencies = 0;
  let unknownDependencies = 0;

  const unhealthyItems: Array<{
    node: RootCauseGraphNode;
    distance: number;
    status: "CRITICAL" | "WARNING";
    evidenceOrigin: CandidateEvidenceOrigin;
  }> = [];

  for (const item of discovery.reachable) {
    const isSimulatedTarget = simulatedFailure?.targetResourceId === item.node.id;
    const effectiveNodeStatus: ResourceStatus = isSimulatedTarget
      ? "CRITICAL"
      : item.node.status;
    const evidenceOrigin: CandidateEvidenceOrigin = isSimulatedTarget
      ? "SIMULATED_FAILURE"
      : "RECORDED_HEALTH";

    switch (effectiveNodeStatus) {
      case "CRITICAL":
        criticalDependencies += 1;
        unhealthyItems.push({
          node: isSimulatedTarget ? { ...item.node, status: "CRITICAL" } : item.node,
          distance: item.distance,
          status: "CRITICAL",
          evidenceOrigin,
        });
        break;
      case "WARNING":
        warningDependencies += 1;
        unhealthyItems.push({
          node: item.node,
          distance: item.distance,
          status: "WARNING",
          evidenceOrigin,
        });
        break;
      case "HEALTHY":
        healthyDependencies += 1;
        break;
      case "UNKNOWN":
        unknownDependencies += 1;
        break;
    }
  }

  unhealthyItems.sort(
    (a, b) =>
      STATUS_SEVERITY_RANK[a.status] - STATUS_SEVERITY_RANK[b.status] ||
      a.distance - b.distance ||
      compareNodesDeterministically(a.node, b.node),
  );

  const boundedLimit =
    Number.isInteger(maxCandidates) && maxCandidates >= 0
      ? maxCandidates
      : MAX_ROOT_CAUSE_CANDIDATES;

  const selected = unhealthyItems.slice(0, boundedLimit);
  const candidates: RootCauseCandidate[] = selected.map((entry) => {
    const dependencyPath = reconstructDependencyPath(
      origin.id,
      entry.node.id,
      discovery.predecessors,
      nodesById,
    );
    const recordedStatus = recordedStatusById?.get(entry.node.id) ?? entry.node.status;

    return {
      resourceId: entry.node.id,
      name: entry.node.name,
      type: entry.node.type,
      provider: entry.node.provider,
      environment: entry.node.environment,
      region: entry.node.region,
      status: entry.status,
      evidenceOrigin: entry.evidenceOrigin,
      distance: entry.distance,
      relationship: entry.distance === 1 ? "DIRECT" : "INDIRECT",
      investigationPriority: entry.status === "CRITICAL" ? "HIGH" : "MEDIUM",
      dependencyPath,
      evidence: buildCandidateEvidence(
        origin,
        entry.node,
        entry.distance,
        dependencyPath,
        entry.evidenceOrigin,
        recordedStatus,
        simulatedFailure?.simulationId,
      ),
      recommendations: getInvestigationRecommendations(entry.node.type),
    };
  });

  const summary: RootCauseSummary = {
    reachableDependencies: discovery.reachable.length,
    criticalDependencies,
    warningDependencies,
    healthyDependencies,
    unknownDependencies,
    totalCandidates: unhealthyItems.length,
  };

  return { summary, candidates };
}

/**
 * Performs deterministic rule-based root cause candidate analysis starting from `originId`.
 * Supports optional in-memory failure simulation injection without altering persisted records
 * or treating predicted IMPACTED overlays as confirmed unhealthy evidence.
 */
export function analyzeRootCause(
  originId: string,
  nodes: readonly RootCauseGraphNode[],
  edges: readonly GraphEdge[],
  options: RootCauseAnalysisOptions = {},
): RootCauseAnalysisResult {
  const nodesById = new Map<string, RootCauseGraphNode>();
  const recordedStatusById = new Map<string, ResourceStatus>();
  for (const node of nodes) {
    nodesById.set(node.id, node);
    recordedStatusById.set(node.id, node.status);
  }

  const rawOrigin = nodesById.get(originId);
  if (!rawOrigin) {
    throw new Error(`Origin resource "${originId}" does not exist in graph`);
  }

  const simulatedOrigin =
    options.simulatedFailure?.targetResourceId === rawOrigin.id
      ? { ...rawOrigin, status: "CRITICAL" as const }
      : rawOrigin;

  const forwardAdjacency = buildForwardAdjacencyList(edges);
  const discovery = discoverReachableDependencies(
    nodesById,
    forwardAdjacency,
    simulatedOrigin,
  );
  const { summary, candidates } = evaluateAndRankRootCauseCandidates(
    simulatedOrigin,
    discovery,
    nodesById,
    options.maxCandidates ?? MAX_ROOT_CAUSE_CANDIDATES,
    options.simulatedFailure,
    recordedStatusById,
  );

  const analysisStatus = resolveAnalysisStatus(simulatedOrigin, summary);
  const evidenceLimitations = buildEvidenceLimitations(simulatedOrigin, summary);
  const originRecommendations =
    simulatedOrigin.status === "CRITICAL" || simulatedOrigin.status === "WARNING"
      ? getInvestigationRecommendations(simulatedOrigin.type)
      : [];

  return {
    analysisMethod: ROOT_CAUSE_ANALYSIS_METHOD,
    analysisStatus,
    analyzedAt: options.analyzedAt ?? new Date().toISOString(),
    evidenceSource: options.simulatedFailure
      ? ROOT_CAUSE_SIMULATED_EVIDENCE_SOURCE
      : ROOT_CAUSE_EVIDENCE_SOURCE,
    origin: simulatedOrigin,
    summary,
    primaryCandidate: candidates[0] ?? null,
    candidates,
    evidenceLimitations,
    originRecommendations,
  };
}
