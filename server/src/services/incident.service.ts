import {
  INCIDENT_SEVERITIES,
  MAX_INCIDENT_SNAPSHOT_AFFECTED_RESOURCES,
  MAX_INCIDENT_TIMELINE_EVENTS,
  type CreateIncidentInput,
  type CreateIncidentNoteInput,
  type IncidentQueryInput,
  type IncidentSeverity,
  type IncidentSource,
  type IncidentStatsQueryInput,
  type UpdateIncidentStatusInput,
} from "@infralens/shared";
import mongoose from "mongoose";
import { AppError } from "../errors/AppError.js";
import { generateNextIncidentNumber } from "../models/counter.model.js";
import {
  IncidentModel,
  type IImpactSnapshot,
  type IIncident,
  type IIncidentSimulation,
  type IIncidentTimelineEvent,
  type IncidentDto,
  type IncidentSimulationDto,
  type IncidentSummaryDto,
  type IncidentTimelineEventDto,
} from "../models/incident.model.js";
import { ResourceModel } from "../models/resource.model.js";
import {
  buildOwnedResourceFilter,
  buildOwnedScopeFilter,
} from "../utils/authorization.js";
import {
  getRequiredTransitionTimelineSlots,
  getReservedLifecycleSlots,
  RESERVED_LIFECYCLE_SLOTS,
  validateIncidentTransition,
} from "../utils/incidentLifecycle.js";
import { withOwnerLock } from "../utils/ownerLock.js";
import { getFailureImpactAnalysis } from "./dependency.service.js";
import type { PaginationMeta } from "./resource.service.js";

export interface IncidentListResult {
  incidents: IncidentSummaryDto[];
  pagination: PaginationMeta;
}

export interface IncidentTimelineResult {
  incidentId: string;
  incidentNumber: string;
  timeline: IncidentTimelineEventDto[];
}

export interface IncidentNoteResult {
  incidentId: string;
  timelineCount: number;
  event: IncidentTimelineEventDto;
}

export interface IncidentStatsResult {
  totalIncidents: number;
  activeIncidents: number;
  openIncidents: number;
  investigatingIncidents: number;
  mitigatedIncidents: number;
  resolvedIncidents: number;
  activeCriticalIncidents: number;
  severityDistribution: Record<IncidentSeverity, number>;
  meanTimeToResolutionMs: number | null;
}

type IncidentRecord = IIncident & { _id: mongoose.Types.ObjectId };
type IncidentListProjection = Omit<IncidentRecord, "impactSnapshot"> & {
  impactSnapshot: Omit<IImpactSnapshot, "affectedResources">;
};

interface IncidentStatsSummaryBucket {
  totalIncidents: number;
  activeIncidents: number;
  openIncidents: number;
  investigatingIncidents: number;
  mitigatedIncidents: number;
  resolvedIncidents: number;
  activeCriticalIncidents: number;
}

interface IncidentMttrBucket {
  avgDurationMs: number | null;
}

interface SeverityBucket {
  _id: IncidentSeverity;
  count: number;
}

interface IncidentStatsFacetResult {
  summary: IncidentStatsSummaryBucket[];
  mttr: IncidentMttrBucket[];
  bySeverity: SeverityBucket[];
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toTimelineEventDto(event: IIncidentTimelineEvent): IncidentTimelineEventDto {
  return {
    id: event.id,
    type: event.type,
    timestamp: event.timestamp.toISOString(),
    actorId: event.actorId.toString(),
    message: event.message,
    ...(event.previousStatus !== undefined && {
      previousStatus: event.previousStatus,
    }),
    ...(event.newStatus !== undefined && { newStatus: event.newStatus }),
  };
}

function sortTimelineChronologically(
  events: readonly IIncidentTimelineEvent[],
): IncidentTimelineEventDto[] {
  return events
    .map((event, index) => ({ event, index }))
    .sort(
      (a, b) =>
        a.event.timestamp.getTime() - b.event.timestamp.getTime() || a.index - b.index,
    )
    .map(({ event }) => toTimelineEventDto(event));
}

export function toSimulationDto(simulation: IIncidentSimulation): IncidentSimulationDto {
  return {
    status: simulation.status,
    type: simulation.type,
    targetResourceId: simulation.targetResourceId.toString(),
    targetResourceSnapshot: {
      id: simulation.targetResourceSnapshot.id,
      name: simulation.targetResourceSnapshot.name,
      environment: simulation.targetResourceSnapshot.environment,
      type: simulation.targetResourceSnapshot.type,
      provider: simulation.targetResourceSnapshot.provider,
    },
    startedAt: simulation.startedAt.toISOString(),
    ...(simulation.recoveredAt !== undefined && {
      recoveredAt: simulation.recoveredAt.toISOString(),
    }),
    ...(simulation.durationMs !== undefined && { durationMs: simulation.durationMs }),
    ...(simulation.recoveryNote !== undefined && {
      recoveryNote: simulation.recoveryNote,
    }),
  };
}

function toIncidentSummaryDto(doc: IncidentListProjection): IncidentSummaryDto {
  return {
    id: doc._id.toString(),
    incidentNumber: doc.incidentNumber,
    title: doc.title,
    description: doc.description,
    severity: doc.severity,
    status: doc.status,
    source: doc.source,
    ...(doc.simulation !== undefined && {
      simulation: toSimulationDto(doc.simulation),
    }),
    originResourceId: doc.originResourceId.toString(),
    originResourceSnapshot: {
      id: doc.originResourceSnapshot.id,
      name: doc.originResourceSnapshot.name,
      environment: doc.originResourceSnapshot.environment,
      type: doc.originResourceSnapshot.type,
      provider: doc.originResourceSnapshot.provider,
    },
    impactSummary: {
      totalAffected: doc.impactSnapshot.totalAffected,
      directlyAffected: doc.impactSnapshot.directlyAffected,
      indirectlyAffected: doc.impactSnapshot.indirectlyAffected,
      maximumDepth: doc.impactSnapshot.maximumDepth,
      capturedAt: doc.impactSnapshot.capturedAt.toISOString(),
    },
    timelineCount: doc.timeline.length,
    openedAt: doc.openedAt.toISOString(),
    ...(doc.investigationStartedAt !== undefined && {
      investigationStartedAt: doc.investigationStartedAt.toISOString(),
    }),
    ...(doc.mitigatedAt !== undefined && {
      mitigatedAt: doc.mitigatedAt.toISOString(),
    }),
    ...(doc.resolvedAt !== undefined && {
      resolvedAt: doc.resolvedAt.toISOString(),
    }),
    ...(doc.resolutionSummary !== undefined && {
      resolutionSummary: doc.resolutionSummary,
    }),
    reopenedCount: doc.reopenedCount,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export function toIncidentDto(doc: IncidentRecord): IncidentDto {
  return {
    id: doc._id.toString(),
    incidentNumber: doc.incidentNumber,
    title: doc.title,
    description: doc.description,
    severity: doc.severity,
    status: doc.status,
    source: doc.source,
    ...(doc.simulation !== undefined && {
      simulation: toSimulationDto(doc.simulation),
    }),
    originResourceId: doc.originResourceId.toString(),
    originResourceSnapshot: {
      id: doc.originResourceSnapshot.id,
      name: doc.originResourceSnapshot.name,
      environment: doc.originResourceSnapshot.environment,
      type: doc.originResourceSnapshot.type,
      provider: doc.originResourceSnapshot.provider,
    },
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
    timeline: sortTimelineChronologically(doc.timeline),
    openedAt: doc.openedAt.toISOString(),
    ...(doc.investigationStartedAt !== undefined && {
      investigationStartedAt: doc.investigationStartedAt.toISOString(),
    }),
    ...(doc.mitigatedAt !== undefined && {
      mitigatedAt: doc.mitigatedAt.toISOString(),
    }),
    ...(doc.resolvedAt !== undefined && {
      resolvedAt: doc.resolvedAt.toISOString(),
    }),
    ...(doc.resolutionSummary !== undefined && {
      resolutionSummary: doc.resolutionSummary,
    }),
    reopenedCount: doc.reopenedCount,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export interface InternalIncidentCreationOptions {
  ownerObjId: mongoose.Types.ObjectId;
  normalizedOwnerId: string;
  originObjId: mongoose.Types.ObjectId;
  normalizedOriginId: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  source: IncidentSource;
  timelineMessage?: (incidentNumber: string, resourceName: string) => string;
  simulationBuilder?: (
    now: Date,
    originSnapshot: {
      id: string;
      name: string;
      environment: IImpactSnapshot["originEnvironment"];
      type: IImpactSnapshot["originResourceType"];
      provider: IImpactSnapshot["originProvider"];
    },
  ) => IIncidentSimulation;
}

/**
 * Shared atomic incident + BFS snapshot creation helper.
 * Caller MUST already hold the per-owner `withOwnerLock` to avoid nested lock deadlocks.
 */
export async function createIncidentWithinOwnerLock(
  options: InternalIncidentCreationOptions,
): Promise<IncidentDto> {
  const originResource = await ResourceModel.findOne({
    _id: options.originObjId,
    ownerId: options.ownerObjId,
  })
    .select("name environment type provider")
    .lean();

  if (!originResource) {
    throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
  }

  const impact = await getFailureImpactAnalysis(
    options.normalizedOwnerId,
    options.normalizedOriginId,
  );

  if (impact.affectedResources.length > MAX_INCIDENT_SNAPSHOT_AFFECTED_RESOURCES) {
    throw new AppError(
      `Failure impact snapshot exceeds maximum supported size of ${MAX_INCIDENT_SNAPSHOT_AFFECTED_RESOURCES} affected resources and was not truncated`,
      422,
      "IMPACT_SNAPSHOT_LIMIT_EXCEEDED",
    );
  }

  const incidentNumber = await generateNextIncidentNumber(options.ownerObjId);
  const now = new Date();

  const originSnapshot = {
    id: options.normalizedOriginId,
    name: originResource.name,
    environment: originResource.environment,
    type: originResource.type,
    provider: originResource.provider,
  };

  const initialEvent: IIncidentTimelineEvent = {
    id: new mongoose.Types.ObjectId().toString(),
    type: "INCIDENT_CREATED",
    timestamp: now,
    actorId: options.ownerObjId,
    message: options.timelineMessage
      ? options.timelineMessage(incidentNumber, originResource.name)
      : `Incident ${incidentNumber} opened for ${originResource.name}`,
    newStatus: "OPEN",
  };

  const simulation = options.simulationBuilder?.(now, originSnapshot);

  const created = await IncidentModel.create({
    ownerId: options.ownerObjId,
    incidentNumber,
    title: options.title,
    description: options.description,
    severity: options.severity,
    status: "OPEN",
    source: options.source,
    ...(simulation !== undefined && { simulation }),
    originResourceId: options.originObjId,
    originResourceSnapshot: originSnapshot,
    impactSnapshot: {
      capturedAt: now,
      originResourceId: originSnapshot.id,
      originResourceName: originSnapshot.name,
      originEnvironment: originSnapshot.environment,
      originResourceType: originSnapshot.type,
      originProvider: originSnapshot.provider,
      totalAffected: impact.summary.totalAffected,
      directlyAffected: impact.summary.directlyAffected,
      indirectlyAffected: impact.summary.indirectlyAffected,
      maximumDepth: impact.summary.maximumDepth,
      affectedResources: impact.affectedResources.map((item) => ({
        resourceId: item.id,
        name: item.name,
        distance: item.distance,
        impactType: item.impactType,
      })),
    },
    timeline: [initialEvent],
    openedAt: now,
    reopenedCount: 0,
  });

  return toIncidentDto(created);
}

/**
 * Registers a manual incident against an owned resource and captures an
 * immutable BFS failure impact snapshot at creation time.
 */
export async function createIncident(
  ownerId: string,
  input: CreateIncidentInput,
): Promise<IncidentDto> {
  const { _id: normalizedOriginId, ownerId: normalizedOwnerId } =
    buildOwnedResourceFilter(input.originResourceId, ownerId);

  const ownerObjId = new mongoose.Types.ObjectId(normalizedOwnerId);
  const originObjId = new mongoose.Types.ObjectId(normalizedOriginId);

  // Serialize snapshot capture against in-process graph mutations without
  // acquiring a nested lock (getFailureImpactAnalysis does not call withOwnerLock).
  return withOwnerLock(normalizedOwnerId, () =>
    createIncidentWithinOwnerLock({
      ownerObjId,
      normalizedOwnerId,
      originObjId,
      normalizedOriginId,
      title: input.title,
      description: input.description,
      severity: input.severity,
      source: "MANUAL",
    }),
  );
}

export async function listIncidents(
  ownerId: string,
  query: IncidentQueryInput,
): Promise<IncidentListResult> {
  const extraFilter: Record<string, unknown> = {};

  if (query.severity !== undefined) {
    extraFilter["severity"] = query.severity;
  }

  if (query.status !== undefined) {
    extraFilter["status"] = query.status;
  }

  if (query.source !== undefined) {
    extraFilter["source"] = query.source;
  }

  if (query.originResourceId !== undefined) {
    extraFilter["originResourceId"] = new mongoose.Types.ObjectId(query.originResourceId);
  }

  if (query.search !== undefined) {
    const searchRegex = new RegExp(escapeRegex(query.search), "i");
    extraFilter["$or"] = [{ title: searchRegex }, { incidentNumber: searchRegex }];
  }

  const scopedFilter = buildOwnedScopeFilter<Record<string, unknown>>(
    ownerId,
    extraFilter,
  );
  const mongoFilter: Record<string, unknown> = {
    ...scopedFilter,
    ownerId: new mongoose.Types.ObjectId(scopedFilter.ownerId),
  };

  const sortDirection: 1 | -1 = query.sortOrder === "asc" ? 1 : -1;
  const sort: Record<string, 1 | -1> = {
    createdAt: sortDirection,
    _id: sortDirection,
  };
  const skip = (query.page - 1) * query.limit;

  const [docs, total] = await Promise.all([
    IncidentModel.find(mongoFilter, { "impactSnapshot.affectedResources": 0 })
      .sort(sort)
      .skip(skip)
      .limit(query.limit)
      .lean(),
    IncidentModel.countDocuments(mongoFilter),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    incidents: docs.map(toIncidentSummaryDto),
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

export async function getIncidentById(
  ownerId: string,
  incidentId: string,
): Promise<IncidentDto> {
  const filter = buildOwnedResourceFilter(incidentId, ownerId);
  const doc = await IncidentModel.findOne({
    _id: new mongoose.Types.ObjectId(filter._id),
    ownerId: new mongoose.Types.ObjectId(filter.ownerId),
  }).lean();

  if (!doc) {
    throw new AppError("Incident not found", 404, "INCIDENT_NOT_FOUND");
  }

  return toIncidentDto(doc);
}

export async function getIncidentTimeline(
  ownerId: string,
  incidentId: string,
): Promise<IncidentTimelineResult> {
  const filter = buildOwnedResourceFilter(incidentId, ownerId);
  const doc = await IncidentModel.findOne({
    _id: new mongoose.Types.ObjectId(filter._id),
    ownerId: new mongoose.Types.ObjectId(filter.ownerId),
  })
    .select("incidentNumber timeline")
    .lean();

  if (!doc) {
    throw new AppError("Incident not found", 404, "INCIDENT_NOT_FOUND");
  }

  return {
    incidentId: doc._id.toString(),
    incidentNumber: doc.incidentNumber,
    timeline: sortTimelineChronologically(doc.timeline),
  };
}

/**
 * Performs an optimistic-concurrency atomic status transition paired with
 * its append-only timeline event in a single MongoDB update.
 */
export async function transitionIncidentStatus(
  ownerId: string,
  incidentId: string,
  input: UpdateIncidentStatusInput,
): Promise<IncidentDto> {
  const filter = buildOwnedResourceFilter(incidentId, ownerId);
  const incidentObjId = new mongoose.Types.ObjectId(filter._id);
  const ownerObjId = new mongoose.Types.ObjectId(filter.ownerId);

  const current = await IncidentModel.findOne({
    _id: incidentObjId,
    ownerId: ownerObjId,
  })
    .select("status reopenedCount timeline")
    .lean();

  if (!current) {
    throw new AppError("Incident not found", 404, "INCIDENT_NOT_FOUND");
  }

  const outcome = validateIncidentTransition(current.status, input.status, {
    ...(input.resolutionSummary !== undefined && {
      resolutionSummary: input.resolutionSummary,
    }),
    ...(input.reason !== undefined && { reason: input.reason }),
  });

  const requiredSlots = getRequiredTransitionTimelineSlots(outcome.newStatus);

  if (current.timeline.length + requiredSlots > MAX_INCIDENT_TIMELINE_EVENTS) {
    throw new AppError(
      outcome.isReopen
        ? `Insufficient remaining timeline capacity to reopen incident (requires ${requiredSlots} slots for reopen, mitigation, and resolution)`
        : `Incident timeline has reached maximum capacity (${MAX_INCIDENT_TIMELINE_EVENTS} events)`,
      409,
      "TIMELINE_LIMIT_REACHED",
    );
  }

  const now = new Date();
  const timelineEvent: IIncidentTimelineEvent = {
    id: new mongoose.Types.ObjectId().toString(),
    type: outcome.eventType,
    timestamp: now,
    actorId: ownerObjId,
    message: outcome.eventMessage,
    previousStatus: outcome.previousStatus,
    newStatus: outcome.newStatus,
  };

  const setFields: Record<string, unknown> = {
    status: outcome.newStatus,
  };
  const unsetFields: Record<string, 1> = {};

  if (outcome.isReopen) {
    setFields["investigationStartedAt"] = now;
    unsetFields["resolvedAt"] = 1;
    unsetFields["mitigatedAt"] = 1;
    unsetFields["resolutionSummary"] = 1;
  } else if (outcome.newStatus === "INVESTIGATING") {
    setFields["investigationStartedAt"] = now;
  } else if (outcome.newStatus === "MITIGATED") {
    setFields["mitigatedAt"] = now;
  } else if (outcome.newStatus === "RESOLVED") {
    setFields["resolvedAt"] = now;
    setFields["resolutionSummary"] = outcome.resolutionSummary;
  }

  const updateDoc: Record<string, unknown> = {
    $set: setFields,
    $push: { timeline: timelineEvent },
    ...(Object.keys(unsetFields).length > 0 && { $unset: unsetFields }),
    ...(outcome.isReopen && { $inc: { reopenedCount: 1 } }),
  };

  const updated = await IncidentModel.findOneAndUpdate(
    {
      _id: incidentObjId,
      ownerId: ownerObjId,
      status: current.status,
      reopenedCount: current.reopenedCount,
      $expr: {
        $lte: [
          { $add: [{ $size: "$timeline" }, requiredSlots] },
          MAX_INCIDENT_TIMELINE_EVENTS,
        ],
      },
    },
    updateDoc,
    { returnDocument: "after", runValidators: true },
  ).lean();

  if (!updated) {
    const latest = await IncidentModel.findOne({
      _id: incidentObjId,
      ownerId: ownerObjId,
    })
      .select("status reopenedCount timeline")
      .lean();

    if (!latest) {
      throw new AppError("Incident not found", 404, "INCIDENT_NOT_FOUND");
    }

    if (
      latest.status !== current.status ||
      latest.reopenedCount !== current.reopenedCount
    ) {
      throw new AppError(
        `Incident status changed concurrently to ${latest.status}; refresh and retry`,
        409,
        "CONCURRENT_STATUS_TRANSITION",
      );
    }

    if (latest.timeline.length + requiredSlots > MAX_INCIDENT_TIMELINE_EVENTS) {
      throw new AppError(
        outcome.isReopen
          ? `Insufficient remaining timeline capacity to reopen incident (requires ${requiredSlots} slots for reopen, mitigation, and resolution)`
          : `Incident timeline has reached maximum capacity (${MAX_INCIDENT_TIMELINE_EVENTS} events)`,
        409,
        "TIMELINE_LIMIT_REACHED",
      );
    }

    throw new AppError(
      "Incident could not be updated due to a concurrent modification; refresh and retry",
      409,
      "CONCURRENT_STATUS_TRANSITION",
    );
  }

  return toIncidentDto(updated);
}

/**
 * Atomically appends an investigation note event to an owned incident timeline
 * while preserving reserved slots for future lifecycle transitions.
 */
export async function addInvestigationNote(
  ownerId: string,
  incidentId: string,
  input: CreateIncidentNoteInput,
): Promise<IncidentNoteResult> {
  const filter = buildOwnedResourceFilter(incidentId, ownerId);
  const incidentObjId = new mongoose.Types.ObjectId(filter._id);
  const ownerObjId = new mongoose.Types.ObjectId(filter.ownerId);

  const noteEvent: IIncidentTimelineEvent = {
    id: new mongoose.Types.ObjectId().toString(),
    type: "NOTE_ADDED",
    timestamp: new Date(),
    actorId: ownerObjId,
    message: input.message,
  };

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

  const updated = await IncidentModel.findOneAndUpdate(
    {
      _id: incidentObjId,
      ownerId: ownerObjId,
      $expr: {
        $lte: [
          { $add: [{ $size: "$timeline" }, 1, reservedSlotsExpr] },
          MAX_INCIDENT_TIMELINE_EVENTS,
        ],
      },
    },
    { $push: { timeline: noteEvent } },
    { returnDocument: "after", runValidators: true },
  ).lean();

  if (!updated) {
    const latest = await IncidentModel.findOne({
      _id: incidentObjId,
      ownerId: ownerObjId,
    })
      .select("status")
      .lean();

    if (!latest) {
      throw new AppError("Incident not found", 404, "INCIDENT_NOT_FOUND");
    }

    const reservedSlots = getReservedLifecycleSlots(latest.status);
    throw new AppError(
      reservedSlots > 0
        ? `Cannot add investigation note: remaining timeline capacity (${reservedSlots} slot(s)) is reserved for ${latest.status} lifecycle transitions`
        : `Incident timeline has reached the maximum capacity of ${MAX_INCIDENT_TIMELINE_EVENTS} events`,
      409,
      "TIMELINE_LIMIT_REACHED",
    );
  }

  return {
    incidentId: updated._id.toString(),
    timelineCount: updated.timeline.length,
    event: toTimelineEventDto(noteEvent),
  };
}

/**
 * Aggregates owner-scoped incident counts, severity distribution, and MTTR
 * directly inside MongoDB without loading full incident documents into Node.js.
 *
 * Defaults to `source: "MANUAL"` so practice failure simulations do not pollute
 * operational incident counts or MTTR unless `?source=SIMULATION` is requested.
 */
export async function getIncidentStats(
  ownerId: string,
  query: IncidentStatsQueryInput = {},
): Promise<IncidentStatsResult> {
  const scopedFilter = buildOwnedScopeFilter(ownerId);
  const ownerObjId = new mongoose.Types.ObjectId(scopedFilter.ownerId);
  const sourceFilter: IncidentSource = query.source ?? "MANUAL";

  const [facet] = await IncidentModel.aggregate<IncidentStatsFacetResult>([
    {
      $match: {
        ownerId: ownerObjId,
        source: sourceFilter,
      },
    },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              totalIncidents: { $sum: 1 },
              activeIncidents: {
                $sum: { $cond: [{ $ne: ["$status", "RESOLVED"] }, 1, 0] },
              },
              openIncidents: {
                $sum: { $cond: [{ $eq: ["$status", "OPEN"] }, 1, 0] },
              },
              investigatingIncidents: {
                $sum: { $cond: [{ $eq: ["$status", "INVESTIGATING"] }, 1, 0] },
              },
              mitigatedIncidents: {
                $sum: { $cond: [{ $eq: ["$status", "MITIGATED"] }, 1, 0] },
              },
              resolvedIncidents: {
                $sum: { $cond: [{ $eq: ["$status", "RESOLVED"] }, 1, 0] },
              },
              activeCriticalIncidents: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $ne: ["$status", "RESOLVED"] },
                        { $eq: ["$severity", "P1"] },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
            },
          },
        ],
        mttr: [
          {
            $match: {
              status: "RESOLVED",
              resolvedAt: { $type: "date" },
              openedAt: { $type: "date" },
            },
          },
          {
            $group: {
              _id: null,
              avgDurationMs: {
                $avg: { $subtract: ["$resolvedAt", "$openedAt"] },
              },
            },
          },
        ],
        bySeverity: [
          {
            $group: {
              _id: "$severity",
              count: { $sum: 1 },
            },
          },
        ],
      },
    },
  ]);

  const summary = facet?.summary[0];
  const rawMttr = facet?.mttr[0]?.avgDurationMs;

  const severityDistribution: Record<IncidentSeverity, number> = {
    P1: 0,
    P2: 0,
    P3: 0,
    P4: 0,
  };
  for (const bucket of facet?.bySeverity ?? []) {
    if (INCIDENT_SEVERITIES.includes(bucket._id)) {
      severityDistribution[bucket._id] = bucket.count;
    }
  }

  return {
    totalIncidents: summary?.totalIncidents ?? 0,
    activeIncidents: summary?.activeIncidents ?? 0,
    openIncidents: summary?.openIncidents ?? 0,
    investigatingIncidents: summary?.investigatingIncidents ?? 0,
    mitigatedIncidents: summary?.mitigatedIncidents ?? 0,
    resolvedIncidents: summary?.resolvedIncidents ?? 0,
    activeCriticalIncidents: summary?.activeCriticalIncidents ?? 0,
    severityDistribution,
    meanTimeToResolutionMs: rawMttr === null || rawMttr === undefined ? null : rawMttr,
  };
}
