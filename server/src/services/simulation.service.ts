import {
  MAX_INCIDENT_TIMELINE_EVENTS,
  type CreateSimulationInput,
  type RecoverSimulationInput,
  type SimulationQueryInput,
  type SimulationStatus,
  type SimulationType,
} from "@infralens/shared";
import mongoose from "mongoose";
import { logger } from "../config/logger.js";
import { AppError } from "../errors/AppError.js";
import {
  IncidentModel,
  type IImpactSnapshot,
  type IIncident,
  type IIncidentSimulation,
  type IIncidentTimelineEvent,
  type IOriginResourceSnapshot,
  type IncidentDto,
} from "../models/incident.model.js";
import {
  buildOwnedResourceFilter,
  buildOwnedScopeFilter,
} from "../utils/authorization.js";
import { RESERVED_LIFECYCLE_SLOTS } from "../utils/incidentLifecycle.js";
import { withOwnerLock } from "../utils/ownerLock.js";
import {
  analyzeRootCause,
  type RootCauseAnalysisResult,
} from "../utils/rootCauseAnalysis.js";
import {
  buildSimulationOverlay,
  type SimulationOverlayResult,
} from "../utils/simulationOverlay.js";
import { createIncidentWithinOwnerLock, toSimulationDto } from "./incident.service.js";
import type { PaginationMeta } from "./resource.service.js";
import {
  loadOwnerInfrastructureGraph,
  loadOwnerOverlayResources,
} from "./rootCause.service.js";

export interface SimulationImpactSummaryDto {
  totalAffected: number;
  directlyAffected: number;
  indirectlyAffected: number;
  maximumDepth: number;
  capturedAt: string;
}

export interface SimulationDto {
  id: string;
  incidentId: string;
  incidentNumber: string;
  incidentStatus: string;
  incidentSeverity: string;
  status: SimulationStatus;
  type: SimulationType;
  targetResourceId: string;
  targetResourceSnapshot: IOriginResourceSnapshot;
  startedAt: string;
  recoveredAt?: string;
  durationMs?: number;
  recoveryNote?: string;
  impactSummary: SimulationImpactSummaryDto;
}

export interface ActiveSimulationResult {
  simulation: SimulationDto | null;
  overlay: SimulationOverlayResult | null;
}

export interface StartSimulationResult {
  simulation: SimulationDto;
  overlay: SimulationOverlayResult;
  incident: IncidentDto;
}

export interface SimulationDetailResult {
  simulation: SimulationDto;
  overlay: SimulationOverlayResult | null;
  impactSnapshot: IncidentDto["impactSnapshot"];
}

export interface SimulationListResult {
  simulations: SimulationDto[];
  pagination: PaginationMeta;
}

export interface SimulationRecoveryResult {
  simulation: SimulationDto;
  overlay: null;
  incidentStatus: string;
  incidentRemainsOpen: boolean;
  timelineNoteAppended: boolean;
  note: string;
}

export interface SimulationRootCauseResult {
  simulation: SimulationDto;
  analysis: RootCauseAnalysisResult;
  evidenceLimitations: string[];
}

type SimulationIncidentProjection = {
  _id: mongoose.Types.ObjectId;
  incidentNumber: string;
  status: IIncident["status"];
  severity: IIncident["severity"];
  simulation?: IIncidentSimulation;
  impactSnapshot: Pick<
    IImpactSnapshot,
    | "capturedAt"
    | "totalAffected"
    | "directlyAffected"
    | "indirectlyAffected"
    | "maximumDepth"
  > & {
    affectedResources?: IImpactSnapshot["affectedResources"];
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isActiveSimulationDuplicateKeyError(err: unknown): boolean {
  if (!isRecord(err)) {
    return false;
  }

  const directCode = err["code"];
  const cause = err["cause"];
  const code =
    directCode === 11000
      ? 11000
      : isRecord(cause) && cause["code"] === 11000
        ? 11000
        : undefined;

  if (code !== 11000) {
    return false;
  }

  const message =
    typeof err["message"] === "string"
      ? err["message"]
      : isRecord(cause) && typeof cause["message"] === "string"
        ? cause["message"]
        : "";
  const keyPattern = isRecord(err["keyPattern"])
    ? err["keyPattern"]
    : isRecord(cause) && isRecord(cause["keyPattern"])
      ? cause["keyPattern"]
      : undefined;

  return (
    message.includes("unique_active_simulation_per_owner") ||
    Boolean(keyPattern && "simulation.status" in keyPattern) ||
    Boolean(keyPattern && Object.keys(keyPattern).length === 1 && "ownerId" in keyPattern)
  );
}

function buildSimulationDto(doc: SimulationIncidentProjection): SimulationDto {
  if (!doc.simulation) {
    throw new AppError("Simulation not found", 404, "SIMULATION_NOT_FOUND");
  }

  const simDto = toSimulationDto(doc.simulation);
  return {
    id: doc._id.toString(),
    incidentId: doc._id.toString(),
    incidentNumber: doc.incidentNumber,
    incidentStatus: doc.status,
    incidentSeverity: doc.severity,
    status: simDto.status,
    type: simDto.type,
    targetResourceId: simDto.targetResourceId,
    targetResourceSnapshot: simDto.targetResourceSnapshot,
    startedAt: simDto.startedAt,
    ...(simDto.recoveredAt !== undefined && { recoveredAt: simDto.recoveredAt }),
    ...(simDto.durationMs !== undefined && { durationMs: simDto.durationMs }),
    ...(simDto.recoveryNote !== undefined && { recoveryNote: simDto.recoveryNote }),
    impactSummary: {
      totalAffected: doc.impactSnapshot.totalAffected,
      directlyAffected: doc.impactSnapshot.directlyAffected,
      indirectlyAffected: doc.impactSnapshot.indirectlyAffected,
      maximumDepth: doc.impactSnapshot.maximumDepth,
      capturedAt: doc.impactSnapshot.capturedAt.toISOString(),
    },
  };
}

/**
 * Starts a simulated resource failure, captures an immutable impact snapshot inside
 * a SIMULATION-sourced incident, and enforces one active simulation per owner.
 */
export async function startSimulation(
  ownerId: string,
  input: CreateSimulationInput,
): Promise<StartSimulationResult> {
  const { _id: normalizedResourceId, ownerId: normalizedOwnerId } =
    buildOwnedResourceFilter(input.resourceId, ownerId);

  const ownerObjId = new mongoose.Types.ObjectId(normalizedOwnerId);
  const resourceObjId = new mongoose.Types.ObjectId(normalizedResourceId);

  return withOwnerLock(normalizedOwnerId, async () => {
    const existingActive = await IncidentModel.exists({
      ownerId: ownerObjId,
      "simulation.status": "ACTIVE",
    });

    if (existingActive) {
      throw new AppError(
        "An active failure simulation already exists. Recover the active simulation before starting another.",
        409,
        "ACTIVE_SIMULATION_EXISTS",
      );
    }

    // Pre-fetch overlay resource nodes inside the owner lock BEFORE persistence so any
    // query failure aborts cleanly without leaving an active simulation persisted.
    const overlayResources = await loadOwnerOverlayResources(ownerObjId);
    const targetResource = overlayResources.find(
      (node) => node.id === normalizedResourceId,
    );

    if (!targetResource) {
      throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
    }

    const title = `[Simulation] ${targetResource.name} failure`;
    const description =
      input.description ??
      `Simulated failure of resource ${targetResource.name} in ${targetResource.environment} environment.`;

    let incident: IncidentDto;
    try {
      incident = await createIncidentWithinOwnerLock({
        ownerObjId,
        normalizedOwnerId,
        originObjId: resourceObjId,
        normalizedOriginId: normalizedResourceId,
        title,
        description,
        severity: input.severity,
        source: "SIMULATION",
        timelineMessage: (incidentNumber, resourceName) =>
          `Simulation incident ${incidentNumber} initiated for ${resourceName}`,
        simulationBuilder: (now, originSnapshot) => ({
          status: "ACTIVE",
          type: "RESOURCE_FAILURE",
          targetResourceId: resourceObjId,
          targetResourceSnapshot: originSnapshot,
          startedAt: now,
        }),
      });
    } catch (error: unknown) {
      if (isActiveSimulationDuplicateKeyError(error)) {
        throw new AppError(
          "An active failure simulation already exists. Recover the active simulation before starting another.",
          409,
          "ACTIVE_SIMULATION_EXISTS",
        );
      }

      throw error;
    }

    const overlay = buildSimulationOverlay(
      overlayResources,
      normalizedResourceId,
      incident.impactSnapshot.affectedResources,
    );

    if (!incident.simulation) {
      throw new AppError(
        "Simulation metadata missing on created incident",
        500,
        "INTERNAL_SERVER_ERROR",
      );
    }

    const simulation: SimulationDto = {
      id: incident.id,
      incidentId: incident.id,
      incidentNumber: incident.incidentNumber,
      incidentStatus: incident.status,
      incidentSeverity: incident.severity,
      status: incident.simulation.status,
      type: incident.simulation.type,
      targetResourceId: incident.simulation.targetResourceId,
      targetResourceSnapshot: incident.simulation.targetResourceSnapshot,
      startedAt: incident.simulation.startedAt,
      impactSummary: {
        totalAffected: incident.impactSnapshot.totalAffected,
        directlyAffected: incident.impactSnapshot.directlyAffected,
        indirectlyAffected: incident.impactSnapshot.indirectlyAffected,
        maximumDepth: incident.impactSnapshot.maximumDepth,
        capturedAt: incident.impactSnapshot.capturedAt,
      },
    };

    return { simulation, overlay, incident };
  });
}

/**
 * Returns the caller's active failure simulation and live topology overlay,
 * or null values when no simulation is currently active.
 */
export async function getActiveSimulation(
  ownerId: string,
): Promise<ActiveSimulationResult> {
  const scoped = buildOwnedScopeFilter(ownerId);
  const ownerObjId = new mongoose.Types.ObjectId(scoped.ownerId);

  const activeDoc = await IncidentModel.findOne({
    ownerId: ownerObjId,
    source: "SIMULATION",
    "simulation.status": "ACTIVE",
  })
    .select("incidentNumber status severity simulation impactSnapshot")
    .lean();

  if (!activeDoc || !activeDoc.simulation) {
    return { simulation: null, overlay: null };
  }

  const overlayResources = await loadOwnerOverlayResources(ownerObjId);
  const simulation = buildSimulationDto(activeDoc);
  const overlay = buildSimulationOverlay(
    overlayResources,
    simulation.targetResourceId,
    activeDoc.impactSnapshot.affectedResources,
  );

  return { simulation, overlay };
}

export async function listSimulations(
  ownerId: string,
  query: SimulationQueryInput,
): Promise<SimulationListResult> {
  const scoped = buildOwnedScopeFilter(ownerId);
  const ownerObjId = new mongoose.Types.ObjectId(scoped.ownerId);

  const mongoFilter: Record<string, unknown> = {
    ownerId: ownerObjId,
    source: "SIMULATION",
    simulation: { $exists: true },
  };

  if (query.status !== undefined) {
    mongoFilter["simulation.status"] = query.status;
  }

  const sortDirection: 1 | -1 = query.sortOrder === "asc" ? 1 : -1;
  const sort: Record<string, 1 | -1> = {
    "simulation.startedAt": sortDirection,
    _id: sortDirection,
  };
  const skip = (query.page - 1) * query.limit;

  const [docs, total] = await Promise.all([
    IncidentModel.find(mongoFilter)
      .select(
        "incidentNumber status severity simulation impactSnapshot.capturedAt impactSnapshot.totalAffected impactSnapshot.directlyAffected impactSnapshot.indirectlyAffected impactSnapshot.maximumDepth",
      )
      .sort(sort)
      .skip(skip)
      .limit(query.limit)
      .lean(),
    IncidentModel.countDocuments(mongoFilter),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    simulations: docs.map(buildSimulationDto),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasNextPage: query.page < totalPages,
      hasPreviousPage: query.page > 1 && totalPages > 0,
    },
  };
}

export async function getSimulationById(
  ownerId: string,
  simulationId: string,
): Promise<SimulationDetailResult> {
  const filter = buildOwnedResourceFilter(simulationId, ownerId);
  const simulationObjId = new mongoose.Types.ObjectId(filter._id);
  const ownerObjId = new mongoose.Types.ObjectId(filter.ownerId);

  const doc = await IncidentModel.findOne({
    _id: simulationObjId,
    ownerId: ownerObjId,
    source: "SIMULATION",
  })
    .select("incidentNumber status severity simulation impactSnapshot")
    .lean();

  if (!doc || !doc.simulation) {
    throw new AppError("Simulation not found", 404, "SIMULATION_NOT_FOUND");
  }

  const simulation = buildSimulationDto(doc);
  let overlay: SimulationOverlayResult | null = null;

  if (simulation.status === "ACTIVE") {
    const overlayResources = await loadOwnerOverlayResources(ownerObjId);
    overlay = buildSimulationOverlay(
      overlayResources,
      simulation.targetResourceId,
      doc.impactSnapshot.affectedResources,
    );
  }

  return {
    simulation,
    overlay,
    impactSnapshot: {
      capturedAt: doc.impactSnapshot.capturedAt.toISOString(),
      originResourceId: doc.impactSnapshot.originResourceId,
      originResourceName: doc.impactSnapshot.originResourceName,
      originEnvironment: doc.impactSnapshot.originEnvironment,
      originResourceType: doc.impactSnapshot.originResourceType,
      originProvider: doc.impactSnapshot.originProvider,
      totalAffected: doc.impactSnapshot.totalAffected,
      directlyAffected: doc.impactSnapshot.directlyAffected,
      indirectlyAffected: doc.impactSnapshot.indirectlyAffected,
      maximumDepth: doc.impactSnapshot.maximumDepth,
      affectedResources: doc.impactSnapshot.affectedResources.map((item) => ({
        resourceId: item.resourceId,
        name: item.name,
        distance: item.distance,
        impactType: item.impactType,
      })),
    },
  };
}

/**
 * Evaluates RootLens forward-BFS analysis with in-memory simulated failure injection
 * on the active simulation's target resource without modifying DB resource states
 * or misclassifying predicted IMPACTED overlays as confirmed unhealthy faults.
 */
export async function analyzeSimulationRootCause(
  ownerId: string,
  simulationId: string,
  resourceId: string,
): Promise<SimulationRootCauseResult> {
  const simFilter = buildOwnedResourceFilter(simulationId, ownerId);
  const resFilter = buildOwnedResourceFilter(resourceId, ownerId);
  const simulationObjId = new mongoose.Types.ObjectId(simFilter._id);
  const ownerObjId = new mongoose.Types.ObjectId(simFilter.ownerId);

  const simDoc = await IncidentModel.findOne({
    _id: simulationObjId,
    ownerId: ownerObjId,
    source: "SIMULATION",
  })
    .select("incidentNumber status severity simulation impactSnapshot")
    .lean();

  if (!simDoc || !simDoc.simulation) {
    throw new AppError("Simulation not found", 404, "SIMULATION_NOT_FOUND");
  }

  if (simDoc.simulation.status !== "ACTIVE") {
    throw new AppError(
      "Cannot run simulated root cause analysis on a recovered simulation",
      409,
      "SIMULATION_NOT_ACTIVE",
    );
  }

  const simulation = buildSimulationDto(simDoc);
  const { nodes, edges } = await loadOwnerInfrastructureGraph(ownerObjId);

  const selectedExists = nodes.some((node) => node.id === resFilter._id);
  if (!selectedExists) {
    throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
  }

  const analyzedAt = new Date().toISOString();
  const analysis = analyzeRootCause(resFilter._id, nodes, edges, {
    analyzedAt,
    simulatedFailure: {
      targetResourceId: simulation.targetResourceId,
      simulationId: simulation.id,
    },
  });

  const existingNodeIds = new Set(nodes.map((node) => node.id));
  const snapshotMissingCount = simDoc.impactSnapshot.affectedResources.filter(
    (item) => !existingNodeIds.has(item.resourceId),
  ).length;

  const evidenceLimitations: string[] = [
    `Simulation-aware analysis injects simulated CRITICAL state solely on target ${simulation.targetResourceSnapshot.name}; predicted IMPACTED dependents retain their recorded database health and are not assumed unhealthy without independent evidence.`,
    ...analysis.evidenceLimitations,
  ];

  if (snapshotMissingCount > 0) {
    evidenceLimitations.push(
      `${snapshotMissingCount} resource(s) from the frozen simulation impact snapshot no longer exist in current inventory; live dependency traversal reflects current infrastructure while the simulation snapshot remains preserved.`,
    );
  }

  return {
    simulation,
    analysis,
    evidenceLimitations,
  };
}

/**
 * Best-effort secondary append of a recovery timeline note respecting reserved
 * lifecycle capacity. Never throws or reverses a completed simulation recovery.
 */
async function tryAppendRecoveryTimelineNote(
  simulationObjId: mongoose.Types.ObjectId,
  ownerObjId: mongoose.Types.ObjectId,
  recoveredAt: Date,
  recoveryNote: string,
): Promise<boolean> {
  const reservedSlotsExpr = {
    $switch: {
      branches: [
        { case: { $eq: ["$status", "OPEN"] }, then: RESERVED_LIFECYCLE_SLOTS.OPEN },
        {
          case: { $eq: ["$status", "INVESTIGATING"] },
          then: RESERVED_LIFECYCLE_SLOTS.INVESTIGATING,
        },
        {
          case: { $eq: ["$status", "MITIGATED"] },
          then: RESERVED_LIFECYCLE_SLOTS.MITIGATED,
        },
        {
          case: { $eq: ["$status", "RESOLVED"] },
          then: RESERVED_LIFECYCLE_SLOTS.RESOLVED,
        },
      ],
      default: RESERVED_LIFECYCLE_SLOTS.OPEN,
    },
  };

  const recoveryTimelineEvent: IIncidentTimelineEvent = {
    id: new mongoose.Types.ObjectId().toString(),
    type: "NOTE_ADDED",
    timestamp: recoveredAt,
    actorId: ownerObjId,
    message: `[Simulation recovered] ${recoveryNote}`,
  };

  try {
    const timelineUpdated = await IncidentModel.findOneAndUpdate(
      {
        _id: simulationObjId,
        ownerId: ownerObjId,
        $expr: {
          $lte: [
            { $add: [{ $size: "$timeline" }, 1, reservedSlotsExpr] },
            MAX_INCIDENT_TIMELINE_EVENTS,
          ],
        },
      },
      { $push: { timeline: recoveryTimelineEvent } },
      { returnDocument: "after" },
    )
      .select("_id")
      .lean();

    return Boolean(timelineUpdated);
  } catch (error: unknown) {
    logger.warn(
      {
        simulationId: simulationObjId.toString(),
        errorName: error instanceof Error ? error.name : "UnknownError",
      },
      "Optional simulation recovery timeline note failed to append",
    );
    return false;
  }
}

/**
 * Atomically marks an ACTIVE simulation as RECOVERED, computes `durationMs`,
 * removes overlay participation, and attempts a best-effort timeline note append
 * without altering ResourceModel statuses or bypassing incident workflow resolution.
 */
export async function recoverSimulation(
  ownerId: string,
  simulationId: string,
  input: RecoverSimulationInput,
): Promise<SimulationRecoveryResult> {
  const filter = buildOwnedResourceFilter(simulationId, ownerId);
  const simulationObjId = new mongoose.Types.ObjectId(filter._id);
  const ownerObjId = new mongoose.Types.ObjectId(filter.ownerId);

  const current = await IncidentModel.findOne({
    _id: simulationObjId,
    ownerId: ownerObjId,
    source: "SIMULATION",
  })
    .select("simulation status")
    .lean();

  if (!current || !current.simulation) {
    throw new AppError("Simulation not found", 404, "SIMULATION_NOT_FOUND");
  }

  if (current.simulation.status === "RECOVERED") {
    throw new AppError(
      "Simulation has already been recovered",
      409,
      "SIMULATION_ALREADY_RECOVERED",
    );
  }

  const recoveredAt = new Date();
  const durationMs = Math.max(
    0,
    recoveredAt.getTime() - current.simulation.startedAt.getTime(),
  );

  const updated = await IncidentModel.findOneAndUpdate(
    {
      _id: simulationObjId,
      ownerId: ownerObjId,
      source: "SIMULATION",
      "simulation.status": "ACTIVE",
    },
    {
      $set: {
        "simulation.status": "RECOVERED",
        "simulation.recoveredAt": recoveredAt,
        "simulation.durationMs": durationMs,
        "simulation.recoveryNote": input.recoveryNote,
      },
    },
    { returnDocument: "after", runValidators: true },
  )
    .select("incidentNumber status severity simulation impactSnapshot")
    .lean();

  if (!updated || !updated.simulation) {
    const latest = await IncidentModel.findOne({
      _id: simulationObjId,
      ownerId: ownerObjId,
      source: "SIMULATION",
    })
      .select("simulation.status")
      .lean();

    if (!latest || !latest.simulation) {
      throw new AppError("Simulation not found", 404, "SIMULATION_NOT_FOUND");
    }

    throw new AppError(
      "Simulation has already been recovered",
      409,
      "SIMULATION_ALREADY_RECOVERED",
    );
  }

  const timelineNoteAppended = await tryAppendRecoveryTimelineNote(
    simulationObjId,
    ownerObjId,
    recoveredAt,
    input.recoveryNote,
  );

  const simulation = buildSimulationDto(updated);

  return {
    simulation,
    overlay: null,
    incidentStatus: updated.status,
    incidentRemainsOpen: updated.status !== "RESOLVED",
    timelineNoteAppended,
    note:
      updated.status === "RESOLVED"
        ? "Simulation overlay cleared. Associated incident is already RESOLVED."
        : "Simulation overlay cleared. Associated simulation incident remains active for explicit lifecycle resolution via the incident workflow.",
  };
}
