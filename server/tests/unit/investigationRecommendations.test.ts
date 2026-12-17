import { RESOURCE_TYPES } from "@infralens/shared";
import { describe, expect, it } from "vitest";
import {
  getInvestigationRecommendations,
  INVESTIGATION_RECOMMENDATIONS_CATALOG,
} from "../../src/utils/investigationRecommendations.js";

describe("investigationRecommendations catalog", () => {
  it("covers every ResourceType with non-empty diagnostic recommendations", () => {
    expect(Object.keys(INVESTIGATION_RECOMMENDATIONS_CATALOG).sort()).toEqual(
      [...RESOURCE_TYPES].sort(),
    );

    for (const resourceType of RESOURCE_TYPES) {
      const items = getInvestigationRecommendations(resourceType);
      expect(items.length).toBeGreaterThanOrEqual(3);
      for (const item of items) {
        expect(item.trim().length).toBeGreaterThan(10);
      }
    }
  });

  it("returns fresh non-mutating arrays matching resource categories", () => {
    const dbRecs = getInvestigationRecommendations("DATABASE");
    expect(dbRecs).toContain("Verify database connectivity.");

    const rdsRecs = getInvestigationRecommendations("RDS");
    expect(rdsRecs).toContain("Inspect active connections and connection pools.");

    expect(getInvestigationRecommendations("REDIS")).toContain(
      "Review cache availability.",
    );
    expect(getInvestigationRecommendations("KUBERNETES")).toContain(
      "Inspect workload readiness.",
    );
    expect(getInvestigationRecommendations("API_SERVICE")).toContain(
      "Review recent application errors.",
    );
    expect(getInvestigationRecommendations("NETWORK")).toContain(
      "Review routing configuration.",
    );

    // Mutating returned array does not mutate underlying catalog.
    dbRecs.push("Temporary caller mutation");
    expect(getInvestigationRecommendations("DATABASE")).not.toContain(
      "Temporary caller mutation",
    );
  });
});
