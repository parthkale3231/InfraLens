import { describe, expect, it } from "vitest";
import {
  formatDateTime,
  formatExactTimestampTooltip,
  formatRelativeTime,
  parseValidDate,
} from "./dateTime.ts";

describe("dateTime utilities", () => {
  it("formats valid timestamps in human-readable format for deterministic timezones", () => {
    const iso = "2026-12-17T21:18:00.000Z";
    expect(formatDateTime(iso, { timeZone: "UTC" })).toBe("17 Dec 2026, 9:18 PM");
    expect(formatDateTime(new Date(iso), { timeZone: "Asia/Kolkata" })).toBe(
      "18 Dec 2026, 2:48 AM",
    );
  });

  it("handles missing or invalid timestamps safely without throwing", () => {
    expect(parseValidDate(null)).toBeNull();
    expect(parseValidDate(undefined)).toBeNull();
    expect(parseValidDate("")).toBeNull();
    expect(parseValidDate("not-a-real-date")).toBeNull();

    expect(formatDateTime(null)).toBe("Unavailable");
    expect(formatDateTime(undefined)).toBe("Unavailable");
    expect(formatDateTime("invalid-date")).toBe("Unavailable");
    expect(formatDateTime("invalid", { fallback: "Not checked" })).toBe("Not checked");

    expect(formatExactTimestampTooltip("invalid")).toBeUndefined();
    expect(formatExactTimestampTooltip("2026-12-17T21:18:00Z")).toBe(
      "2026-12-17T21:18:00.000Z",
    );
  });

  it("formats relative times deterministically against a reference timestamp", () => {
    const now = new Date("2026-12-17T21:20:00.000Z");

    expect(formatRelativeTime("2026-12-17T21:19:55.000Z", now)).toBe("just now");
    expect(formatRelativeTime("2026-12-17T21:18:00.000Z", now)).toBe("2 minutes ago");
    expect(formatRelativeTime("2026-12-17T19:20:00.000Z", now)).toBe("2 hours ago");
    expect(formatRelativeTime("2026-12-16T21:20:00.000Z", now)).toBe("yesterday");
    expect(formatRelativeTime("invalid-timestamp", now)).toBe("Unavailable");
  });
});
