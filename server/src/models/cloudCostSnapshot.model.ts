import { CLOUD_COST_METRICS, type CloudCostMetric } from "@infralens/shared";
import mongoose, { type HydratedDocument, type Model } from "mongoose";

export interface ICostDailyPoint {
  date: string;
  amount: string;
  currency: string;
  estimated: boolean;
}

export interface ICostServiceBreakdown {
  service: string;
  amount: string;
  currency: string;
  sharePercent: number | null;
  estimated: boolean;
}

export interface ICloudCostSnapshot {
  ownerId: mongoose.Types.ObjectId;
  cloudConnectionId: mongoose.Types.ObjectId;
  accountId: string;
  provider: "AWS";
  region: string;
  cacheKey: string;
  metric: CloudCostMetric;
  periodStart: string;
  periodEnd: string;
  previousMonthStart: string;
  previousMonthEnd: string;
  comparablePeriodStart: string;
  comparablePeriodEnd: string;
  currency: string | null;
  multiCurrencyDetected: boolean;
  currenciesFound: string[];
  currentMonthToDateAmount: string | null;
  previousMonthTotalAmount: string | null;
  previousComparableAmount: string | null;
  comparableDeltaAmount: string | null;
  comparableDeltaPercent: number | null;
  estimated: boolean;
  billedServicesCount: number;
  dailyTrend: ICostDailyPoint[];
  serviceBreakdown: ICostServiceBreakdown[];
  emptyData: boolean;
  awsRequestsConsumed: number;
  fetchedAt: Date;
  expiresAt: Date;
  lastAttemptedRefreshAt?: Date;
  lastRefreshErrorCode?: string;
  lastRefreshErrorMessage?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CloudCostSnapshotDocument = HydratedDocument<ICloudCostSnapshot>;

const dailyPointSchema = new mongoose.Schema<ICostDailyPoint>(
  {
    date: { type: String, required: true },
    amount: { type: String, required: true },
    currency: { type: String, required: true },
    estimated: { type: Boolean, required: true },
  },
  { _id: false },
);

const serviceBreakdownSchema = new mongoose.Schema<ICostServiceBreakdown>(
  {
    service: { type: String, required: true },
    amount: { type: String, required: true },
    currency: { type: String, required: true },
    sharePercent: { type: Number, default: null },
    estimated: { type: Boolean, required: true },
  },
  { _id: false },
);

const cloudCostSnapshotSchema = new mongoose.Schema<ICloudCostSnapshot>(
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
    accountId: { type: String, required: true, trim: true },
    provider: { type: String, enum: ["AWS"], required: true, default: "AWS" },
    region: { type: String, required: true, trim: true },
    cacheKey: { type: String, required: true, trim: true },
    metric: {
      type: String,
      enum: CLOUD_COST_METRICS,
      required: true,
      default: "UnblendedCost",
    },
    periodStart: { type: String, required: true },
    periodEnd: { type: String, required: true },
    previousMonthStart: { type: String, required: true },
    previousMonthEnd: { type: String, required: true },
    comparablePeriodStart: { type: String, required: true },
    comparablePeriodEnd: { type: String, required: true },
    currency: { type: String, default: null },
    multiCurrencyDetected: { type: Boolean, required: true, default: false },
    currenciesFound: { type: [String], required: true, default: [] },
    currentMonthToDateAmount: { type: String, default: null },
    previousMonthTotalAmount: { type: String, default: null },
    previousComparableAmount: { type: String, default: null },
    comparableDeltaAmount: { type: String, default: null },
    comparableDeltaPercent: { type: Number, default: null },
    estimated: { type: Boolean, required: true, default: false },
    billedServicesCount: { type: Number, required: true, default: 0, min: 0 },
    dailyTrend: { type: [dailyPointSchema], required: true, default: [] },
    serviceBreakdown: { type: [serviceBreakdownSchema], required: true, default: [] },
    emptyData: { type: Boolean, required: true, default: true },
    awsRequestsConsumed: { type: Number, required: true, default: 0, min: 0 },
    fetchedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    lastAttemptedRefreshAt: { type: Date, default: undefined },
    lastRefreshErrorCode: { type: String, default: undefined },
    lastRefreshErrorMessage: { type: String, default: undefined },
  },
  {
    timestamps: true,
    minimize: false,
  },
);

cloudCostSnapshotSchema.index(
  { ownerId: 1, cloudConnectionId: 1, cacheKey: 1 },
  { unique: true },
);
cloudCostSnapshotSchema.index({ ownerId: 1, fetchedAt: -1 });
cloudCostSnapshotSchema.index({ expiresAt: 1 });

export const CloudCostSnapshotModel: Model<ICloudCostSnapshot> =
  (mongoose.models["CloudCostSnapshot"] as Model<ICloudCostSnapshot> | undefined) ??
  mongoose.model<ICloudCostSnapshot>("CloudCostSnapshot", cloudCostSnapshotSchema);
