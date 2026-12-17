import mongoose, { type HydratedDocument, type Model } from "mongoose";

export interface ICounter {
  ownerId: mongoose.Types.ObjectId;
  scope: string;
  seq: number;
  createdAt: Date;
  updatedAt: Date;
}

export type CounterDocument = HydratedDocument<ICounter>;

const counterSchema = new mongoose.Schema<ICounter>(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    scope: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40,
    },
    seq: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: "Counter sequence must be an integer",
      },
    },
  },
  {
    timestamps: true,
  },
);

counterSchema.index({ ownerId: 1, scope: 1 }, { unique: true });

export const CounterModel: Model<ICounter> =
  (mongoose.models["Counter"] as Model<ICounter> | undefined) ??
  mongoose.model<ICounter>("Counter", counterSchema);

function isMongoDuplicateKeyError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }

  const record = err as Record<string, unknown>;
  if (record["code"] === 11000) {
    return true;
  }

  const cause = record["cause"];
  return (
    typeof cause === "object" &&
    cause !== null &&
    (cause as Record<string, unknown>)["code"] === 11000
  );
}

const MAX_COUNTER_UPSERT_ATTEMPTS = 3;

/**
 * Atomically increments and formats a per-owner incident number (`INC-0001`).
 * Retries on rare first-upsert duplicate key races; gaps are permitted if a
 * downstream write fails after counter increment.
 */
export async function generateNextIncidentNumber(
  ownerId: mongoose.Types.ObjectId,
): Promise<string> {
  const increment = async (): Promise<number> => {
    const updated = await CounterModel.findOneAndUpdate(
      { ownerId, scope: "incident" },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: "after" },
    ).lean();

    return updated.seq;
  };

  let seq: number | undefined;
  for (let attempt = 1; attempt <= MAX_COUNTER_UPSERT_ATTEMPTS; attempt += 1) {
    try {
      seq = await increment();
      break;
    } catch (error: unknown) {
      if (!isMongoDuplicateKeyError(error) || attempt === MAX_COUNTER_UPSERT_ATTEMPTS) {
        throw error;
      }
    }
  }

  return `INC-${String(seq).padStart(4, "0")}`;
}
