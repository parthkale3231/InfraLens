import {
  ACTIVE_CLOUD_PROVIDERS,
  AWS_ACCOUNT_ID_PATTERN,
  AWS_IAM_ROLE_ARN_PATTERN,
  AWS_REGION_PATTERN,
  CLOUD_CONNECTION_STATUSES,
  type ActiveCloudProvider,
  type CloudConnectionStatus,
} from "@infralens/shared";
import crypto from "node:crypto";
import mongoose, { type HydratedDocument, type Model } from "mongoose";

export interface ICloudSyncSummary {
  discovered: number;
  imported: number;
  updated: number;
  unchanged: number;
  stale: number;
  failed: number;
  skipped: number;
}

export interface ICloudConnection {
  ownerId: mongoose.Types.ObjectId;
  provider: ActiveCloudProvider;
  displayName: string;
  accountId?: string;
  roleArn?: string;
  externalId: string;
  regions: string[];
  status: CloudConnectionStatus;
  lastVerifiedAt?: Date;
  lastSyncAt?: Date;
  lastSuccessfulSyncAt?: Date;
  lastSyncSummary?: ICloudSyncSummary;
  lastErrorCode?: string;
  lastErrorMessage?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CloudConnectionDocument = HydratedDocument<ICloudConnection>;

export interface CloudConnectionDto {
  id: string;
  provider: ActiveCloudProvider;
  displayName: string;
  maskedAccountId?: string;
  roleConfigured: boolean;
  roleName?: string;
  externalId: string;
  regions: string[];
  status: CloudConnectionStatus;
  importedResourceCount?: number;
  lastVerifiedAt?: string;
  lastSyncAt?: string;
  lastSuccessfulSyncAt?: string;
  lastSyncSummary?: ICloudSyncSummary;
  lastErrorCode?: string;
  lastErrorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export function generateCloudExternalId(): string {
  return `infralens-${crypto.randomBytes(20).toString("hex")}`;
}

export function maskAwsAccountId(accountId?: string): string | undefined {
  if (!accountId || !AWS_ACCOUNT_ID_PATTERN.test(accountId)) {
    return undefined;
  }
  return `****${accountId.slice(-4)}`;
}

export function extractSafeRoleName(roleArn?: string): string | undefined {
  if (!roleArn) {
    return undefined;
  }
  const idx = roleArn.indexOf(":role/");
  if (idx === -1) {
    return undefined;
  }
  return roleArn.slice(idx + ":role/".length);
}

const syncSummarySchema = new mongoose.Schema<ICloudSyncSummary>(
  {
    discovered: { type: Number, required: true, min: 0 },
    imported: { type: Number, required: true, min: 0 },
    updated: { type: Number, required: true, min: 0 },
    unchanged: { type: Number, required: true, min: 0 },
    stale: { type: Number, required: true, min: 0 },
    failed: { type: Number, required: true, min: 0 },
    skipped: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const cloudConnectionSchema = new mongoose.Schema<ICloudConnection>(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    provider: {
      type: String,
      enum: ACTIVE_CLOUD_PROVIDERS,
      required: true,
      default: "AWS",
      immutable: true,
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    accountId: {
      type: String,
      trim: true,
      match: AWS_ACCOUNT_ID_PATTERN,
      default: undefined,
    },
    roleArn: {
      type: String,
      trim: true,
      match: AWS_IAM_ROLE_ARN_PATTERN,
      default: undefined,
    },
    externalId: {
      type: String,
      required: true,
      immutable: true,
      minlength: 24,
      maxlength: 128,
    },
    regions: {
      type: [String],
      required: true,
      validate: {
        validator: (items: string[]) =>
          items.length >= 1 &&
          items.length <= 10 &&
          items.every((region) => AWS_REGION_PATTERN.test(region)),
        message: "regions must contain valid AWS region identifiers",
      },
    },
    status: {
      type: String,
      enum: CLOUD_CONNECTION_STATUSES,
      required: true,
      default: "PENDING",
    },
    lastVerifiedAt: { type: Date, default: undefined },
    lastSyncAt: { type: Date, default: undefined },
    lastSuccessfulSyncAt: { type: Date, default: undefined },
    lastSyncSummary: { type: syncSummarySchema, default: undefined },
    lastErrorCode: { type: String, trim: true, maxlength: 80, default: undefined },
    lastErrorMessage: { type: String, trim: true, maxlength: 300, default: undefined },
  },
  {
    timestamps: true,
    minimize: false,
  },
);

cloudConnectionSchema.index({ externalId: 1 }, { unique: true });

cloudConnectionSchema.index(
  { ownerId: 1, provider: 1, accountId: 1 },
  {
    unique: true,
    partialFilterExpression: { accountId: { $type: "string" } },
  },
);

cloudConnectionSchema.index({ ownerId: 1, createdAt: -1, _id: -1 });

export const CloudConnectionModel: Model<ICloudConnection> =
  (mongoose.models["CloudConnection"] as Model<ICloudConnection> | undefined) ??
  mongoose.model<ICloudConnection>("CloudConnection", cloudConnectionSchema);
