import type {
  ImpactType,
  ResourceEnvironment,
  ResourceProvider,
  ResourceStatus,
  ResourceType,
  SimulationOverlayState,
} from "@infralens/shared";

export interface OverlayResourceInput {
  id: string;
  name: string;
  type: ResourceType;
  provider: ResourceProvider;
  environment: ResourceEnvironment;
  status: ResourceStatus;
  region: string;
}

export interface SnapshotAffectedResourceInput {
  resourceId: string;
  distance: number;
  impactType: ImpactType;
}

export interface SimulationOverlayResourceDto {
  resourceId: string;
  name: string;
  type: ResourceType;
  provider: ResourceProvider;
  environment: ResourceEnvironment;
  region: string;
  recordedStatus: ResourceStatus;
  simulationState: SimulationOverlayState;
  effectiveStatus: ResourceStatus;
  dependencyDistance: number | null;
  impactType: ImpactType | null;
}

export interface SimulationOverlaySummary {
  totalResources: number;
  failedCount: number;
  impactedCount: number;
  unaffectedCount: number;
}

export interface SimulationOverlayResult {
  summary: SimulationOverlaySummary;
  resources: SimulationOverlayResourceDto[];
}

const OVERLAY_STATE_ORDER: Readonly<Record<SimulationOverlayState, number>> = {
  FAILED: 0,
  IMPACTED: 1,
  UNAFFECTED: 2,
};

/**
 * Pure application-level simulation overlay projection.
 *
 * Computes non-destructive `effectiveStatus` values from frozen simulation
 * impact snapshots combined with live recorded resource states:
 * - Target resource (`FAILED`) -> effective `"CRITICAL"` (distance `0`)
 * - Snapshot-affected dependents (`IMPACTED`) -> effective `"WARNING"`, never downgrading `"CRITICAL"`
 * - All other resources (`UNAFFECTED`) -> keep recorded status unchanged
 */
export function buildSimulationOverlay(
  resources: readonly OverlayResourceInput[],
  targetResourceId: string,
  affectedResources: readonly SnapshotAffectedResourceInput[],
): SimulationOverlayResult {
  const affectedMap = new Map<string, SnapshotAffectedResourceInput>();
  for (const item of affectedResources) {
    affectedMap.set(item.resourceId, item);
  }

  let failedCount = 0;
  let impactedCount = 0;
  let unaffectedCount = 0;

  const overlayResources: SimulationOverlayResourceDto[] = resources.map((resource) => {
    if (resource.id === targetResourceId) {
      failedCount += 1;
      return {
        resourceId: resource.id,
        name: resource.name,
        type: resource.type,
        provider: resource.provider,
        environment: resource.environment,
        region: resource.region,
        recordedStatus: resource.status,
        simulationState: "FAILED",
        effectiveStatus: "CRITICAL",
        dependencyDistance: 0,
        impactType: null,
      };
    }

    const impacted = affectedMap.get(resource.id);
    if (impacted) {
      impactedCount += 1;
      return {
        resourceId: resource.id,
        name: resource.name,
        type: resource.type,
        provider: resource.provider,
        environment: resource.environment,
        region: resource.region,
        recordedStatus: resource.status,
        simulationState: "IMPACTED",
        effectiveStatus: resource.status === "CRITICAL" ? "CRITICAL" : "WARNING",
        dependencyDistance: impacted.distance,
        impactType: impacted.impactType,
      };
    }

    unaffectedCount += 1;
    return {
      resourceId: resource.id,
      name: resource.name,
      type: resource.type,
      provider: resource.provider,
      environment: resource.environment,
      region: resource.region,
      recordedStatus: resource.status,
      simulationState: "UNAFFECTED",
      effectiveStatus: resource.status,
      dependencyDistance: null,
      impactType: null,
    };
  });

  overlayResources.sort(
    (a, b) =>
      OVERLAY_STATE_ORDER[a.simulationState] - OVERLAY_STATE_ORDER[b.simulationState] ||
      (a.dependencyDistance ?? Number.MAX_SAFE_INTEGER) -
        (b.dependencyDistance ?? Number.MAX_SAFE_INTEGER) ||
      a.name.toLowerCase().localeCompare(b.name.toLowerCase()) ||
      a.resourceId.localeCompare(b.resourceId),
  );

  return {
    summary: {
      totalResources: overlayResources.length,
      failedCount,
      impactedCount,
      unaffectedCount,
    },
    resources: overlayResources,
  };
}
