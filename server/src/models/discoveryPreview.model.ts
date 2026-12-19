import mongoose, { type HydratedDocument, type Model } from "mongoose";
import type {
  CloudServiceCheckResult,
  NormalizedCloudResource,
} from "../integrations/cloudProvider.js";

export interface IDiscoveryPreview {
  ownerId: mongoose.Types.ObjectId;
  cloudConnectionId: mongoose.Types.ObjectId;
  previewToken: string;
  verifiedAccountId: string;
  complete: boolean;
  partialFailure: boolean;
  regionsChecked: string[];
  resources: NormalizedCloudResource[];
  serviceChecks: CloudServiceCheckResult[];
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type DiscoveryPreviewDocument = HydratedDocument<IDiscoveryPreview>;

const discoveryPreviewSchema = new mongoose.Schema<IDiscoveryPreview>(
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
    previewToken: {
      type: String,
      required: true,
      unique: true,
    },
    verifiedAccountId: {
      type: String,
      required: true,
    },
    complete: {
      type: Boolean,
      required: true,
    },
    partialFailure: {
      type: Boolean,
      required: true,
    },
    regionsChecked: {
      type: [String],
      required: true,
    },
    resources: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
      default: [],
    },
    serviceChecks: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
      default: [],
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

discoveryPreviewSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
discoveryPreviewSchema.index({
  ownerId: 1,
  cloudConnectionId: 1,
  previewToken: 1,
});

export const DiscoveryPreviewModel: Model<IDiscoveryPreview> =
  (mongoose.models["DiscoveryPreview"] as Model<IDiscoveryPreview> | undefined) ??
  mongoose.model<IDiscoveryPreview>("DiscoveryPreview", discoveryPreviewSchema);
