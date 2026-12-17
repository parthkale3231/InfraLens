import mongoose, { type HydratedDocument, type Model } from "mongoose";

/**
 * Directed infrastructure dependency edge:
 * `sourceResourceId -> targetResourceId` means `sourceResourceId` depends on `targetResourceId`.
 */
export interface IDependency {
  ownerId: mongoose.Types.ObjectId;
  sourceResourceId: mongoose.Types.ObjectId;
  targetResourceId: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export type DependencyDocument = HydratedDocument<IDependency>;

export interface DependencyDto {
  id: string;
  sourceResourceId: string;
  targetResourceId: string;
  createdAt: string;
}

function sanitizeSerializedDependency(
  ret: Record<string, unknown>,
): Record<string, unknown> {
  delete ret["__v"];
  return ret;
}

const dependencySchema = new mongoose.Schema<IDependency>(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    sourceResourceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Resource",
      required: true,
      immutable: true,
    },
    targetResourceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Resource",
      required: true,
      immutable: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        return sanitizeSerializedDependency(ret as unknown as Record<string, unknown>);
      },
    },
    toObject: {
      transform(_doc, ret) {
        return sanitizeSerializedDependency(ret as unknown as Record<string, unknown>);
      },
    },
  },
);

// Prevents duplicate directed edges per owner and serves forward traversal
// (`{ ownerId, sourceResourceId }`) and owner-scoped queries (`{ ownerId }`).
dependencySchema.index(
  { ownerId: 1, sourceResourceId: 1, targetResourceId: 1 },
  { unique: true },
);

// Accelerates reverse traversal (`{ ownerId, targetResourceId }`) for dependents
// and BFS failure impact propagation.
dependencySchema.index({ ownerId: 1, targetResourceId: 1, sourceResourceId: 1 });

export const DependencyModel: Model<IDependency> =
  (mongoose.models["Dependency"] as Model<IDependency> | undefined) ??
  mongoose.model<IDependency>("Dependency", dependencySchema);
