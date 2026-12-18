import dagre from "@dagrejs/dagre";
import { MarkerType, type Edge, type Node } from "@xyflow/react";
import type {
  ImpactAnalysisResult,
  TopologyEdgeDto,
  TopologyNodeDto,
} from "@/features/resources/types/resource.ts";
import type { SimulationOverlayResourceDto } from "@/features/simulations/types/simulation.ts";

export type TopologyDirection = "LR" | "TB";

export type TopologyVisualRole =
  | "default"
  | "selected"
  | "impact-origin"
  | "impact-direct"
  | "impact-indirect"
  | "simulation-failed"
  | "simulation-impacted";

export interface TopologyNodeData extends Record<string, unknown> {
  resource: TopologyNodeDto;
  direction: TopologyDirection;
  isSelected: boolean;
  visualRole: TopologyVisualRole;
  impactDistance?: number;
  simulationOverlay?: SimulationOverlayResourceDto;
  dimmed: boolean;
}

export type TopologyFlowNode = Node<TopologyNodeData, "resourceNode">;
export type TopologyFlowEdge = Edge;

export const TOPOLOGY_NODE_WIDTH = 264;
export const TOPOLOGY_NODE_HEIGHT = 104;

export function buildTopologyStructureKey(
  nodes: readonly TopologyNodeDto[],
  edges: readonly TopologyEdgeDto[],
  direction: TopologyDirection,
): string {
  const nodeKey = [...nodes]
    .map((node) => node.id)
    .sort()
    .join(",");
  const edgeKey = [...edges]
    .map((edge) => `${edge.source}->${edge.target}`)
    .sort()
    .join(",");

  return `${direction}|${nodeKey}|${edgeKey}`;
}

export function computeDagrePositions(
  nodes: readonly TopologyNodeDto[],
  edges: readonly TopologyEdgeDto[],
  direction: TopologyDirection,
): Map<string, { x: number; y: number }> {
  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({
    rankdir: direction,
    nodesep: direction === "LR" ? 44 : 56,
    ranksep: direction === "LR" ? 112 : 96,
    marginx: 40,
    marginy: 40,
  });

  const nodeIds = new Set<string>();
  for (const node of nodes) {
    nodeIds.add(node.id);
    graph.setNode(node.id, {
      width: TOPOLOGY_NODE_WIDTH,
      height: TOPOLOGY_NODE_HEIGHT,
    });
  }

  for (const edge of edges) {
    if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
      graph.setEdge(edge.source, edge.target);
    }
  }

  dagre.layout(graph);

  const positions = new Map<string, { x: number; y: number }>();
  for (const node of nodes) {
    const layoutNode = graph.node(node.id);
    positions.set(node.id, {
      x: (layoutNode?.x ?? 0) - TOPOLOGY_NODE_WIDTH / 2,
      y: (layoutNode?.y ?? 0) - TOPOLOGY_NODE_HEIGHT / 2,
    });
  }

  return positions;
}

export interface BuildFlowGraphInput {
  nodes: readonly TopologyNodeDto[];
  edges: readonly TopologyEdgeDto[];
  positions: ReadonlyMap<string, { x: number; y: number }>;
  direction: TopologyDirection;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  blastHighlightActive: boolean;
  impactResult?: ImpactAnalysisResult;
  overlayByResourceId: ReadonlyMap<string, SimulationOverlayResourceDto>;
}

export function buildFlowGraphElements({
  nodes,
  edges,
  positions,
  direction,
  selectedNodeId,
  selectedEdgeId,
  blastHighlightActive,
  impactResult,
  overlayByResourceId,
}: BuildFlowGraphInput): {
  flowNodes: TopologyFlowNode[];
  flowEdges: TopologyFlowEdge[];
} {
  const impactedMap = new Map<
    string,
    { distance: number; impactType: "DIRECT" | "INDIRECT" }
  >();

  if (blastHighlightActive && impactResult) {
    for (const item of impactResult.affectedResources) {
      impactedMap.set(item.id, {
        distance: item.distance,
        impactType: item.impactType,
      });
    }
  }

  const originId = blastHighlightActive && impactResult ? impactResult.origin.id : null;

  const flowNodes: TopologyFlowNode[] = nodes.map((resource) => {
    const position = positions.get(resource.id) ?? { x: 0, y: 0 };
    const isSelected = resource.id === selectedNodeId;
    const overlay = overlayByResourceId.get(resource.id);
    const impactInfo = impactedMap.get(resource.id);

    let visualRole: TopologyVisualRole = "default";
    if (originId === resource.id) {
      visualRole = "impact-origin";
    } else if (impactInfo?.impactType === "DIRECT") {
      visualRole = "impact-direct";
    } else if (impactInfo?.impactType === "INDIRECT") {
      visualRole = "impact-indirect";
    } else if (overlay?.simulationState === "FAILED") {
      visualRole = "simulation-failed";
    } else if (overlay?.simulationState === "IMPACTED") {
      visualRole = "simulation-impacted";
    } else if (isSelected) {
      visualRole = "selected";
    }

    const dimmed =
      blastHighlightActive &&
      Boolean(impactResult) &&
      originId !== resource.id &&
      !impactInfo;

    return {
      id: resource.id,
      type: "resourceNode",
      position,
      data: {
        resource,
        direction,
        isSelected,
        visualRole,
        impactDistance: impactInfo?.distance,
        simulationOverlay: overlay,
        dimmed,
      },
    };
  });

  const flowEdges: TopologyFlowEdge[] = edges.map((edge) => {
    const isEdgeSelected = edge.id === selectedEdgeId;
    const sourceImpacted = originId === edge.source || impactedMap.has(edge.source);
    const targetImpacted = originId === edge.target || impactedMap.has(edge.target);
    const inBlastPath =
      blastHighlightActive && Boolean(impactResult) && sourceImpacted && targetImpacted;
    const isDirectToOrigin = inBlastPath && edge.target === originId;

    const stroke = isEdgeSelected
      ? "var(--accent-primary)"
      : isDirectToOrigin
        ? "var(--status-danger)"
        : inBlastPath
          ? "var(--status-warning)"
          : "var(--border-strong)";

    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: "smoothstep",
      animated: inBlastPath || isEdgeSelected,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 18,
        height: 18,
        color: stroke,
      },
      style: {
        stroke,
        strokeWidth: isEdgeSelected || inBlastPath ? 2.6 : 1.8,
        opacity:
          blastHighlightActive && Boolean(impactResult) && !inBlastPath && !isEdgeSelected
            ? 0.22
            : 1,
      },
    };
  });

  return { flowNodes, flowEdges };
}
