import {
  IMPACT_TYPES,
  INCIDENT_SEVERITIES,
  INCIDENT_SOURCES,
  INCIDENT_STATUSES,
  INCIDENT_TIMELINE_EVENT_TYPES,
  RESOURCE_ENVIRONMENTS,
  RESOURCE_PROVIDERS,
  RESOURCE_TYPES,
  SIMULATION_STATUSES,
  SIMULATION_TYPES,
  type ImpactType,
  type IncidentSeverity,
  type IncidentSource,
  type IncidentStatus,
  type IncidentTimelineEventType,
  type ResourceEnvironment,
  type ResourceProvider,
  type ResourceType,
  type SimulationStatus,
  type SimulationType,
} from "@infralens/shared";
import mongoose, { type HydratedDocument, type Model } from "mongoose";

export interface IOriginResourceSnapshot {
  id: string;
  name: string;
  environment: ResourceEnvironment;
  type: ResourceType;
  provider: ResourceProvider;
}

export interface IAffectedResourceSnapshotItem {
  resourceId: string;
  name: string;
  distance: number;
  impactType: ImpactType;
}

export interface IImpactSnapshot {
  capturedAt: Date;
  originResourceId: string;
  originResourceName: string;
  originEnvironment: ResourceEnvironment;
  originResourceType: ResourceType;
  originProvider: ResourceProvider;
  totalAffected: number;
  directlyAffected: number;
  indirectlyAffected: number;
  maximumDepth: number;
  affectedResources: IAffectedResourceSnapshotItem[];
}

export interface IIncidentTimelineEvent {
  id: string;
  type: IncidentTimelineEventType;
  timestamp: Date;
  actorId: mongoose.Types.ObjectId;
  message: string;
  previousStatus?: IncidentStatus;
  newStatus?: IncidentStatus;
}

export interface IIncidentSimulation {
  status: SimulationStatus;
  type: SimulationType;
  targetResourceId: mongoose.Types.ObjectId;
  targetResourceSnapshot: IOriginResourceSnapshot;
  startedAt: Date;
  recoveredAt?: Date;
  durationMs?: number;
  recoveryNote?: string;
}

export interface IncidentSimulationDto {
  status: SimulationStatus;
  type: SimulationType;
  targetResourceId: string;
  targetResourceSnapshot: IOriginResourceSnapshot;
  startedAt: string;
  recoveredAt?: string;
  durationMs?: number;
  recoveryNote?: string;
}

export interface IIncident {
  ownerId: mongoose.Types.ObjectId;
  incidentNumber: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  source: IncidentSource;
  simulation?: IIncidentSimulation;
  originResourceId: mongoose.Types.ObjectId;
  originResourceSnapshot: IOriginResourceSnapshot;
  impactSnapshot: IImpactSnapshot;
  timeline: IIncidentTimelineEvent[];
  openedAt: Date;
  investigationStartedAt?: Date;
  mitigatedAt?: Date;
  resolvedAt?: Date;
  resolutionSummary?: string;
  reopenedCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export type IncidentDocument = HydratedDocument<IIncident>;

export interface AffectedResourceSnapshotDto {
  resourceId: string;
  name: string;
  distance: number;
  impactType: ImpactType;
}

export interface ImpactSnapshotDto {
  capturedAt: string;
  originResourceId: string;
  originResourceName: string;
  originEnvironment: ResourceEnvironment;
  originResourceType: ResourceType;
  originProvider: ResourceProvider;
  totalAffected: number;
  directlyAffected: number;
  indirectlyAffected: number;
  maximumDepth: number;
  affectedResources: AffectedResourceSnapshotDto[];
}

export interface IncidentTimelineEventDto {
  id: string;
  type: IncidentTimelineEventType;
  timestamp: string;
  actorId: string;
  message: string;
  previousStatus?: IncidentStatus;
  newStatus?: IncidentStatus;
}

export interface IncidentSummaryDto {
  id: string;
  incidentNumber: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  source: IncidentSource;
  originResourceId: string;
  originResourceSnapshot: IOriginResourceSnapshot;
  impactSummary: {
    totalAffected: number;
    directlyAffected: number;
    indirectlyAffected: number;
    maximumDepth: number;
    capturedAt: string;
  };
  timelineCount: number;
  openedAt: string;
  investigationStartedAt?: string;
  mitigatedAt?: string;
  resolvedAt?: string;
  resolutionSummary?: string;
  reopenedCount: number;
  simulation?: IncidentSimulationDto;
  createdAt: string;
  updatedAt: string;
}

export interface IncidentDto {
  id: string;
  incidentNumber: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  source: IncidentSource;
  simulation?: IncidentSimulationDto;
  originResourceId: string;
  originResourceSnapshot: IOriginResourceSnapshot;
  impactSnapshot: ImpactSnapshotDto;
  timeline: IncidentTimelineEventDto[];
  openedAt: string;
  investigationStartedAt?: string;
  mitigatedAt?: string;
  resolvedAt?: string;
  resolutionSummary?: string;
  reopenedCount: number;
  createdAt: string;
  updatedAt: string;
}

const originResourceSnapshotSchema = new mongoose.Schema<IOriginResourceSnapshot>(
  {
    id: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    environment: { type: String, enum: RESOURCE_ENVIRONMENTS, required: true },
    type: { type: String, enum: RESOURCE_TYPES, required: true },
    provider: { type: String, enum: RESOURCE_PROVIDERS, required: true },
  },
  { _id: false },
);

const affectedResourceSnapshotItemSchema =
  new mongoose.Schema<IAffectedResourceSnapshotItem>(
    {
      resourceId: { type: String, required: true, trim: true },
      name: { type: String, required: true, trim: true },
      distance: { type: Number, required: true, min: 1 },
      impactType: { type: String, enum: IMPACT_TYPES, required: true },
    },
    { _id: false },
  );

const impactSnapshotSchema = new mongoose.Schema<IImpactSnapshot>(
  {
    capturedAt: { type: Date, required: true, immutable: true },
    originResourceId: { type: String, required: true, immutable: true },
    originResourceName: { type: String, required: true, trim: true, immutable: true },
    originEnvironment: {
      type: String,
      enum: RESOURCE_ENVIRONMENTS,
      required: true,
      immutable: true,
    },
    originResourceType: {
      type: String,
      enum: RESOURCE_TYPES,
      required: true,
      immutable: true,
    },
    originProvider: {
      type: String,
      enum: RESOURCE_PROVIDERS,
      required: true,
      immutable: true,
    },
    totalAffected: { type: Number, required: true, min: 0, immutable: true },
    directlyAffected: { type: Number, required: true, min: 0, immutable: true },
    indirectlyAffected: { type: Number, required: true, min: 0, immutable: true },
    maximumDepth: { type: Number, required: true, min: 0, immutable: true },
    affectedResources: {
      type: [affectedResourceSnapshotItemSchema],
      required: true,
      default: [],
      immutable: true,
    },
  },
  { _id: false },
);

const incidentTimelineEventSchema = new mongoose.Schema<IIncidentTimelineEvent>(
  {
    id: { type: String, required: true, trim: true },
    type: { type: String, enum: INCIDENT_TIMELINE_EVENT_TYPES, required: true },
    timestamp: { type: Date, required: true },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    message: { type: String, required: true, trim: true, maxlength: 2100 },
    previousStatus: { type: String, enum: INCIDENT_STATUSES, default: undefined },
    newStatus: { type: String, enum: INCIDENT_STATUSES, default: undefined },
  },
  { _id: false },
);

const incidentSimulationSchema = new mongoose.Schema<IIncidentSimulation>(
  {
    status: {
      type: String,
      enum: SIMULATION_STATUSES,
      required: true,
    },
    type: {
      type: String,
      enum: SIMULATION_TYPES,
      required: true,
      immutable: true,
    },
    targetResourceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Resource",
      required: true,
      immutable: true,
    },
    targetResourceSnapshot: {
      type: originResourceSnapshotSchema,
      required: true,
      immutable: true,
    },
    startedAt: {
      type: Date,
      required: true,
      immutable: true,
    },
    recoveredAt: {
      type: Date,
      default: undefined,
    },
    durationMs: {
      type: Number,
      min: 0,
      default: undefined,
    },
    recoveryNote: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: undefined,
    },
  },
  { _id: false },
);

function sanitizeSerializedIncident(
  ret: Record<string, unknown>,
): Record<string, unknown> {
  delete ret["__v"];
  return ret;
}

const incidentSchema = new mongoose.Schema<IIncident>(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    incidentNumber: {
      type: String,
      required: true,
      immutable: true,
      trim: true,
      maxlength: 32,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: 150,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      minlength: 10,
      maxlength: 2000,
    },
    severity: {
      type: String,
      enum: INCIDENT_SEVERITIES,
      required: true,
    },
    status: {
      type: String,
      enum: INCIDENT_STATUSES,
      default: "OPEN",
      required: true,
    },
    source: {
      type: String,
      enum: INCIDENT_SOURCES,
      default: "MANUAL",
      required: true,
      immutable: true,
    },
    simulation: {
      type: incidentSimulationSchema,
      default: undefined,
    },
    originResourceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Resource",
      required: true,
      immutable: true,
    },
    originResourceSnapshot: {
      type: originResourceSnapshotSchema,
      required: true,
      immutable: true,
    },
    impactSnapshot: {
      type: impactSnapshotSchema,
      required: true,
      immutable: true,
    },
    timeline: {
      type: [incidentTimelineEventSchema],
      required: true,
      default: [],
    },
    openedAt: {
      type: Date,
      required: true,
      immutable: true,
    },
    investigationStartedAt: {
      type: Date,
      default: undefined,
    },
    mitigatedAt: {
      type: Date,
      default: undefined,
    },
    resolvedAt: {
      type: Date,
      default: undefined,
    },
    resolutionSummary: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: undefined,
    },
    reopenedCount: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: "reopenedCount must be an integer",
      },
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        return sanitizeSerializedIncident(ret as unknown as Record<string, unknown>);
      },
    },
    toObject: {
      transform(_doc, ret) {
        return sanitizeSerializedIncident(ret as unknown as Record<string, unknown>);
      },
    },
  },
);

// Enforces unique human-friendly incident numbers (e.g., INC-0001) per owner.
incidentSchema.index({ ownerId: 1, incidentNumber: 1 }, { unique: true });

// Supports default paginated listing sorted stably by creation date.
incidentSchema.index({ ownerId: 1, createdAt: -1, _id: -1 });

// Supports owner-scoped status filtering and active/resolved analytics queries.
incidentSchema.index({ ownerId: 1, status: 1, createdAt: -1 });

// Supports owner-scoped severity filtering and critical incident queries.
incidentSchema.index({ ownerId: 1, severity: 1, createdAt: -1 });

// Supports owner-scoped origin resource history queries.
incidentSchema.index({ ownerId: 1, originResourceId: 1, createdAt: -1 });

// Supports source-filtered incident listing & analytics (MANUAL vs SIMULATION).
incidentSchema.index({ ownerId: 1, source: 1, createdAt: -1, _id: -1 });

// Supports simulation history pagination & status filtering.
incidentSchema.index({
  ownerId: 1,
  "simulation.status": 1,
  "simulation.startedAt": -1,
  _id: -1,
});

// Enforces at most one ACTIVE simulation per owner atomically at the DB layer.
incidentSchema.index(
  { ownerId: 1 },
  {
    unique: true,
    name: "unique_active_simulation_per_owner",
    partialFilterExpression: { "simulation.status": "ACTIVE" },
  },
);

export const IncidentModel: Model<IIncident> =
  (mongoose.models["Incident"] as Model<IIncident> | undefined) ??
  mongoose.model<IIncident>("Incident", incidentSchema);
