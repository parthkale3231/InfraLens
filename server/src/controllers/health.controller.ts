import type { Request, Response } from "express";
import { env } from "../config/env.js";
import { evaluateReadiness, type DependencyStatus } from "../services/health.service.js";
import { sendError, sendSuccess } from "../utils/apiResponse.js";

interface LivenessPayload {
  status: "UP";
}

interface ReadinessPayload {
  status: "READY";
  checks: {
    database: DependencyStatus;
  };
}

/**
 * Preserves the baseline general health endpoint contract.
 */
export function getHealth(_req: Request, res: Response): void {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({
    success: true,
    message: "InfraLens API is running",
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
}

/**
 * Kubernetes-compatible liveness probe verifying process responsiveness
 * without touching external dependencies or database connections.
 */
export function getLiveness(_req: Request, res: Response): void {
  res.setHeader("Cache-Control", "no-store");
  sendSuccess<LivenessPayload>(res, "Application is alive", { status: "UP" }, 200);
}

/**
 * Kubernetes-compatible readiness probe verifying database availability
 * before allowing traffic to database-dependent routes.
 */
export async function getReadiness(_req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "no-store");

  const readiness = await evaluateReadiness();

  if (!readiness.ready) {
    sendError(res, "Application is not ready", "SERVICE_UNAVAILABLE", 503);
    return;
  }

  sendSuccess<ReadinessPayload>(
    res,
    "Application is ready",
    {
      status: "READY",
      checks: readiness.checks,
    },
    200,
  );
}
