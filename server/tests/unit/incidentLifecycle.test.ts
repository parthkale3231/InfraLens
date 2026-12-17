import type { IncidentStatus } from "@infralens/shared";
import { describe, expect, it } from "vitest";
import { AppError } from "../../src/errors/AppError.js";
import {
  ALLOWED_INCIDENT_TRANSITIONS,
  getRequiredTransitionTimelineSlots,
  getReservedLifecycleSlots,
  isAllowedIncidentTransition,
  validateIncidentTransition,
} from "../../src/utils/incidentLifecycle.js";

describe("incidentLifecycle state transition engine", () => {
  it("allows every documented forward and reopen transition with matching timeline metadata", () => {
    expect(validateIncidentTransition("OPEN", "INVESTIGATING")).toEqual({
      previousStatus: "OPEN",
      newStatus: "INVESTIGATING",
      eventType: "INVESTIGATION_STARTED",
      eventMessage: "Investigation started",
      isReopen: false,
    });

    expect(validateIncidentTransition("INVESTIGATING", "MITIGATED")).toEqual({
      previousStatus: "INVESTIGATING",
      newStatus: "MITIGATED",
      eventType: "INCIDENT_MITIGATED",
      eventMessage: "Incident mitigated",
      isReopen: false,
    });

    expect(
      validateIncidentTransition("MITIGATED", "RESOLVED", {
        resolutionSummary: "Restored primary database replica and verified queries.",
      }),
    ).toEqual({
      previousStatus: "MITIGATED",
      newStatus: "RESOLVED",
      eventType: "INCIDENT_RESOLVED",
      eventMessage:
        "Incident resolved: Restored primary database replica and verified queries.",
      isReopen: false,
      resolutionSummary: "Restored primary database replica and verified queries.",
    });

    expect(
      validateIncidentTransition("RESOLVED", "INVESTIGATING", {
        reason: "Primary connection errors reappeared under peak load.",
      }),
    ).toEqual({
      previousStatus: "RESOLVED",
      newStatus: "INVESTIGATING",
      eventType: "INCIDENT_REOPENED",
      eventMessage:
        "Incident reopened: Primary connection errors reappeared under peak load.",
      isReopen: true,
    });
  });

  it("rejects all invalid and unchanged status transitions with HTTP 409 INVALID_STATUS_TRANSITION", () => {
    const statuses: IncidentStatus[] = ["OPEN", "INVESTIGATING", "MITIGATED", "RESOLVED"];

    for (const from of statuses) {
      for (const to of statuses) {
        const expectedAllowed = ALLOWED_INCIDENT_TRANSITIONS[from].includes(to);
        expect(isAllowedIncidentTransition(from, to)).toBe(expectedAllowed);

        if (!expectedAllowed) {
          let caught: unknown;
          try {
            validateIncidentTransition(from, to);
          } catch (error) {
            caught = error;
          }

          expect(caught).toBeInstanceOf(AppError);
          expect((caught as AppError).statusCode).toBe(409);
          expect((caught as AppError).code).toBe("INVALID_STATUS_TRANSITION");
        }
      }
    }
  });

  it("requires a resolutionSummary when resolving and a reason when reopening", () => {
    expect(() => validateIncidentTransition("MITIGATED", "RESOLVED")).toThrowError(
      AppError,
    );

    try {
      validateIncidentTransition("MITIGATED", "RESOLVED", {
        resolutionSummary: "   ",
      });
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).statusCode).toBe(400);
      expect((error as AppError).code).toBe("RESOLUTION_SUMMARY_REQUIRED");
    }

    try {
      validateIncidentTransition("RESOLVED", "INVESTIGATING", {
        reason: "   ",
      });
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).statusCode).toBe(400);
      expect((error as AppError).code).toBe("REOPEN_REASON_REQUIRED");
    }

    try {
      validateIncidentTransition("OPEN", "INVESTIGATING", {
        reason: "Not reopening",
      });
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).statusCode).toBe(400);
      expect((error as AppError).code).toBe("VALIDATION_ERROR");
    }
  });

  it("computes reserved timeline slots and required transition capacity deterministically", () => {
    expect(getReservedLifecycleSlots("OPEN")).toBe(3);
    expect(getReservedLifecycleSlots("INVESTIGATING")).toBe(2);
    expect(getReservedLifecycleSlots("MITIGATED")).toBe(1);
    expect(getReservedLifecycleSlots("RESOLVED")).toBe(0);

    expect(getRequiredTransitionTimelineSlots("INVESTIGATING")).toBe(3);
    expect(getRequiredTransitionTimelineSlots("MITIGATED")).toBe(2);
    expect(getRequiredTransitionTimelineSlots("RESOLVED")).toBe(1);
  });
});
