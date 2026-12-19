import mongoose from "mongoose";
import { AppError } from "../errors/AppError.js";
import {
  CloudApiBudgetModel,
  getUtcDateKey,
  type CloudApiBudgetFeature,
} from "../models/cloudApiBudget.model.js";

const BUDGET_RETENTION_DAYS = 90;

export interface BudgetStatusSnapshot {
  dateKey: string;
  requestsUsed: number;
  requestsLimit: number;
  requestsRemaining: number;
  metricQueriesUsed: number;
  lastRequestAt?: string;
}

export async function getConnectionBudgetStatus(params: {
  ownerId: string | mongoose.Types.ObjectId;
  connectionId: string | mongoose.Types.ObjectId;
  feature: CloudApiBudgetFeature;
  limit: number;
  now?: Date;
}): Promise<BudgetStatusSnapshot> {
  const now = params.now ?? new Date();
  const dateKey = getUtcDateKey(now);
  const ownerObjectId =
    typeof params.ownerId === "string"
      ? new mongoose.Types.ObjectId(params.ownerId)
      : params.ownerId;
  const connObjectId =
    typeof params.connectionId === "string"
      ? new mongoose.Types.ObjectId(params.connectionId)
      : params.connectionId;

  const doc = await CloudApiBudgetModel.findOne({
    ownerId: ownerObjectId,
    cloudConnectionId: connObjectId,
    feature: params.feature,
    dateKey,
  }).lean();

  const requestsUsed = doc?.requestsUsed ?? 0;
  return {
    dateKey,
    requestsUsed,
    requestsLimit: params.limit,
    requestsRemaining: Math.max(0, params.limit - requestsUsed),
    metricQueriesUsed: doc?.metricQueriesUsed ?? 0,
    ...(doc?.lastRequestAt ? { lastRequestAt: doc.lastRequestAt.toISOString() } : {}),
  };
}

/**
 * Atomically checks and reserves one API request slot (e.g. a Cost Explorer page or
 * CloudWatch GetMetricData batch) against the daily UTC per-connection budget.
 * Rejects cleanly when exhausted without allowing concurrent bursts to bypass the cap.
 */
export async function reserveDailyCloudApiRequest(params: {
  ownerId: mongoose.Types.ObjectId;
  connectionId: mongoose.Types.ObjectId;
  accountId: string;
  feature: CloudApiBudgetFeature;
  limit: number;
  metricQueryCount?: number;
  now?: Date;
}): Promise<void> {
  const now = params.now ?? new Date();
  const dateKey = getUtcDateKey(now);
  const expiresAt = new Date(now.getTime() + BUDGET_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const metricsIncrement = Math.max(0, params.metricQueryCount ?? 0);

  // Try atomic increment on an existing budget document where requestsUsed < limit
  const updated = await CloudApiBudgetModel.findOneAndUpdate(
    {
      ownerId: params.ownerId,
      cloudConnectionId: params.connectionId,
      feature: params.feature,
      dateKey,
      requestsUsed: { $lt: params.limit },
    },
    {
      $inc: {
        requestsUsed: 1,
        metricQueriesUsed: metricsIncrement,
      },
      $set: {
        lastRequestAt: now,
        accountId: params.accountId,
        expiresAt,
      },
    },
    { returnDocument: "after" },
  );

  if (updated) {
    return;
  }

  // Either no budget document exists yet for today, OR the limit was already reached.
  try {
    await CloudApiBudgetModel.create({
      ownerId: params.ownerId,
      cloudConnectionId: params.connectionId,
      accountId: params.accountId,
      feature: params.feature,
      dateKey,
      requestsUsed: 1,
      metricQueriesUsed: metricsIncrement,
      lastRequestAt: now,
      expiresAt,
    });
    return;
  } catch (err: unknown) {
    const record =
      typeof err === "object" && err !== null
        ? (err as Record<string, unknown>)
        : undefined;
    const isDup =
      record?.["code"] === 11000 ||
      (typeof record?.["cause"] === "object" &&
        record["cause"] !== null &&
        (record["cause"] as Record<string, unknown>)["code"] === 11000);

    if (!isDup) {
      throw err;
    }

    // Lost creation race to another request: retry atomic increment once if below limit.
    const retried = await CloudApiBudgetModel.findOneAndUpdate(
      {
        ownerId: params.ownerId,
        cloudConnectionId: params.connectionId,
        feature: params.feature,
        dateKey,
        requestsUsed: { $lt: params.limit },
      },
      {
        $inc: {
          requestsUsed: 1,
          metricQueriesUsed: metricsIncrement,
        },
        $set: {
          lastRequestAt: now,
          accountId: params.accountId,
          expiresAt,
        },
      },
      { returnDocument: "after" },
    );

    if (retried) {
      return;
    }
  }

  const featureLabel =
    params.feature === "COST_EXPLORER" ? "AWS Cost Explorer" : "AWS CloudWatch";
  throw new AppError(
    `Daily application request limit (${params.limit}/day) reached for ${featureLabel}. Showing cached data if available; try again tomorrow UTC or raise the server budget.`,
    429,
    "CLOUD_API_BUDGET_EXCEEDED",
  );
}
