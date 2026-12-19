import type { CloudCostMetric, RefreshCloudCostsInput } from "@infralens/shared";
import mongoose from "mongoose";
import { AppError } from "../errors/AppError.js";
import {
  getActiveAwsClientFactory,
  getAwsRuntimeConfig,
} from "../integrations/aws/awsClientFactory.js";
import {
  buildCostCacheKey,
  computeCostExplorerWindows,
  fetchAwsCostExplorerSummary,
} from "../integrations/aws/costExplorerService.js";
import {
  CloudConnectionModel,
  maskAwsAccountId,
} from "../models/cloudConnection.model.js";
import {
  CloudCostSnapshotModel,
  type ICloudCostSnapshot,
  type ICostDailyPoint,
  type ICostServiceBreakdown,
} from "../models/cloudCostSnapshot.model.js";
import { buildOwnedResourceFilter } from "../utils/authorization.js";
import {
  getConnectionBudgetStatus,
  reserveDailyCloudApiRequest,
  type BudgetStatusSnapshot,
} from "./cloudBudget.service.js";
import { loadVerifiedConnectionForOperation } from "./cloudConnection.service.js";

export interface CostAnalyticsSnapshotDto {
  connectionId: string;
  maskedAccountId?: string;
  metric: CloudCostMetric;
  costExplorerRegion: string;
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
  fetchedAt: string;
  expiresAt: string;
  stale: boolean;
  lastAttemptedRefreshAt?: string;
  lastRefreshErrorCode?: string;
  lastRefreshErrorMessage?: string;
}

export interface ConnectionCostsResponse {
  enabled: boolean;
  integrationEnabled: boolean;
  costExplorerRegion: string;
  cacheTtlMinutes: number;
  cacheState: "FRESH" | "STALE" | "EMPTY";
  budget: BudgetStatusSnapshot;
  snapshot: CostAnalyticsSnapshotDto | null;
}

const inFlightCostRefreshes = new Map<string, Promise<ConnectionCostsResponse>>();

function toCostSnapshotDto(
  doc: ICloudCostSnapshot,
  connectionId: string,
  now: Date = new Date(),
): CostAnalyticsSnapshotDto {
  const stale = doc.expiresAt.getTime() <= now.getTime();
  const maskedAccountId = maskAwsAccountId(doc.accountId);

  return {
    connectionId,
    ...(maskedAccountId ? { maskedAccountId } : {}),
    metric: doc.metric,
    costExplorerRegion: doc.region,
    periodStart: doc.periodStart,
    periodEnd: doc.periodEnd,
    previousMonthStart: doc.previousMonthStart,
    previousMonthEnd: doc.previousMonthEnd,
    comparablePeriodStart: doc.comparablePeriodStart,
    comparablePeriodEnd: doc.comparablePeriodEnd,
    currency: doc.currency,
    multiCurrencyDetected: doc.multiCurrencyDetected,
    currenciesFound: [...doc.currenciesFound],
    currentMonthToDateAmount: doc.currentMonthToDateAmount,
    previousMonthTotalAmount: doc.previousMonthTotalAmount,
    previousComparableAmount: doc.previousComparableAmount,
    comparableDeltaAmount: doc.comparableDeltaAmount,
    comparableDeltaPercent: doc.comparableDeltaPercent,
    estimated: doc.estimated,
    billedServicesCount: doc.billedServicesCount,
    dailyTrend: doc.dailyTrend.map((d) => ({
      date: d.date,
      amount: d.amount,
      currency: d.currency,
      estimated: d.estimated,
    })),
    serviceBreakdown: doc.serviceBreakdown.map((s) => ({
      service: s.service,
      amount: s.amount,
      currency: s.currency,
      sharePercent: s.sharePercent,
      estimated: s.estimated,
    })),
    emptyData: doc.emptyData,
    awsRequestsConsumed: doc.awsRequestsConsumed,
    fetchedAt: doc.fetchedAt.toISOString(),
    expiresAt: doc.expiresAt.toISOString(),
    stale,
    ...(doc.lastAttemptedRefreshAt
      ? { lastAttemptedRefreshAt: doc.lastAttemptedRefreshAt.toISOString() }
      : {}),
    ...(doc.lastRefreshErrorCode
      ? { lastRefreshErrorCode: doc.lastRefreshErrorCode }
      : {}),
    ...(doc.lastRefreshErrorMessage
      ? { lastRefreshErrorMessage: doc.lastRefreshErrorMessage }
      : {}),
  };
}

/**
 * Reads cached AWS Cost Explorer analytics strictly from MongoDB.
 * Never triggers billable AWS Cost Explorer API calls on GET.
 */
export async function getConnectionCostAnalytics(
  ownerId: string,
  connectionId: string,
  now: Date = new Date(),
): Promise<ConnectionCostsResponse> {
  const filter = buildOwnedResourceFilter(connectionId, ownerId);
  const connection = await CloudConnectionModel.findOne(filter).lean();
  if (!connection) {
    throw new AppError("Cloud connection not found", 404, "CLOUD_CONNECTION_NOT_FOUND");
  }

  const config = getAwsRuntimeConfig();
  const budget = await getConnectionBudgetStatus({
    ownerId: connection.ownerId,
    connectionId: connection._id,
    feature: "COST_EXPLORER",
    limit: config.costMaxRequestsPerDay,
    now,
  });

  const latest = await CloudCostSnapshotModel.findOne({
    ownerId: connection.ownerId,
    cloudConnectionId: connection._id,
    ...(connection.accountId ? { accountId: connection.accountId } : {}),
  })
    .sort({ fetchedAt: -1 })
    .lean();

  const snapshot = latest
    ? toCostSnapshotDto(latest, connection._id.toString(), now)
    : null;
  const cacheState: "FRESH" | "STALE" | "EMPTY" = !snapshot
    ? "EMPTY"
    : snapshot.stale
      ? "STALE"
      : "FRESH";

  return {
    enabled: config.enabled && config.costExplorerEnabled,
    integrationEnabled: config.enabled,
    costExplorerRegion: config.costExplorerRegion,
    cacheTtlMinutes: config.costCacheTtlMinutes,
    cacheState,
    budget,
    snapshot,
  };
}

/**
 * Triggers a manual, user-confirmed refresh of AWS Cost Explorer expenditure metrics,
 * enforcing capabilities, verification, daily request budgets, concurrent deduplication,
 * and cached-result preservation upon failure.
 */
export async function refreshConnectionCostAnalytics(
  ownerId: string,
  connectionId: string,
  _input: RefreshCloudCostsInput,
): Promise<ConnectionCostsResponse> {
  const config = getAwsRuntimeConfig();
  if (!config.enabled) {
    throw new AppError(
      "AWS cloud integration is disabled in this environment configuration.",
      503,
      "AWS_INTEGRATION_DISABLED",
    );
  }
  if (!config.costExplorerEnabled) {
    throw new AppError(
      "AWS Cost Explorer analytics is disabled in this environment configuration.",
      503,
      "AWS_COST_EXPLORER_DISABLED",
    );
  }

  const connection = await loadVerifiedConnectionForOperation(ownerId, connectionId, {
    requireConnected: true,
  });
  const ownerIdStr = connection.ownerId.toString();
  const connIdStr = connection._id.toString();
  const now = new Date();
  const windows = computeCostExplorerWindows(now);
  const dedupeKey = buildCostCacheKey({
    ownerId: ownerIdStr,
    connectionId: connIdStr,
    accountId: connection.accountId ?? "pending",
    metric: "UnblendedCost",
    windows,
  });

  const existingInFlight = inFlightCostRefreshes.get(dedupeKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const refreshPromise = (async (): Promise<ConnectionCostsResponse> => {
    try {
      const normalized = await fetchAwsCostExplorerSummary({
        target: {
          connectionId: connIdStr,
          ownerId: ownerIdStr,
          provider: connection.provider,
          ...(connection.accountId ? { accountId: connection.accountId } : {}),
          roleArn: connection.roleArn!,
          externalId: connection.externalId,
          regions: [...connection.regions],
        },
        config,
        clientFactory: getActiveAwsClientFactory(),
        metric: "UnblendedCost",
        now,
        onBeforeApiRequest: () =>
          reserveDailyCloudApiRequest({
            ownerId: connection.ownerId,
            connectionId: connection._id,
            accountId: connection.accountId ?? "unknown",
            feature: "COST_EXPLORER",
            limit: config.costMaxRequestsPerDay,
            now,
          }),
      });

      const fetchedAt = new Date();
      const expiresAt = new Date(
        fetchedAt.getTime() + config.costCacheTtlMinutes * 60 * 1000,
      );

      await CloudCostSnapshotModel.findOneAndUpdate(
        {
          ownerId: connection.ownerId,
          cloudConnectionId: connection._id,
          cacheKey: normalized.cacheKey,
        },
        {
          $set: {
            accountId: connection.accountId ?? "unknown",
            provider: "AWS",
            region: normalized.region,
            metric: normalized.metric,
            periodStart: normalized.windows.currentMonthStart,
            periodEnd: normalized.windows.currentMonthEndExclusive,
            previousMonthStart: normalized.windows.previousMonthStart,
            previousMonthEnd: normalized.windows.previousMonthEndExclusive,
            comparablePeriodStart: normalized.windows.comparablePeriodStart,
            comparablePeriodEnd: normalized.windows.comparablePeriodEndExclusive,
            currency: normalized.currency,
            multiCurrencyDetected: normalized.multiCurrencyDetected,
            currenciesFound: normalized.currenciesFound,
            currentMonthToDateAmount: normalized.currentMonthToDateAmount,
            previousMonthTotalAmount: normalized.previousMonthTotalAmount,
            previousComparableAmount: normalized.previousComparableAmount,
            comparableDeltaAmount: normalized.comparableDeltaAmount,
            comparableDeltaPercent: normalized.comparableDeltaPercent,
            estimated: normalized.estimated,
            billedServicesCount: normalized.billedServicesCount,
            dailyTrend: normalized.dailyTrend,
            serviceBreakdown: normalized.serviceBreakdown,
            emptyData: normalized.emptyData,
            awsRequestsConsumed: normalized.awsRequestsConsumed,
            fetchedAt,
            expiresAt,
            lastAttemptedRefreshAt: fetchedAt,
          },
          $unset: {
            lastRefreshErrorCode: 1,
            lastRefreshErrorMessage: 1,
          },
        },
        { upsert: true, returnDocument: "after" },
      );

      return getConnectionCostAnalytics(ownerIdStr, connIdStr, fetchedAt);
    } catch (err: unknown) {
      const appErr =
        err instanceof AppError
          ? err
          : new AppError(
              "Unable to refresh AWS Cost Explorer expenditure cleanly.",
              502,
              "AWS_CONNECTION_FAILED",
            );

      // Preserve any existing cached summary while recording latest refresh failure metadata.
      await CloudCostSnapshotModel.updateMany(
        {
          ownerId: connection.ownerId,
          cloudConnectionId: connection._id,
        },
        {
          $set: {
            lastAttemptedRefreshAt: new Date(),
            lastRefreshErrorCode: appErr.code,
            lastRefreshErrorMessage: appErr.message.slice(0, 300),
          },
        },
      );

      throw appErr;
    } finally {
      inFlightCostRefreshes.delete(dedupeKey);
    }
  })();

  inFlightCostRefreshes.set(dedupeKey, refreshPromise);
  return refreshPromise;
}

/**
 * Returns the latest cached AWS account spend summary across the owner's active
 * connections (read-only cache lookup, never calls AWS).
 */
export async function getLatestCachedOwnerCostSummary(
  ownerId: string,
  now: Date = new Date(),
): Promise<{
  available: boolean;
  connectionId?: string;
  connectionName?: string;
  maskedAccountId?: string;
  currency?: string | null;
  multiCurrencyDetected?: boolean;
  currentMonthToDateAmount?: string | null;
  estimated?: boolean;
  fetchedAt?: string;
  stale?: boolean;
}> {
  if (!mongoose.isValidObjectId(ownerId)) {
    return { available: false };
  }
  const ownerObjectId = new mongoose.Types.ObjectId(ownerId);
  const latest = await CloudCostSnapshotModel.findOne({ ownerId: ownerObjectId })
    .sort({ fetchedAt: -1 })
    .lean();

  if (!latest) {
    return { available: false };
  }

  const conn = await CloudConnectionModel.findOne({
    _id: latest.cloudConnectionId,
    ownerId: ownerObjectId,
  })
    .select("displayName")
    .lean();

  return {
    available: true,
    connectionId: latest.cloudConnectionId.toString(),
    ...(conn?.displayName ? { connectionName: conn.displayName } : {}),
    ...(maskAwsAccountId(latest.accountId)
      ? { maskedAccountId: maskAwsAccountId(latest.accountId) }
      : {}),
    currency: latest.currency,
    multiCurrencyDetected: latest.multiCurrencyDetected,
    currentMonthToDateAmount: latest.currentMonthToDateAmount,
    estimated: latest.estimated,
    fetchedAt: latest.fetchedAt.toISOString(),
    stale: latest.expiresAt.getTime() <= now.getTime(),
  };
}
