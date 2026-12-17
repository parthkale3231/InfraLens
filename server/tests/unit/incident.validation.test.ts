import {
  createIncidentNoteSchema,
  createIncidentSchema,
  incidentIdSchema,
  incidentQuerySchema,
  updateIncidentStatusSchema,
} from "@infralens/shared";
import { describe, expect, it } from "vitest";

const VALID_OBJECT_ID_UPPER = "65F1A2B3C4D5E6F7A8B9C0D1";
const VALID_OBJECT_ID_MIXED = "65f1A2b3C4d5E6f7a8B9c0D2";

describe("incident shared Zod validation schemas", () => {
  it("validates and normalizes incidentIdSchema to lowercase", () => {
    expect(incidentIdSchema.parse(`  ${VALID_OBJECT_ID_UPPER} `)).toBe(
      VALID_OBJECT_ID_UPPER.toLowerCase(),
    );
    expect(incidentIdSchema.parse(VALID_OBJECT_ID_MIXED)).toBe(
      VALID_OBJECT_ID_MIXED.toLowerCase(),
    );
    expect(incidentIdSchema.safeParse("not-an-object-id").success).toBe(false);
    expect(incidentIdSchema.safeParse(`${VALID_OBJECT_ID_UPPER}!`).success).toBe(false);
  });

  it("validates createIncidentSchema, trims strings, normalizes originResourceId, and rejects forged fields", () => {
    const parsed = createIncidentSchema.parse({
      title: "  Production database unavailable  ",
      description: "  Orders database is timing out for all payment requests.  ",
      severity: "P1",
      originResourceId: VALID_OBJECT_ID_UPPER,
    });

    expect(parsed).toEqual({
      title: "Production database unavailable",
      description: "Orders database is timing out for all payment requests.",
      severity: "P1",
      originResourceId: VALID_OBJECT_ID_UPPER.toLowerCase(),
    });

    expect(
      createIncidentSchema.safeParse({
        title: "DB",
        description: "Valid description long enough",
        severity: "P1",
        originResourceId: VALID_OBJECT_ID_UPPER,
      }).success,
    ).toBe(false);

    expect(
      createIncidentSchema.safeParse({
        title: "Valid incident title",
        description: "Too short",
        severity: "P1",
        originResourceId: VALID_OBJECT_ID_UPPER,
      }).success,
    ).toBe(false);

    expect(
      createIncidentSchema.safeParse({
        title: "Valid incident title",
        description: "Valid description long enough",
        severity: "P0",
        originResourceId: VALID_OBJECT_ID_UPPER,
      }).success,
    ).toBe(false);

    expect(
      createIncidentSchema.safeParse({
        title: "Valid incident title",
        description: "Valid description long enough",
        severity: "P2",
        originResourceId: "invalid-id",
      }).success,
    ).toBe(false);

    for (const forbiddenField of [
      { ownerId: VALID_OBJECT_ID_UPPER },
      { incidentNumber: "INC-9999" },
      { source: "SIMULATION" },
      { status: "RESOLVED" },
      { openedAt: new Date().toISOString() },
      { resolvedAt: new Date().toISOString() },
      { reopenedCount: 3 },
      { impactSnapshot: {} },
      { timeline: [] },
      { _id: VALID_OBJECT_ID_UPPER },
      { __v: 1 },
    ]) {
      expect(
        createIncidentSchema.safeParse({
          title: "Valid incident title",
          description: "Valid description long enough",
          severity: "P2",
          originResourceId: VALID_OBJECT_ID_UPPER,
          ...forbiddenField,
        }).success,
      ).toBe(false);
    }
  });

  it("validates updateIncidentStatusSchema and enforces field pairing constraints", () => {
    expect(updateIncidentStatusSchema.parse({ status: "INVESTIGATING" })).toEqual({
      status: "INVESTIGATING",
    });

    expect(
      updateIncidentStatusSchema.parse({
        status: "RESOLVED",
        resolutionSummary: "  Connection pool limits restored and verified healthy.  ",
      }),
    ).toEqual({
      status: "RESOLVED",
      resolutionSummary: "Connection pool limits restored and verified healthy.",
    });

    expect(
      updateIncidentStatusSchema.parse({
        status: "INVESTIGATING",
        reason: "  Latency spiked again after failover  ",
      }),
    ).toEqual({
      status: "INVESTIGATING",
      reason: "Latency spiked again after failover",
    });

    // resolutionSummary is forbidden on non-RESOLVED transitions
    expect(
      updateIncidentStatusSchema.safeParse({
        status: "MITIGATED",
        resolutionSummary: "Connection pool limits restored and verified healthy.",
      }).success,
    ).toBe(false);

    // reason is forbidden on non-INVESTIGATING transitions
    expect(
      updateIncidentStatusSchema.safeParse({
        status: "RESOLVED",
        resolutionSummary: "Connection pool limits restored and verified healthy.",
        reason: "Unexpected reason",
      }).success,
    ).toBe(false);

    // Too-short resolutionSummary rejected
    expect(
      updateIncidentStatusSchema.safeParse({
        status: "RESOLVED",
        resolutionSummary: "Fixed",
      }).success,
    ).toBe(false);

    // Blank reason rejected
    expect(
      updateIncidentStatusSchema.safeParse({
        status: "INVESTIGATING",
        reason: "   ",
      }).success,
    ).toBe(false);

    // Client timestamps/reopenedCount rejected
    expect(
      updateIncidentStatusSchema.safeParse({
        status: "MITIGATED",
        mitigatedAt: new Date().toISOString(),
      }).success,
    ).toBe(false);
  });

  it("validates createIncidentNoteSchema and incidentQuerySchema", () => {
    expect(
      createIncidentNoteSchema.parse({ message: "  Checked RDS CPU metrics.  " }),
    ).toEqual({
      message: "Checked RDS CPU metrics.",
    });

    expect(createIncidentNoteSchema.safeParse({ message: "   " }).success).toBe(false);
    expect(
      createIncidentNoteSchema.safeParse({
        message: "Valid note",
        actorId: VALID_OBJECT_ID_UPPER,
      }).success,
    ).toBe(false);

    expect(incidentQuerySchema.parse({ search: "   " })).toEqual({
      page: 1,
      limit: 10,
      search: undefined,
      sortOrder: "desc",
    });

    expect(
      incidentQuerySchema.parse({
        page: "2",
        limit: "25",
        severity: "P1",
        status: "OPEN",
        originResourceId: VALID_OBJECT_ID_UPPER,
        sortOrder: "asc",
        search: "INC-0001",
      }),
    ).toEqual({
      page: 2,
      limit: 25,
      severity: "P1",
      status: "OPEN",
      originResourceId: VALID_OBJECT_ID_UPPER.toLowerCase(),
      sortOrder: "asc",
      search: "INC-0001",
    });

    expect(
      incidentQuerySchema.safeParse({ ownerId: VALID_OBJECT_ID_UPPER }).success,
    ).toBe(false);
  });
});
