import {
  MAX_MONTHLY_COST_CENTS,
  RESOURCE_ENVIRONMENTS,
  RESOURCE_PROVIDERS,
  RESOURCE_SOURCES,
  RESOURCE_STATUSES,
  RESOURCE_SYNC_STATUSES,
  RESOURCE_TYPES,
  type CloudMonitoringStatus,
  type ResourceEnvironment,
  type ResourceMetadataValue,
  type ResourceProvider,
  type ResourceSource,
  type ResourceStatus,
  type ResourceSyncStatus,
  type ResourceType,
} from "@infralens/shared";
import mongoose, { type HydratedDocument, type Model } from "mongoose";
import type {
  IMonitoringHealthEvaluation,
  MonitoringCoverageStatus,
} from "./cloudMetricSnapshot.model.js";

export interface IResource {
  ownerId: mongoose.Types.ObjectId;
  name: string;
  normalizedName: string;
  provider: ResourceProvider;
  type: ResourceType;
  environment: ResourceEnvironment;
  region: string;
  status: ResourceStatus;
  description?: string;
  monthlyCostCents: number;
  costEstimateSet?: boolean;
  source: ResourceSource;
  cloudConnectionId?: mongoose.Types.ObjectId;
  cloudAccountId?: string;
  cloudScope?: string;
  externalResourceId?: string;
  externalResourceArn?: string;
  providerState?: string;
  syncStatus?: ResourceSyncStatus;
  lastSyncedAt?: Date;
  tags: string[];
  metadata: Record<string, ResourceMetadataValue>;
  createdAt: Date;
  updatedAt: Date;
}

export type ResourceDocument = HydratedDocument<IResource>;

export interface ResourceMonitoringMetricSummaryDto {
  id: string;
  label: string;
  latestValue: number | null;
  unit: string;
  hasData: boolean;
  stat: string;
  latestTimestamp?: string;
}

export interface ResourceMonitoringSummaryDto {
  hasSnapshot: boolean;
  observedStatus: CloudMonitoringStatus;
  lastEvaluatedStatus?: CloudMonitoringStatus;
  coverageStatus: MonitoringCoverageStatus | "NOT_MONITORED";
  stale: boolean;
  partialData: boolean;
  observedAt?: string;
  fetchedAt?: string;
  expiresAt?: string;
  s3StorageClassCoverageNote?: string;
  evaluations: IMonitoringHealthEvaluation[];
  metricsSummary: ResourceMonitoringMetricSummaryDto[];
}

export interface ResourceDto {
  id: string;
  name: string;
  provider: ResourceProvider;
  type: ResourceType;
  environment: ResourceEnvironment;
  region: string;
  status: ResourceStatus;
  monthlyCostUsd: string;
  costEstimateSet?: boolean;
  source: ResourceSource;
  cloudConnectionId?: string;
  externalResourceId?: string;
  externalResourceArn?: string;
  providerState?: string;
  syncStatus?: ResourceSyncStatus;
  lastSyncedAt?: string;
  monitoring?: ResourceMonitoringSummaryDto;
  description?: string;
  tags: string[];
  metadata: Record<string, ResourceMetadataValue>;
  createdAt: string;
  updatedAt: string;
}

function sanitizeSerializedResource(
  ret: Record<string, unknown>,
): Record<string, unknown> {
  delete ret["normalizedName"];
  delete ret["__v"];
  return ret;
}

const resourceSchema = new mongoose.Schema<IResource>(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    normalizedName: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    provider: {
      type: String,
      enum: RESOURCE_PROVIDERS,
      required: true,
    },
    type: {
      type: String,
      enum: RESOURCE_TYPES,
      required: true,
    },
    environment: {
      type: String,
      enum: RESOURCE_ENVIRONMENTS,
      required: true,
    },
    region: {
      type: String,
      required: true,
      trim: true,
      maxlength: 50,
    },
    status: {
      type: String,
      enum: RESOURCE_STATUSES,
      default: "UNKNOWN",
      required: true,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
      default: undefined,
    },
    monthlyCostCents: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: MAX_MONTHLY_COST_CENTS,
      validate: {
        validator: Number.isInteger,
        message: "monthlyCostCents must be an integer",
      },
    },
    costEstimateSet: {
      type: Boolean,
      default: undefined,
    },
    source: {
      type: String,
      enum: RESOURCE_SOURCES,
      required: true,
      default: "MANUAL",
      immutable: true,
    },
    cloudConnectionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "CloudConnection",
      default: undefined,
    },
    cloudAccountId: {
      type: String,
      trim: true,
      default: undefined,
    },
    cloudScope: {
      type: String,
      trim: true,
      default: undefined,
    },
    externalResourceId: {
      type: String,
      trim: true,
      default: undefined,
    },
    externalResourceArn: {
      type: String,
      trim: true,
      default: undefined,
    },
    providerState: {
      type: String,
      trim: true,
      default: undefined,
    },
    syncStatus: {
      type: String,
      enum: RESOURCE_SYNC_STATUSES,
      default: undefined,
    },
    lastSyncedAt: {
      type: Date,
      default: undefined,
    },
    tags: {
      type: [String],
      default: [],
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
    minimize: false,
    toJSON: {
      transform(_doc, ret) {
        return sanitizeSerializedResource(ret as unknown as Record<string, unknown>);
      },
    },
    toObject: {
      transform(_doc, ret) {
        return sanitizeSerializedResource(ret as unknown as Record<string, unknown>);
      },
    },
  },
);

// Enforces case-insensitive unique manual resource names per owner & environment
// without colliding with cloud-imported resources (which use stable cloud identity).
resourceSchema.index(
  { ownerId: 1, environment: 1, normalizedName: 1 },
  {
    name: "resource_manual_unique_name",
    unique: true,
    partialFilterExpression: { source: "MANUAL" },
  },
);

// Enforces unique cloud identity per owner, provider, cloud account, scope (region/global),
// resource type, and stable provider resource identifier.
resourceSchema.index(
  {
    ownerId: 1,
    provider: 1,
    cloudAccountId: 1,
    cloudScope: 1,
    type: 1,
    externalResourceId: 1,
  },
  {
    name: "resource_cloud_import_unique_identity",
    unique: true,
    partialFilterExpression: { source: "CLOUD_IMPORT" },
  },
);

resourceSchema.index({ ownerId: 1, cloudConnectionId: 1 });
resourceSchema.index({ ownerId: 1, source: 1 });

// Supports default paginated inventory listing sorted by newest first.
resourceSchema.index({ ownerId: 1, createdAt: -1, _id: -1 });

// Supports ownership-scoped status filtering and health analytics.
resourceSchema.index({ ownerId: 1, status: 1 });

// Supports ownership-scoped cloud provider filtering.
resourceSchema.index({ ownerId: 1, provider: 1 });

export const ResourceModel: Model<IResource> =
  (mongoose.models["Resource"] as Model<IResource> | undefined) ??
  mongoose.model<IResource>("Resource", resourceSchema);
