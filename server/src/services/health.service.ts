import { pingDatabase } from "../config/database.js";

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

/**
 * Evaluates application readiness for serving database-dependent traffic.
 * Supports a future shutdown-state check while delegating MongoDB verification
 * to the bounded ping probe.
 */
export async function evaluateReadiness(
  options: ReadinessEvaluationOptions = {},
): Promise<ReadinessCheckResult> {
  const shuttingDown =
    typeof options.isShuttingDown === "function"
      ? options.isShuttingDown()
      : (options.isShuttingDown ?? false);

  if (shuttingDown) {
    return {
      ready: false,
      status: "NOT_READY",
      checks: {
        database: "DOWN",
      },
    };
  }

  const databaseUp = await pingDatabase(options.timeoutMs);

  return {
    ready: databaseUp,
    status: databaseUp ? "READY" : "NOT_READY",
    checks: {
      database: databaseUp ? "UP" : "DOWN",
    },
  };
}
