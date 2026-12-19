import { CLOUD_MONITORING_STATUSES, type CloudMonitoringStatus } from "@infralens/shared";
import mongoose, { type HydratedDocument, type Model } from "mongoose";

export const MONITORING_COVERAGE_STATUSES = [
  "MONITORING_AVAILABLE",
  "INSUFFICIENT_SIGNALS",
  "CAPACITY_METRICS_ONLY",
  "PARTIAL",
  "ACCESS_DENIED",
] as const;

export type MonitoringCoverageStatus = (typeof MONITORING_COVERAGE_STATUSES)[number];

export interface IMetricDatapoint {
  timestamp: string;
  value: number;
}

export interface ICloudMetricSeries {
  id: string;
  metricName: string;
  label: string;
  namespace: string;
  stat: string;
  unit: string;
  hasData: boolean;
  latestValue: number | null;
  latestTimestamp?: string;
  averageValue: number | null;
  maxValue: number | null;
  partialData: boolean;
  note?: string;
  datapoints: IMetricDatapoint[];
}

export interface IMonitoringHealthEvaluation {
  metric: string;
  observedValue: number;
  unit: string;
  threshold: number;
  thresholdOperator: ">=" | "<=";
  windowDescription: string;
  severity: "HEALTHY" | "WARNING" | "CRITICAL" | "INFO";
  observedAt: string;
  summary: string;
}

export interface ICloudMetricSnapshot {
  ownerId: mongoose.Types.ObjectId;
  cloudConnectionId: mongoose.Types.ObjectId;
  accountId: string;
  resourceId: mongoose.Types.ObjectId;
  resourceName: string;
  resourceType: "EC2" | "RDS" | "S3";
  externalResourceId: string;
  provider: "AWS";
  region: string;
  status: CloudMonitoringStatus;
  coverageStatus: MonitoringCoverageStatus;
  observedAt?: Date;
  fetchedAt: Date;
  expiresAt: Date;
  partialData: boolean;
  s3StorageClassCoverageNote?: string;
  metrics: ICloudMetricSeries[];
  evaluations: IMonitoringHealthEvaluation[];
  lastAttemptedRefreshAt?: Date;
  lastRefreshErrorCode?: string;
  lastRefreshErrorMessage?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CloudMetricSnapshotDocument = HydratedDocument<ICloudMetricSnapshot>;

const datapointSchema = new mongoose.Schema<IMetricDatapoint>(
  {
    timestamp: { type: String, required: true },
    value: { type: Number, required: true },
  },
  { _id: false },
);

const metricSeriesSchema = new mongoose.Schema<ICloudMetricSeries>(
  {
    id: { type: String, required: true },
    metricName: { type: String, required: true },
    label: { type: String, required: true },
    namespace: { type: String, required: true },
    stat: { type: String, required: true },
    unit: { type: String, required: true },
    hasData: { type: Boolean, required: true },
    latestValue: { type: Number, default: null },
    latestTimestamp: { type: String, default: undefined },
    averageValue: { type: Number, default: null },
    maxValue: { type: Number, default: null },
    partialData: { type: Boolean, required: true, default: false },
    note: { type: String, default: undefined },
    datapoints: { type: [datapointSchema], required: true, default: [] },
  },
  { _id: false },
);

const evaluationSchema = new mongoose.Schema<IMonitoringHealthEvaluation>(
  {
    metric: { type: String, required: true },
    observedValue: { type: Number, required: true },
    unit: { type: String, required: true },
    threshold: { type: Number, required: true },
    thresholdOperator: { type: String, enum: [">=", "<="], required: true },
    windowDescription: { type: String, required: true },
    severity: {
      type: String,
      enum: ["HEALTHY", "WARNING", "CRITICAL", "INFO"],
      required: true,
    },
    observedAt: { type: String, required: true },
    summary: { type: String, required: true },
  },
  { _id: false },
);

const cloudMetricSnapshotSchema = new mongoose.Schema<ICloudMetricSnapshot>(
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
    resourceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Resource",
      required: true,
      immutable: true,
    },
    resourceName: { type: String, required: true, trim: true },
    resourceType: { type: String, enum: ["EC2", "RDS", "S3"], required: true },
    externalResourceId: { type: String, required: true, trim: true },
    provider: { type: String, enum: ["AWS"], required: true, default: "AWS" },
    region: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: CLOUD_MONITORING_STATUSES,
      required: true,
      default: "UNKNOWN",
    },
    coverageStatus: {
      type: String,
      enum: MONITORING_COVERAGE_STATUSES,
      required: true,
      default: "INSUFFICIENT_SIGNALS",
    },
    observedAt: { type: Date, default: undefined },
    fetchedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    partialData: { type: Boolean, required: true, default: false },
    s3StorageClassCoverageNote: { type: String, default: undefined },
    metrics: { type: [metricSeriesSchema], required: true, default: [] },
    evaluations: { type: [evaluationSchema], required: true, default: [] },
    lastAttemptedRefreshAt: { type: Date, default: undefined },
    lastRefreshErrorCode: { type: String, default: undefined },
    lastRefreshErrorMessage: { type: String, default: undefined },
  },
  {
    timestamps: true,
    minimize: false,
  },
);

cloudMetricSnapshotSchema.index({ ownerId: 1, resourceId: 1 }, { unique: true });
cloudMetricSnapshotSchema.index({ ownerId: 1, cloudConnectionId: 1, region: 1 });
cloudMetricSnapshotSchema.index({ ownerId: 1, status: 1 });
cloudMetricSnapshotSchema.index({ expiresAt: 1 });

export const CloudMetricSnapshotModel: Model<ICloudMetricSnapshot> =
  (mongoose.models["CloudMetricSnapshot"] as Model<ICloudMetricSnapshot> | undefined) ??
  mongoose.model<ICloudMetricSnapshot>("CloudMetricSnapshot", cloudMetricSnapshotSchema);
