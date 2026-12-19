import { GetCostAndUsageCommand, type ResultByTime } from "@aws-sdk/client-cost-explorer";
import type { CloudCostMetric } from "@infralens/shared";
import { AppError } from "../../errors/AppError.js";
import type { CloudConnectionTarget } from "../cloudProvider.js";
import {
  getActiveAwsClientFactory,
  type AwsClientFactory,
  type AwsIntegrationRuntimeConfig,
} from "./awsClientFactory.js";
import {
  assertAwsIntegrationEnabled,
  assumeCustomerReadOnlyRole,
} from "./awsCredentials.js";
import { mapCostExplorerError } from "./awsErrors.js";
import {
  computeComparableDeltaPercent,
  computeSharePercent,
  formatScaledBigIntToDecimalString,
  parseDecimalToScaledBigInt,
} from "../../utils/decimalAmount.js";

const MAX_COST_EXPLORER_PAGES = 10;

export interface CostExplorerWindows {
  currentMonthStart: string;
  currentMonthEndExclusive: string;
  previousMonthStart: string;
  previousMonthEndExclusive: string;
  comparablePeriodStart: string;
  comparablePeriodEndExclusive: string;
  queryStart: string;
  queryEndExclusive: string;
}

export interface NormalizedCostAnalytics {
  cacheKey: string;
  metric: CloudCostMetric;
  region: string;
  windows: CostExplorerWindows;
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
  dailyTrend: Array<{
    date: string;
    amount: string;
    currency: string;
    estimated: boolean;
  }>;
  serviceBreakdown: Array<{
    service: string;
    amount: string;
    currency: string;
    sharePercent: number | null;
    estimated: boolean;
  }>;
  emptyData: boolean;
  awsRequestsConsumed: number;
}

function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Computes exact UTC Cost Explorer date boundaries (inclusive Start, exclusive End),
 * handling month/year transitions, 1st-of-month edge cases, and leap years (Feb 28/29).
 */
export function computeCostExplorerWindows(now: Date = new Date()): CostExplorerWindows {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth(); // 0-indexed
  const dayOfMonth = now.getUTCDate(); // 1..31

  const currentMonthStartDate = new Date(Date.UTC(year, month, 1));
  const tomorrowUtcDate = new Date(Date.UTC(year, month, dayOfMonth + 1));

  const prevYear = month === 0 ? year - 1 : year;
  const prevMonth = month === 0 ? 11 : month - 1;
  const previousMonthStartDate = new Date(Date.UTC(prevYear, prevMonth, 1));
  const daysInPrevMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const comparableDays = Math.min(dayOfMonth, daysInPrevMonth);
  const comparableEndExclusiveDate = new Date(
    Date.UTC(prevYear, prevMonth, 1 + comparableDays),
  );

  const currentMonthStart = formatUtcDate(currentMonthStartDate);
  const currentMonthEndExclusive = formatUtcDate(tomorrowUtcDate);
  const previousMonthStart = formatUtcDate(previousMonthStartDate);
  const previousMonthEndExclusive = currentMonthStart;
  const comparablePeriodStart = previousMonthStart;
  const comparablePeriodEndExclusive = formatUtcDate(comparableEndExclusiveDate);

  return {
    currentMonthStart,
    currentMonthEndExclusive,
    previousMonthStart,
    previousMonthEndExclusive,
    comparablePeriodStart,
    comparablePeriodEndExclusive,
    queryStart: previousMonthStart,
    queryEndExclusive: currentMonthEndExclusive,
  };
}

export function buildCostCacheKey(params: {
  ownerId: string;
  connectionId: string;
  accountId: string;
  metric: CloudCostMetric;
  windows: CostExplorerWindows;
}): string {
  return [
    params.ownerId,
    params.connectionId,
    params.accountId,
    params.metric,
    params.windows.queryStart,
    params.windows.queryEndExclusive,
    "DAILY",
    "SERVICE",
  ].join(":");
}

interface DailyAccumulator {
  amountScaled: bigint;
  currencies: Set<string>;
  estimated: boolean;
}

interface ServiceAccumulator {
  amountScaled: bigint;
  currencies: Set<string>;
  estimated: boolean;
}

/**
 * Normalizes Cost Explorer grouped DAILY responses into month-to-date, previous full month,
 * previous comparable window, daily trend, and service breakdown without float drift or
 * silent cross-currency summing.
 */
export function aggregateCostExplorerResults(params: {
  resultsByTime: readonly ResultByTime[];
  windows: CostExplorerWindows;
  metric: CloudCostMetric;
  region: string;
  cacheKey: string;
  awsRequestsConsumed: number;
}): NormalizedCostAnalytics {
  const { resultsByTime, windows, metric, region, cacheKey, awsRequestsConsumed } =
    params;

  const currenciesAll = new Set<string>();
  const currentDailyMap = new Map<string, DailyAccumulator>();
  const currentServiceMap = new Map<string, ServiceAccumulator>();

  let currentMtdScaled = 0n;
  let prevMonthScaled = 0n;
  let prevComparableScaled = 0n;
  let hasCurrentMetric = false;
  let hasPrevMonthMetric = false;
  let hasPrevComparableMetric = false;
  let anyCurrentEstimated = false;

  const recordMetric = (params: {
    startDate: string;
    isCurrentMonth: boolean;
    isPrevMonth: boolean;
    isPrevComparable: boolean;
    periodEstimated: boolean;
    unit: string;
    scaled: bigint;
    serviceName?: string;
  }): void => {
    const {
      startDate,
      isCurrentMonth,
      isPrevMonth,
      isPrevComparable,
      periodEstimated,
      unit,
      scaled,
      serviceName,
    } = params;

    currenciesAll.add(unit);

    if (isCurrentMonth) {
      hasCurrentMetric = true;
      currentMtdScaled += scaled;

      const dayEntry = currentDailyMap.get(startDate) ?? {
        amountScaled: 0n,
        currencies: new Set<string>(),
        estimated: false,
      };
      dayEntry.amountScaled += scaled;
      dayEntry.currencies.add(unit);
      dayEntry.estimated = dayEntry.estimated || periodEstimated;
      currentDailyMap.set(startDate, dayEntry);

      if (serviceName !== undefined) {
        const svcEntry = currentServiceMap.get(serviceName) ?? {
          amountScaled: 0n,
          currencies: new Set<string>(),
          estimated: false,
        };
        svcEntry.amountScaled += scaled;
        svcEntry.currencies.add(unit);
        svcEntry.estimated = svcEntry.estimated || periodEstimated;
        currentServiceMap.set(serviceName, svcEntry);
      }
    } else if (isPrevMonth) {
      hasPrevMonthMetric = true;
      prevMonthScaled += scaled;
      if (isPrevComparable) {
        hasPrevComparableMetric = true;
        prevComparableScaled += scaled;
      }
    }
  };

  for (const period of resultsByTime) {
    const startDate = period.TimePeriod?.Start?.slice(0, 10);
    if (!startDate) {
      continue;
    }

    const isCurrentMonth =
      startDate >= windows.currentMonthStart &&
      startDate < windows.currentMonthEndExclusive;
    const isPrevMonth =
      startDate >= windows.previousMonthStart &&
      startDate < windows.previousMonthEndExclusive;
    const isPrevComparable =
      startDate >= windows.comparablePeriodStart &&
      startDate < windows.comparablePeriodEndExclusive;

    if (!isCurrentMonth && !isPrevMonth) {
      continue;
    }

    const periodEstimated = Boolean(period.Estimated);
    if (isCurrentMonth && periodEstimated) {
      anyCurrentEstimated = true;
    }

    const groups = period.Groups ?? [];
    if (groups.length > 0) {
      for (const group of groups) {
        const serviceName = group.Keys?.[0]?.trim() || "Unspecified Service";
        const metricVal = group.Metrics?.[metric];
        if (!metricVal?.Amount) {
          continue;
        }
        const unit = (metricVal.Unit ?? "USD").trim() || "USD";
        const scaled = parseDecimalToScaledBigInt(metricVal.Amount);
        recordMetric({
          startDate,
          isCurrentMonth,
          isPrevMonth,
          isPrevComparable,
          periodEstimated,
          unit,
          scaled,
          serviceName,
        });
      }
    } else if (period.Total?.[metric]?.Amount) {
      const metricVal = period.Total[metric]!;
      const unit = (metricVal.Unit ?? "USD").trim() || "USD";
      const scaled = parseDecimalToScaledBigInt(metricVal.Amount);
      recordMetric({
        startDate,
        isCurrentMonth,
        isPrevMonth,
        isPrevComparable,
        periodEstimated,
        unit,
        scaled,
      });
    }
  }

  const hasAnyMetricEntry = hasCurrentMetric || hasPrevMonthMetric;
  const currenciesFound = Array.from(currenciesAll).sort();
  const multiCurrencyDetected = currenciesFound.length > 1;
  const primaryCurrency =
    currenciesFound.length === 1
      ? currenciesFound[0]!
      : multiCurrencyDetected
        ? null
        : "USD";

  const dailyTrend = Array.from(currentDailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, entry]) => ({
      date,
      amount: formatScaledBigIntToDecimalString(entry.amountScaled),
      currency:
        entry.currencies.size === 1
          ? Array.from(entry.currencies)[0]!
          : (primaryCurrency ?? "MIXED"),
      estimated: entry.estimated,
    }));

  const serviceBreakdown = Array.from(currentServiceMap.entries())
    .sort((a, b) => {
      if (b[1].amountScaled !== a[1].amountScaled) {
        return b[1].amountScaled > a[1].amountScaled ? 1 : -1;
      }
      return a[0].localeCompare(b[0]);
    })
    .map(([service, entry]) => ({
      service,
      amount: formatScaledBigIntToDecimalString(entry.amountScaled),
      currency:
        entry.currencies.size === 1
          ? Array.from(entry.currencies)[0]!
          : (primaryCurrency ?? "MIXED"),
      sharePercent:
        multiCurrencyDetected || !hasCurrentMetric
          ? null
          : computeSharePercent(entry.amountScaled, currentMtdScaled),
      estimated: entry.estimated,
    }));

  const currentMonthToDateAmount =
    multiCurrencyDetected || !hasCurrentMetric
      ? null
      : formatScaledBigIntToDecimalString(currentMtdScaled);
  const previousMonthTotalAmount =
    multiCurrencyDetected || !hasPrevMonthMetric
      ? null
      : formatScaledBigIntToDecimalString(prevMonthScaled);
  const previousComparableAmount =
    multiCurrencyDetected || !hasPrevComparableMetric
      ? null
      : formatScaledBigIntToDecimalString(prevComparableScaled);

  const canComparePeriods =
    !multiCurrencyDetected && hasCurrentMetric && hasPrevComparableMetric;
  const comparableDeltaAmount = canComparePeriods
    ? formatScaledBigIntToDecimalString(currentMtdScaled - prevComparableScaled)
    : null;
  const comparableDeltaPercent = canComparePeriods
    ? computeComparableDeltaPercent(currentMtdScaled, prevComparableScaled)
    : null;

  const nonZeroBilledServicesCount = serviceBreakdown.filter(
    (entry) => entry.amount !== "0.00",
  ).length;

  return {
    cacheKey,
    metric,
    region,
    windows,
    currency: primaryCurrency,
    multiCurrencyDetected,
    currenciesFound,
    currentMonthToDateAmount,
    previousMonthTotalAmount,
    previousComparableAmount,
    comparableDeltaAmount,
    comparableDeltaPercent,
    estimated: anyCurrentEstimated,
    billedServicesCount: nonZeroBilledServicesCount,
    dailyTrend,
    serviceBreakdown,
    emptyData: !hasAnyMetricEntry,
    awsRequestsConsumed,
  };
}

export async function fetchAwsCostExplorerSummary(params: {
  target: CloudConnectionTarget;
  config: AwsIntegrationRuntimeConfig;
  clientFactory?: AwsClientFactory;
  metric?: CloudCostMetric;
  now?: Date;
  onBeforeApiRequest: () => Promise<void>;
}): Promise<NormalizedCostAnalytics> {
  const {
    target,
    config,
    clientFactory = getActiveAwsClientFactory(),
    metric = "UnblendedCost",
    now = new Date(),
    onBeforeApiRequest,
  } = params;

  assertAwsIntegrationEnabled(config);
  if (!config.costExplorerEnabled) {
    throw new AppError(
      "AWS Cost Explorer analytics is disabled by server configuration.",
      503,
      "AWS_COST_EXPLORER_DISABLED",
    );
  }

  const session = await assumeCustomerReadOnlyRole(target, clientFactory, config);
  if (!clientFactory.createCostExplorerClient) {
    throw new AppError(
      "AWS Cost Explorer client factory is unavailable",
      500,
      "INTERNAL_ERROR",
    );
  }

  const ceRegion = config.costExplorerRegion;
  const ceClient = clientFactory.createCostExplorerClient(ceRegion, session.credentials);
  const windows = computeCostExplorerWindows(now);
  const cacheKey = buildCostCacheKey({
    ownerId: target.ownerId,
    connectionId: target.connectionId,
    accountId: session.verifiedAccountId,
    metric,
    windows,
  });

  const allResults: ResultByTime[] = [];
  let nextPageToken: string | undefined;
  let pages = 0;

  try {
    do {
      pages += 1;
      await onBeforeApiRequest();

      const resp = await ceClient.send(
        new GetCostAndUsageCommand({
          TimePeriod: {
            Start: windows.queryStart,
            End: windows.queryEndExclusive,
          },
          Granularity: "DAILY",
          Metrics: [metric],
          GroupBy: [{ Type: "DIMENSION", Key: "SERVICE" }],
          // Enforce linked-account scoping so management accounts never leak sibling accounts.
          Filter: {
            Dimensions: {
              Key: "LINKED_ACCOUNT",
              Values: [session.verifiedAccountId],
            },
          },
          ...(nextPageToken ? { NextPageToken: nextPageToken } : {}),
        }),
        { abortSignal: AbortSignal.timeout(config.requestTimeoutMs) },
      );

      if (resp.ResultsByTime) {
        allResults.push(...resp.ResultsByTime);
      }
      nextPageToken = resp.NextPageToken;
    } while (nextPageToken && pages < MAX_COST_EXPLORER_PAGES);
  } catch (err: unknown) {
    throw mapCostExplorerError(err);
  }

  return aggregateCostExplorerResults({
    resultsByTime: allResults,
    windows,
    metric,
    region: ceRegion,
    cacheKey,
    awsRequestsConsumed: pages,
  });
}
