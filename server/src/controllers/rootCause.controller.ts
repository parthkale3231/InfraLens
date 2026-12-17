import { incidentIdSchema, resourceIdSchema } from "@infralens/shared";
import type { Request, Response } from "express";
import { AppError } from "../errors/AppError.js";
import * as rootCauseService from "../services/rootCause.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { getAuthenticatedUserId } from "../utils/authorization.js";

function parseResourceIdParam(rawId: string | string[] | undefined): string {
  const parsed = resourceIdSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new AppError("Invalid resource identifier", 400, "INVALID_ID");
  }

  return parsed.data;
}

function parseIncidentIdParam(rawId: string | string[] | undefined): string {
  const parsed = incidentIdSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new AppError("Invalid incident identifier", 400, "INVALID_ID");
  }

  return parsed.data;
}

export async function getResourceRootCause(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const resourceId = parseResourceIdParam(req.params["id"]);
  const analysis = await rootCauseService.analyzeResourceRootCause(ownerId, resourceId);

  sendSuccess(res, "Root cause analysis completed", analysis, 200);
}

export async function getIncidentRootCause(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const incidentId = parseIncidentIdParam(req.params["id"]);
  const result = await rootCauseService.analyzeIncidentRootCause(ownerId, incidentId);

  sendSuccess(res, "Incident root cause analysis completed", result, 200);
}
