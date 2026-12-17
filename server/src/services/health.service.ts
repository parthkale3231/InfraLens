import { pingDatabase } from "../config/database.js";
import { isApplicationShuttingDown } from "./lifecycle.service.js";

export type DependencyStatus = "UP" | "DOWN";

export interface ReadinessCheckResult {
  ready: boolean;
  status: "READY" | "NOT_READY";
  checks: {
    database: DependencyStatus;
  };
}

export interface ReadinessEvaluationOptions {
  isShuttingDown?: boolean | (() => boolean);
  timeoutMs?: number;
}

function checkShuttingDown(option?: boolean | (() => boolean)): boolean {
  if (typeof option === "function") {
    return option();
  }

  if (typeof option === "boolean") {
    return option;
  }

  return isApplicationShuttingDown();
}

/**
 * Evaluates application readiness for serving database-dependent traffic.
 * Checks shutdown state both before and after the bounded MongoDB ping so
 * in-flight probes completing during shutdown never report READY.
 */
export async function evaluateReadiness(
  options: ReadinessEvaluationOptions = {},
): Promise<ReadinessCheckResult> {
  if (checkShuttingDown(options.isShuttingDown)) {
    return {
      ready: false,
      status: "NOT_READY",
      checks: {
        database: "DOWN",
      },
    };
  }

  const databaseUp = await pingDatabase(options.timeoutMs);

  if (checkShuttingDown(options.isShuttingDown) || !databaseUp) {
    return {
      ready: false,
      status: "NOT_READY",
      checks: {
        database: "DOWN",
      },
    };
  }

  return {
    ready: true,
    status: "READY",
    checks: {
      database: "UP",
    },
  };
}
