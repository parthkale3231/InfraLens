import type { IncidentStatus, IncidentTimelineEventType } from "@infralens/shared";
import { AppError } from "../errors/AppError.js";

export const ALLOWED_INCIDENT_TRANSITIONS: Readonly<
  Record<IncidentStatus, readonly IncidentStatus[]>
> = {
  OPEN: ["INVESTIGATING"],
  INVESTIGATING: ["MITIGATED"],
  MITIGATED: ["RESOLVED"],
  RESOLVED: ["INVESTIGATING"],
};

/**
 * Number of timeline slots reserved after entering a given status so
 * remaining forward lifecycle transitions can always complete without
 * exceeding MAX_INCIDENT_TIMELINE_EVENTS.
 */
export const RESERVED_LIFECYCLE_SLOTS: Readonly<Record<IncidentStatus, number>> = {
  OPEN: 3, // INVESTIGATION_STARTED + INCIDENT_MITIGATED + INCIDENT_RESOLVED
  INVESTIGATING: 2, // INCIDENT_MITIGATED + INCIDENT_RESOLVED
  MITIGATED: 1, // INCIDENT_RESOLVED
  RESOLVED: 0, // Terminal until reopened (reopening requires 3 slots)
};

export function getReservedLifecycleSlots(status: IncidentStatus): number {
  return RESERVED_LIFECYCLE_SLOTS[status];
}

/**
 * Returns total timeline capacity required to transition into `nextStatus`
 * (1 slot for this transition event plus reserved slots for `nextStatus`).
 */
export function getRequiredTransitionTimelineSlots(nextStatus: IncidentStatus): number {
  return 1 + RESERVED_LIFECYCLE_SLOTS[nextStatus];
}

export interface TransitionValidationInput {
  resolutionSummary?: string;
  reason?: string;
}

export interface ValidatedTransitionOutcome {
  previousStatus: IncidentStatus;
  newStatus: IncidentStatus;
  eventType: IncidentTimelineEventType;
  eventMessage: string;
  isReopen: boolean;
  resolutionSummary?: string;
}

export function isAllowedIncidentTransition(
  currentStatus: IncidentStatus,
  nextStatus: IncidentStatus,
): boolean {
  return ALLOWED_INCIDENT_TRANSITIONS[currentStatus].includes(nextStatus);
}

/**
 * Validates incident state transitions against lifecycle invariants and
 * computes the corresponding timeline event metadata.
 */
export function validateIncidentTransition(
  currentStatus: IncidentStatus,
  nextStatus: IncidentStatus,
  input: TransitionValidationInput = {},
): ValidatedTransitionOutcome {
  if (currentStatus === nextStatus) {
    throw new AppError(
      `Incident is already in ${currentStatus} status`,
      409,
      "INVALID_STATUS_TRANSITION",
    );
  }

  if (!isAllowedIncidentTransition(currentStatus, nextStatus)) {
    throw new AppError(
      `Incident cannot transition from ${currentStatus} to ${nextStatus}`,
      409,
      "INVALID_STATUS_TRANSITION",
    );
  }

  const trimmedSummary = input.resolutionSummary?.trim();
  const trimmedReason = input.reason?.trim();

  if (currentStatus === "RESOLVED" && nextStatus === "INVESTIGATING") {
    if (!trimmedReason) {
      throw new AppError(
        "A reason is required when reopening a resolved incident",
        400,
        "REOPEN_REASON_REQUIRED",
      );
    }

    return {
      previousStatus: currentStatus,
      newStatus: nextStatus,
      eventType: "INCIDENT_REOPENED",
      eventMessage: `Incident reopened: ${trimmedReason}`,
      isReopen: true,
    };
  }

  if (trimmedReason !== undefined) {
    throw new AppError(
      "Reopen reason is only allowed when reopening a resolved incident",
      400,
      "VALIDATION_ERROR",
    );
  }

  if (nextStatus === "INVESTIGATING") {
    return {
      previousStatus: currentStatus,
      newStatus: nextStatus,
      eventType: "INVESTIGATION_STARTED",
      eventMessage: "Investigation started",
      isReopen: false,
    };
  }

  if (nextStatus === "MITIGATED") {
    return {
      previousStatus: currentStatus,
      newStatus: nextStatus,
      eventType: "INCIDENT_MITIGATED",
      eventMessage: "Incident mitigated",
      isReopen: false,
    };
  }

  if (!trimmedSummary) {
    throw new AppError(
      "A resolution summary is required when resolving an incident",
      400,
      "RESOLUTION_SUMMARY_REQUIRED",
    );
  }

  return {
    previousStatus: currentStatus,
    newStatus: nextStatus,
    eventType: "INCIDENT_RESOLVED",
    eventMessage: `Incident resolved: ${trimmedSummary}`,
    isReopen: false,
    resolutionSummary: trimmedSummary,
  };
}
