import { describe, expect, it } from "vitest";
import { ApiClientError } from "@/lib/api/client.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import {
  formatDurationMs,
  formatEnvironmentLabel,
  formatProviderLabel,
  formatResourceTypeLabel,
  formatUsd,
} from "./formatters.ts";

describe("formatters and error message utilities", () => {
  it("formats USD amounts from decimal strings and numbers safely", () => {
    expect(formatUsd("1250.50")).toBe("$1,250.50");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(420, { compactWhole: true })).toBe("$420");
    expect(formatUsd(undefined, { fallback: "N/A" })).toBe("N/A");
  });

  it("formats millisecond durations and MTTR values clearly", () => {
    expect(formatDurationMs(null, "N/A")).toBe("N/A");
    expect(formatDurationMs(45_000)).toBe("45s");
    expect(formatDurationMs(125_000)).toBe("2m 5s");
    expect(formatDurationMs(3_720_000)).toBe("1h 2m");
    expect(formatDurationMs(90_000_000)).toBe("1d 1h");
  });

  it("maps enum values to operator-friendly labels", () => {
    expect(formatEnvironmentLabel("PRODUCTION")).toBe("Production");
    expect(formatEnvironmentLabel("TESTING")).toBe("Testing");
    expect(formatProviderLabel("ON_PREMISES")).toBe("On-Premises");
    expect(formatResourceTypeLabel("API_SERVICE")).toBe("API Service");
  });

  it("translates known backend ApiClientError codes safely without leaking internals", () => {
    const err = new ApiClientError("raw db error", {
      statusCode: 409,
      code: "CIRCULAR_DEPENDENCY",
    });
    expect(getFriendlyErrorMessage(err)).toMatch(/introduce a cycle/i);

    const serverErr = new ApiClientError("MongoServerError: stack detail", {
      statusCode: 500,
      code: "INTERNAL_SERVER_ERROR",
    });
    expect(getFriendlyErrorMessage(serverErr)).not.toContain("MongoServerError");
  });
});
