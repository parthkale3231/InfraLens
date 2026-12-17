import type { ImpactType } from "@infralens/shared";

/**
 * Minimal node representation required by graph algorithms.
 */
export interface GraphNode {
  id: string;
  name: string;
}

/**
 * Directed dependency edge where `sourceId -> targetId` means
 * resource `sourceId` depends on resource `targetId`.
 */
export interface GraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
}

export interface AdjacencyLists {
  /** Maps sourceResourceId -> targetResourceId[] (resources depended on). */
  forward: Map<string, string[]>;
  /** Maps targetResourceId -> sourceResourceId[] (dependent resources). */
  reverse: Map<string, string[]>;
}

export interface ImpactedNode {
  id: string;
  name: string;
  distance: number;
  impactType: ImpactType;
}

export interface ImpactAnalysisResult {
  origin: GraphNode;
  summary: {
    totalAffected: number;
    directlyAffected: number;
    indirectlyAffected: number;
    maximumDepth: number;
  };
  affectedResources: ImpactedNode[];
}

function addAdjacencyEntry(
  adjacency: Map<string, Set<string>>,
  fromId: string,
  toId: string,
): void {
  let existing = adjacency.get(fromId);
  if (!existing) {
    existing = new Set<string>();
    adjacency.set(fromId, existing);
  }

  existing.add(toId);
}

function finalizeAdjacencyMap(
  adjacency: Map<string, Set<string>>,
): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const [key, targets] of adjacency) {
    result.set(key, Array.from(targets));
  }
  return result;
}

/**
 * Builds a forward adjacency list (`source -> targets`) in O(E) time and O(V + E) space.
 */
export function buildForwardAdjacencyList(
  edges: readonly GraphEdge[],
): Map<string, string[]> {
  const forward = new Map<string, Set<string>>();

  for (const edge of edges) {
    addAdjacencyEntry(forward, edge.sourceId, edge.targetId);
  }

  return finalizeAdjacencyMap(forward);
}

/**
 * Builds a reverse adjacency list (`target -> sources`) in O(E) time and O(V + E) space
 * for failure impact propagation from an upstream dependency to its dependents.
 */
export function buildReverseAdjacencyList(
  edges: readonly GraphEdge[],
): Map<string, string[]> {
  const reverse = new Map<string, Set<string>>();

  for (const edge of edges) {
    addAdjacencyEntry(reverse, edge.targetId, edge.sourceId);
  }

  return finalizeAdjacencyMap(reverse);
}

/**
 * Builds both forward and reverse adjacency lists in a single O(E) pass.
 */
export function buildAdjacencyLists(edges: readonly GraphEdge[]): AdjacencyLists {
  const forward = new Map<string, Set<string>>();
  const reverse = new Map<string, Set<string>>();

  for (const edge of edges) {
    addAdjacencyEntry(forward, edge.sourceId, edge.targetId);
    addAdjacencyEntry(reverse, edge.targetId, edge.sourceId);
  }

  return {
    forward: finalizeAdjacencyMap(forward),
    reverse: finalizeAdjacencyMap(reverse),
  };
}

/**
 * Returns direct dependencies (`resourceId -> targetId`).
 */
export function getDirectDependencyIds(
  edges: readonly GraphEdge[],
  resourceId: string,
): string[] {
  const forward = buildForwardAdjacencyList(edges);
  return [...(forward.get(resourceId) ?? [])];
}

/**
 * Returns direct dependents (`sourceId -> resourceId`).
 */
export function getDirectDependentIds(
  edges: readonly GraphEdge[],
  resourceId: string,
): string[] {
  const reverse = buildReverseAdjacencyList(edges);
  return [...(reverse.get(resourceId) ?? [])];
}

/**
 * Determines whether adding `proposedSourceId -> proposedTargetId` creates a cycle.
 * Uses iterative BFS over the forward adjacency list from `proposedTargetId` to check
 * whether `proposedSourceId` is already reachable in O(V + E) time and O(V + E) space.
 */
export function wouldCreateCycle(
  edges: readonly GraphEdge[],
  proposedSourceId: string,
  proposedTargetId: string,
): boolean {
  if (proposedSourceId === proposedTargetId) {
    return true;
  }

  const forward = buildForwardAdjacencyList(edges);
  const visited = new Set<string>([proposedTargetId]);
  const queue: string[] = [proposedTargetId];
  let head = 0;

  while (head < queue.length) {
    const currentId = queue[head++];
    if (currentId === undefined) {
      continue;
    }

    const neighbors = forward.get(currentId);
    if (!neighbors) {
      continue;
    }

    for (const neighborId of neighbors) {
      if (neighborId === proposedSourceId) {
        return true;
      }

      if (!visited.has(neighborId)) {
        visited.add(neighborId);
        queue.push(neighborId);
      }
    }
  }

  return false;
}

/**
 * Checks whether `startNodeId` lies on a directed cycle in an existing edge set.
 * Used as a post-insert concurrency guard for simultaneous opposing-edge creation.
 */
export function hasCycleThroughNode(
  edges: readonly GraphEdge[],
  startNodeId: string,
): boolean {
  const forward = buildForwardAdjacencyList(edges);
  const directNeighbors = forward.get(startNodeId);
  if (!directNeighbors || directNeighbors.length === 0) {
    return false;
  }

  const visited = new Set<string>();
  const queue: string[] = [];
  let head = 0;

  for (const neighborId of directNeighbors) {
    if (neighborId === startNodeId) {
      return true;
    }

    if (!visited.has(neighborId)) {
      visited.add(neighborId);
      queue.push(neighborId);
    }
  }

  while (head < queue.length) {
    const currentId = queue[head++];
    if (currentId === undefined) {
      continue;
    }

    const nextNeighbors = forward.get(currentId);
    if (!nextNeighbors) {
      continue;
    }

    for (const nextId of nextNeighbors) {
      if (nextId === startNodeId) {
        return true;
      }

      if (!visited.has(nextId)) {
        visited.add(nextId);
        queue.push(nextId);
      }
    }
  }

  return false;
}

/**
 * Computes transitive failure impact from `originId` using iterative BFS over the
 * reverse adjacency list (`target -> sources`) in O(V + E) graph traversal time
 * (plus O(A log A) deterministic output sorting) and O(V + E) space.
 *
 * Marks nodes visited upon enqueue so diamond graphs yield minimum hop distance,
 * cyclic data terminates safely without duplicates, and the origin is excluded.
 */
export function analyzeFailureImpact(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  originId: string,
): ImpactAnalysisResult {
  const nodeById = new Map<string, GraphNode>();
  for (const node of nodes) {
    nodeById.set(node.id, node);
  }

  const origin = nodeById.get(originId);
  if (!origin) {
    throw new Error(`Origin resource "${originId}" does not exist in graph`);
  }

  const reverse = buildReverseAdjacencyList(edges);
  const visited = new Set<string>([originId]);
  const queue: Array<{ id: string; distance: number }> = [{ id: originId, distance: 0 }];
  let head = 0;

  const affectedResources: ImpactedNode[] = [];

  while (head < queue.length) {
    const current = queue[head++];
    if (!current) {
      continue;
    }

    const dependents = reverse.get(current.id);
    if (!dependents) {
      continue;
    }

    for (const dependentId of dependents) {
      if (visited.has(dependentId)) {
        continue;
      }

      visited.add(dependentId);
      const nextDistance = current.distance + 1;
      queue.push({ id: dependentId, distance: nextDistance });

      const dependentNode = nodeById.get(dependentId);
      if (dependentNode) {
        affectedResources.push({
          id: dependentNode.id,
          name: dependentNode.name,
          distance: nextDistance,
          impactType: nextDistance === 1 ? "DIRECT" : "INDIRECT",
        });
      }
    }
  }

  affectedResources.sort(
    (a, b) =>
      a.distance - b.distance || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );

  let directlyAffected = 0;
  for (const item of affectedResources) {
    if (item.distance === 1) {
      directlyAffected += 1;
    }
  }

  const totalAffected = affectedResources.length;
  const indirectlyAffected = totalAffected - directlyAffected;
  const lastAffected = affectedResources[affectedResources.length - 1];
  const maximumDepth = lastAffected ? lastAffected.distance : 0;

  return {
    origin,
    summary: {
      totalAffected,
      directlyAffected,
      indirectlyAffected,
      maximumDepth,
    },
    affectedResources,
  };
}
