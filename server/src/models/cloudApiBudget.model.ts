import mongoose, { type HydratedDocument, type Model } from "mongoose";

export const CLOUD_API_BUDGET_FEATURES = ["COST_EXPLORER", "CLOUDWATCH"] as const;
export type CloudApiBudgetFeature = (typeof CLOUD_API_BUDGET_FEATURES)[number];

export interface ICloudApiBudget {
  ownerId: mongoose.Types.ObjectId;
  cloudConnectionId: mongoose.Types.ObjectId;
  accountId: string;
  feature: CloudApiBudgetFeature;
  dateKey: string;
  requestsUsed: number;
  metricQueriesUsed: number;
  lastRequestAt: Date;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type CloudApiBudgetDocument = HydratedDocument<ICloudApiBudget>;

const cloudApiBudgetSchema = new mongoose.Schema<ICloudApiBudget>(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    cloudConnectionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "CloudConnection",
      required: true,
      immutable: true,
    },
    accountId: {
      type: String,
      required: true,
      trim: true,
    },
    feature: {
      type: String,
      enum: CLOUD_API_BUDGET_FEATURES,
      required: true,
      immutable: true,
    },
    dateKey: {
      type: String,
      required: true,
      trim: true,
    },
    requestsUsed: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    metricQueriesUsed: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    lastRequestAt: {
      type: Date,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    minimize: false,
  },
);

cloudApiBudgetSchema.index(
  { ownerId: 1, cloudConnectionId: 1, feature: 1, dateKey: 1 },
  { unique: true },
);
cloudApiBudgetSchema.index({ expiresAt: 1 });

export const CloudApiBudgetModel: Model<ICloudApiBudget> =
  (mongoose.models["CloudApiBudget"] as Model<ICloudApiBudget> | undefined) ??
  mongoose.model<ICloudApiBudget>("CloudApiBudget", cloudApiBudgetSchema);

export function getUtcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}
