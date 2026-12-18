export type DateTimeInput = string | number | Date | null | undefined;

export interface FormatDateTimeOptions {
  fallback?: string;
  timeZone?: string;
  locale?: string;
}

export interface FormatRelativeTimeOptions {
  fallback?: string;
  locale?: string;
}

const DEFAULT_FALLBACK = "Unavailable";

export function parseValidDate(value: DateTimeInput): Date | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Formats a date/timestamp in the user's browser timezone (unless overridden)
 * as a concise console timestamp, e.g. `17 Dec 2026, 9:18 PM`.
 */
export function formatDateTime(
  value: DateTimeInput,
  options: FormatDateTimeOptions = {},
): string {
  const { fallback = DEFAULT_FALLBACK, timeZone, locale = "en-GB" } = options;
  const date = parseValidDate(value);

  if (!date) {
    return fallback;
  }

  try {
    const formatter = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      ...(timeZone ? { timeZone } : {}),
    });

    const parts = formatter.formatToParts(date);
    return parts
      .map((part) => (part.type === "dayPeriod" ? part.value.toUpperCase() : part.value))
      .join("")
      .replace(/[\u202f\u00a0]/g, " ");
  } catch {
    return fallback;
  }
}

/**
 * Returns an exact ISO-8601 string suitable for `title` / tooltip attributes,
 * or `undefined` when the input is missing or invalid.
 */
export function formatExactTimestampTooltip(value: DateTimeInput): string | undefined {
  const date = parseValidDate(value);
  return date ? date.toISOString() : undefined;
}

const RELATIVE_TIME_DIVISIONS: readonly {
  amount: number;
  unit: Intl.RelativeTimeFormatUnit;
}[] = [
  { amount: 60, unit: "second" },
  { amount: 60, unit: "minute" },
  { amount: 24, unit: "hour" },
  { amount: 7, unit: "day" },
  { amount: 4.34524, unit: "week" },
  { amount: 12, unit: "month" },
  { amount: Number.POSITIVE_INFINITY, unit: "year" },
];

/**
 * Formats a relative time string relative to `referenceDate` using `Intl.RelativeTimeFormat`.
 */
export function formatRelativeTime(
  value: DateTimeInput,
  referenceDate: Date = new Date(),
  options: FormatRelativeTimeOptions = {},
): string {
  const { fallback = DEFAULT_FALLBACK, locale = "en" } = options;
  const date = parseValidDate(value);

  if (!date || Number.isNaN(referenceDate.getTime())) {
    return fallback;
  }

  const diffSeconds = Math.round((date.getTime() - referenceDate.getTime()) / 1000);
  if (Math.abs(diffSeconds) < 10) {
    return "just now";
  }

  try {
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    let duration = diffSeconds;

    for (const division of RELATIVE_TIME_DIVISIONS) {
      if (Math.abs(duration) < division.amount) {
        return rtf.format(Math.round(duration), division.unit);
      }
      duration /= division.amount;
    }

    return fallback;
  } catch {
    return fallback;
  }
}
