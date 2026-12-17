import {
  MAX_MONTHLY_COST_CENTS,
  RESOURCE_ENVIRONMENTS,
  RESOURCE_PROVIDERS,
  RESOURCE_STATUSES,
  RESOURCE_TYPES,
  type ResourceEnvironment,
  type ResourceMetadataValue,
  type ResourceProvider,
  type ResourceStatus,
  type ResourceType,
} from "@infralens/shared";
import mongoose, { type HydratedDocument, type Model } from "mongoose";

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
  tags: string[];
  metadata: Record<string, ResourceMetadataValue>;
  createdAt: Date;
  updatedAt: Date;
}

export type ResourceDocument = HydratedDocument<IResource>;

export interface ResourceDto {
  id: string;
  name: string;
  provider: ResourceProvider;
  type: ResourceType;
  environment: ResourceEnvironment;
  region: string;
  status: ResourceStatus;
  monthlyCostUsd: string;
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

// Enforces case-insensitive unique resource names per owner & environment,
// and serves ownerId / ownerId + environment prefix queries.
resourceSchema.index({ ownerId: 1, environment: 1, normalizedName: 1 }, { unique: true });

// Supports default paginated inventory listing sorted by newest first.
resourceSchema.index({ ownerId: 1, createdAt: -1, _id: -1 });

// Supports ownership-scoped status filtering and health analytics.
resourceSchema.index({ ownerId: 1, status: 1 });

// Supports ownership-scoped cloud provider filtering.
resourceSchema.index({ ownerId: 1, provider: 1 });

export const ResourceModel: Model<IResource> =
  (mongoose.models["Resource"] as Model<IResource> | undefined) ??
  mongoose.model<IResource>("Resource", resourceSchema);
