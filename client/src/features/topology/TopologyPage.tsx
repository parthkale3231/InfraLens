import { RESOURCE_ENVIRONMENTS, type ResourceEnvironment } from "@infralens/shared";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  type Connection,
  type EdgeMouseHandler,
  type NodeMouseHandler,
  type OnNodeDrag,
  type OnNodesChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  ArrowRight,
  Crosshair,
  GitBranch,
  LayoutGrid,
  Maximize2,
  Network,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/ConfirmDialog.tsx";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Card } from "@/components/ui/Card.tsx";
import { Select } from "@/components/ui/Select.tsx";
import {
  useCreateDependencyMutation,
  useDeleteDependencyMutation,
  useFailureImpactQuery,
  useTopologyQuery,
} from "@/features/resources/hooks/useResources.ts";
import type { TopologyNodeDto } from "@/features/resources/types/resource.ts";
import { StartSimulationDialog } from "@/features/simulations/components/StartSimulationDialog.tsx";
import { useSimulationOverlayMap } from "@/features/simulations/hooks/useSimulations.ts";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { useTheme } from "@/hooks/useTheme.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { formatEnvironmentLabel } from "@/lib/utils/formatters.ts";
import { AddDependencyDialog } from "./components/AddDependencyDialog.tsx";
import { TopologyInspector } from "./components/TopologyInspector.tsx";
import { TopologyResourceNode } from "./components/TopologyResourceNode.tsx";
import {
  buildFlowGraphElements,
  buildTopologyStructureKey,
  computeDagrePositions,
  type TopologyDirection,
  type TopologyFlowEdge,
  type TopologyFlowNode,
} from "./utils/topologyLayout.ts";

const NODE_TYPES = {
  resourceNode: TopologyResourceNode,
};

const FIT_VIEW_PADDING = 0.22;

interface PendingEdgeRemoval {
  sourceId: string;
  targetId: string;
  label: string;
}

function getMinimapNodeColor(node: TopologyFlowNode): string {
  const role = node.data.visualRole;
  if (role === "impact-origin" || role === "simulation-failed") {
    return "var(--status-danger)";
  }
  if (
    role === "impact-direct" ||
    role === "impact-indirect" ||
    role === "simulation-impacted"
  ) {
    return "var(--status-warning)";
  }
  if (role === "selected") {
    return "var(--accent-primary)";
  }
  return "var(--border-strong)";
}

function TopologyWorkspace() {
  useDocumentTitle("Topology");
  const { theme } = useTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const { fitView } = useReactFlow();
  const nodesInitialized = useNodesInitialized();

  const topologyQuery = useTopologyQuery();
  const createDependencyMutation = useCreateDependencyMutation();
  const deleteDependencyMutation = useDeleteDependencyMutation();
  const { overlayByResourceId } = useSimulationOverlayMap();

  const selectedNodeId = searchParams.get("resourceId");
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [environmentFilter, setEnvironmentFilter] = useState<ResourceEnvironment | "">(
    "",
  );
  const [direction, setDirection] = useState<TopologyDirection>("LR");
  const [blastHighlightActive, setBlastHighlightActive] = useState(false);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);

  const [addDepOpen, setAddDepOpen] = useState(false);
  const [addDepDefaultNode, setAddDepDefaultNode] = useState<TopologyNodeDto | null>(
    null,
  );
  const [pendingEdgeRemoval, setPendingEdgeRemoval] = useState<PendingEdgeRemoval | null>(
    null,
  );
  const [edgeDeleteError, setEdgeDeleteError] = useState<string | null>(null);
  const [simTargetNode, setSimTargetNode] = useState<TopologyNodeDto | null>(null);

  const [manualPositions, setManualPositions] = useState<
    ReadonlyMap<string, { x: number; y: number }>
  >(() => new Map());

  const filteredData = useMemo(() => {
    const rawNodes = topologyQuery.data?.nodes ?? [];
    const rawEdges = topologyQuery.data?.edges ?? [];

    if (!environmentFilter) {
      return { nodes: rawNodes, edges: rawEdges };
    }

    const visibleIds = new Set(
      rawNodes.filter((n) => n.environment === environmentFilter).map((n) => n.id),
    );
    return {
      nodes: rawNodes.filter((n) => visibleIds.has(n.id)),
      edges: rawEdges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target)),
    };
  }, [environmentFilter, topologyQuery.data?.edges, topologyQuery.data?.nodes]);

  const dagrePositions = useMemo(
    () => computeDagrePositions(filteredData.nodes, filteredData.edges, direction),
    [direction, filteredData.edges, filteredData.nodes],
  );

  const resolvedPositions = useMemo(() => {
    const merged = new Map<string, { x: number; y: number }>();
    for (const node of filteredData.nodes) {
      const manual = manualPositions.get(node.id);
      merged.set(node.id, manual ?? dagrePositions.get(node.id) ?? { x: 0, y: 0 });
    }
    return merged;
  }, [dagrePositions, filteredData.nodes, manualPositions]);

  const activeImpactNodeId =
    blastHighlightActive && selectedNodeId ? selectedNodeId : undefined;
  const impactQuery = useFailureImpactQuery(
    activeImpactNodeId,
    Boolean(activeImpactNodeId),
  );

  const { flowNodes, flowEdges } = useMemo(
    () =>
      buildFlowGraphElements({
        nodes: filteredData.nodes,
        edges: filteredData.edges,
        positions: resolvedPositions,
        direction,
        selectedNodeId,
        selectedEdgeId,
        blastHighlightActive,
        impactResult: impactQuery.data,
        overlayByResourceId,
      }),
    [
      blastHighlightActive,
      direction,
      filteredData.edges,
      filteredData.nodes,
      impactQuery.data,
      overlayByResourceId,
      resolvedPositions,
      selectedEdgeId,
      selectedNodeId,
    ],
  );

  const selectedNode = useMemo(
    () => filteredData.nodes.find((node) => node.id === selectedNodeId) ?? null,
    [filteredData.nodes, selectedNodeId],
  );

  const selectedEdge = useMemo(
    () => filteredData.edges.find((edge) => edge.id === selectedEdgeId) ?? null,
    [filteredData.edges, selectedEdgeId],
  );

  const nodeLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of topologyQuery.data?.nodes ?? []) {
      map.set(node.id, node.label);
    }
    return map;
  }, [topologyQuery.data?.nodes]);

  const structureKey = useMemo(
    () => buildTopologyStructureKey(filteredData.nodes, filteredData.edges, direction),
    [direction, filteredData.edges, filteredData.nodes],
  );

  const lastFittedStructureKeyRef = useRef<string>("");
  const prevInspectorOpenRef = useRef<boolean>(Boolean(selectedNode));

  // Fit graph once when node dimensions become initialized for a new structural layout.
  useEffect(() => {
    if (!nodesInitialized || filteredData.nodes.length === 0) {
      return;
    }

    if (lastFittedStructureKeyRef.current !== structureKey) {
      lastFittedStructureKeyRef.current = structureKey;
      window.requestAnimationFrame(() => {
        void fitView({ padding: FIT_VIEW_PADDING, duration: 240 });
      });
    }
  }, [filteredData.nodes.length, fitView, nodesInitialized, structureKey]);

  // Reframe cleanly when the desktop side inspector opens or closes.
  useEffect(() => {
    const inspectorOpen = Boolean(selectedNode);
    if (prevInspectorOpenRef.current === inspectorOpen) {
      return;
    }
    prevInspectorOpenRef.current = inspectorOpen;

    if (!nodesInitialized || filteredData.nodes.length === 0) {
      return;
    }

    const timer = window.setTimeout(() => {
      void fitView({ padding: FIT_VIEW_PADDING, duration: 240 });
    }, 120);

    return () => {
      window.clearTimeout(timer);
    };
  }, [filteredData.nodes.length, fitView, nodesInitialized, selectedNode]);

  const selectNode = useCallback(
    (resourceId: string | null) => {
      setSelectedEdgeId(null);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (resourceId) {
            next.set("resourceId", resourceId);
          } else {
            next.delete("resourceId");
          }
          return next;
        },
        { replace: true },
      );
      if (resourceId) {
        setMobileInspectorOpen(true);
      }
    },
    [setSearchParams],
  );

  const handleNodesChange: OnNodesChange<TopologyFlowNode> = useCallback(
    (changes) => {
      const updated = changes.applyTo(flowNodes);
      setManualPositions((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const item of updated) {
          const existing = prev.get(item.id);
          if (
            !existing ||
            existing.x !== item.position.x ||
            existing.y !== item.position.y
          ) {
            next.set(item.id, { x: item.position.x, y: item.position.y });
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    },
    [flowNodes],
  );

  const handleNodeDragStop: OnNodeDrag<TopologyFlowNode> = useCallback((_event, node) => {
    setManualPositions((prev) => {
      const next = new Map(prev);
      next.set(node.id, { x: node.position.x, y: node.position.y });
      return next;
    });
  }, []);

  const handleNodeClick: NodeMouseHandler<TopologyFlowNode> = useCallback(
    (_event, node) => {
      selectNode(node.id);
    },
    [selectNode],
  );

  const handleEdgeClick: EdgeMouseHandler<TopologyFlowEdge> = useCallback(
    (_event, edge) => {
      setSelectedEdgeId(edge.id);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("resourceId");
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const handleConnect = useCallback(
    async (connection: Connection) => {
      if (!connection.source || !connection.target) {
        return;
      }

      try {
        await createDependencyMutation.mutateAsync({
          sourceResourceId: connection.source,
          dependencyId: connection.target,
        });
        const srcName = nodeLabelById.get(connection.source) ?? "Source";
        const tgtName = nodeLabelById.get(connection.target) ?? "Target";
        toast.success(`Added dependency: ${srcName} -> ${tgtName}`, {
          id: "dependency-created",
        });
      } catch (error) {
        toast.error(getFriendlyErrorMessage(error));
      }
    },
    [createDependencyMutation, nodeLabelById],
  );

  const handleAutoLayout = useCallback(() => {
    setManualPositions(new Map());
    lastFittedStructureKeyRef.current = "";
    window.requestAnimationFrame(() => {
      void fitView({ padding: FIT_VIEW_PADDING, duration: 250 });
    });
  }, [fitView]);

  const handleFitView = useCallback(() => {
    void fitView({ padding: FIT_VIEW_PADDING, duration: 250 });
  }, [fitView]);

  const handleFitImpact = useCallback(() => {
    if (!impactQuery.data) {
      void fitView({ padding: FIT_VIEW_PADDING, duration: 250 });
      return;
    }

    const targets = [
      { id: impactQuery.data.origin.id },
      ...impactQuery.data.affectedResources.map((item) => ({ id: item.id })),
    ];
    void fitView({ nodes: targets, padding: 0.25, duration: 280 });
  }, [fitView, impactQuery.data]);

  const handleJumpToNode = useCallback(
    (nodeId: string) => {
      if (!nodeId) {
        return;
      }
      selectNode(nodeId);
      window.setTimeout(() => {
        void fitView({
          nodes: [{ id: nodeId }],
          padding: 0.65,
          maxZoom: 1.05,
          duration: 280,
        });
      }, 60);
    },
    [fitView, selectNode],
  );

  const handleConfirmDeleteEdge = async () => {
    if (!pendingEdgeRemoval) {
      return;
    }

    setEdgeDeleteError(null);
    try {
      await deleteDependencyMutation.mutateAsync({
        sourceResourceId: pendingEdgeRemoval.sourceId,
        dependencyId: pendingEdgeRemoval.targetId,
      });
      toast.success(`Removed dependency ${pendingEdgeRemoval.label}`, {
        id: "dependency-deleted",
      });
      setSelectedEdgeId(null);
      setPendingEdgeRemoval(null);
    } catch (error) {
      setEdgeDeleteError(getFriendlyErrorMessage(error));
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Service Topology"
        description="Interactive directed dependency graph. Arrows mean A depends on B; reverse traversal reveals failure blast radius."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setManualPositions(new Map());
                setDirection((prev) => (prev === "LR" ? "TB" : "LR"));
              }}
            >
              <LayoutGrid aria-hidden="true" className="h-3.5 w-3.5" />
              Layout: {direction}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleAutoLayout}>
              Auto Layout
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleFitView}>
              <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
              Fit View
            </Button>
            {blastHighlightActive && impactQuery.data ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleFitImpact}
                >
                  <Crosshair aria-hidden="true" className="h-3.5 w-3.5" />
                  Fit Impact
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setBlastHighlightActive(false)}
                >
                  <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                  Reset Highlight
                </Button>
              </>
            ) : null}
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setAddDepDefaultNode(selectedNode);
                setAddDepOpen(true);
              }}
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              Add Dependency
            </Button>
          </div>
        }
      />

      <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface p-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <Select
            aria-label="Filter topology by environment"
            value={environmentFilter}
            onChange={(event) => {
              setEnvironmentFilter((event.target.value as ResourceEnvironment) || "");
              setSelectedEdgeId(null);
            }}
            className="w-44"
          >
            <option value="">All Environments</option>
            {RESOURCE_ENVIRONMENTS.map((env) => (
              <option key={env} value={env}>
                {formatEnvironmentLabel(env)}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Jump to resource on topology canvas"
            value={selectedNodeId ?? ""}
            onChange={(event) => handleJumpToNode(event.target.value)}
            className="w-56"
          >
            <option value="">Find resource on canvas...</option>
            {filteredData.nodes.map((node) => (
              <option key={node.id} value={node.id}>
                {node.label} ({formatEnvironmentLabel(node.environment)})
              </option>
            ))}
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-foreground-secondary">
          <Badge variant="neutral">
            <GitBranch aria-hidden="true" className="h-3 w-3" />A -&gt; B means A depends
            on B
          </Badge>
          {selectedEdge ? (
            <div className="flex items-center gap-2 rounded-lg border border-primary/40 bg-primary-soft/40 px-2.5 py-1 text-foreground">
              <span className="font-medium">
                {nodeLabelById.get(selectedEdge.source) ?? selectedEdge.source}
              </span>
              <ArrowRight aria-hidden="true" className="h-3 w-3 text-primary" />
              <span className="font-medium">
                {nodeLabelById.get(selectedEdge.target) ?? selectedEdge.target}
              </span>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="ml-1 h-6 px-2 text-[11px]"
                onClick={() => {
                  const sLabel =
                    nodeLabelById.get(selectedEdge.source) ?? selectedEdge.source;
                  const tLabel =
                    nodeLabelById.get(selectedEdge.target) ?? selectedEdge.target;
                  setEdgeDeleteError(null);
                  setPendingEdgeRemoval({
                    sourceId: selectedEdge.source,
                    targetId: selectedEdge.target,
                    label: `${sLabel} -> ${tLabel}`,
                  });
                }}
              >
                <Trash2 aria-hidden="true" className="h-3 w-3" />
                Remove Edge
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      {topologyQuery.isLoading ? (
        <LoadingState label="Loading dependency topology..." rows={5} />
      ) : topologyQuery.isError ? (
        <ErrorState
          description={getFriendlyErrorMessage(topologyQuery.error)}
          onRetry={() => void topologyQuery.refetch()}
        />
      ) : filteredData.nodes.length === 0 ? (
        <EmptyState
          icon={Network}
          title={
            environmentFilter
              ? `No resources in ${formatEnvironmentLabel(environmentFilter)}`
              : "No infrastructure topology yet"
          }
          description={
            environmentFilter
              ? "Switch environment filter or register resources in this environment."
              : "Add infrastructure resources first, then connect dependency relationships to visualize blast radius."
          }
          action={
            <Button asChild size="sm" variant="outline">
              <Link to="/resources">Open Resources</Link>
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <Card className="min-w-0 flex-1 overflow-hidden bg-canvas">
            <div className="h-[580px] w-full bg-canvas">
              <ReactFlow
                nodes={flowNodes}
                edges={flowEdges}
                nodeTypes={NODE_TYPES}
                onNodesChange={handleNodesChange}
                onNodeDragStop={handleNodeDragStop}
                onNodeClick={handleNodeClick}
                onEdgeClick={handleEdgeClick}
                onConnect={(conn) => void handleConnect(conn)}
                onPaneClick={() => {
                  setSelectedEdgeId(null);
                }}
                fitView
                fitViewOptions={{ padding: FIT_VIEW_PADDING }}
                minZoom={0.2}
                maxZoom={1.75}
                proOptions={{ hideAttribution: true }}
              >
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={22}
                  size={1.2}
                  color={theme === "dark" ? "#263449" : "#cbd5e1"}
                />
                <Controls showInteractive={false} />
                <MiniMap
                  pannable
                  zoomable
                  nodeColor={getMinimapNodeColor}
                  nodeStrokeColor="var(--bg-surface)"
                  nodeStrokeWidth={2}
                  maskColor={
                    theme === "dark" ? "rgba(8, 13, 22, 0.65)" : "rgba(15, 23, 42, 0.14)"
                  }
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--border-strong)",
                    borderRadius: "8px",
                  }}
                />
              </ReactFlow>
            </div>
          </Card>

          <TopologyInspector
            selectedNode={selectedNode}
            blastHighlightActive={blastHighlightActive}
            onToggleBlastHighlight={setBlastHighlightActive}
            onFitImpact={handleFitImpact}
            onSelectNode={(id) => handleJumpToNode(id)}
            onRequestAddDependency={(node) => {
              setAddDepDefaultNode(node);
              setAddDepOpen(true);
            }}
            onRequestRemoveDependency={(sourceId, targetId, label) => {
              setEdgeDeleteError(null);
              setPendingEdgeRemoval({ sourceId, targetId, label });
            }}
            onRequestSimulateFailure={(node) => setSimTargetNode(node)}
            onClose={() => {
              setBlastHighlightActive(false);
              selectNode(null);
            }}
            simulationOverlay={
              selectedNode ? overlayByResourceId.get(selectedNode.id) : undefined
            }
            mobileOpen={mobileInspectorOpen && Boolean(selectedNode)}
            onMobileOpenChange={(open) => {
              setMobileInspectorOpen(open);
            }}
          />
        </div>
      )}

      <AddDependencyDialog
        open={addDepOpen}
        onOpenChange={setAddDepOpen}
        defaultSourceId={addDepDefaultNode?.id ?? ""}
        defaultSourceName={addDepDefaultNode?.label}
        defaultEnvironment={addDepDefaultNode?.environment}
      />

      <ConfirmDialog
        open={Boolean(pendingEdgeRemoval)}
        onOpenChange={(open) => {
          if (!open) {
            setPendingEdgeRemoval(null);
            setEdgeDeleteError(null);
          }
        }}
        title="Remove dependency edge?"
        description={
          pendingEdgeRemoval
            ? `Remove dependency relationship "${pendingEdgeRemoval.label}"? Resources themselves remain in inventory.`
            : ""
        }
        confirmLabel="Remove Dependency"
        loading={deleteDependencyMutation.isPending}
        errorMessage={edgeDeleteError}
        onConfirm={handleConfirmDeleteEdge}
      />

      <StartSimulationDialog
        open={Boolean(simTargetNode)}
        onOpenChange={(open) => {
          if (!open) {
            setSimTargetNode(null);
          }
        }}
        defaultResourceId={simTargetNode?.id ?? ""}
        defaultResourceName={simTargetNode?.label}
      />
    </div>
  );
}

export function TopologyPage() {
  return (
    <ReactFlowProvider>
      <TopologyWorkspace />
    </ReactFlowProvider>
  );
}
