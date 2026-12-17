import {
  createIncidentNoteSchema,
  createIncidentSchema,
  incidentIdSchema,
  incidentQuerySchema,
  incidentStatsQuerySchema,
  updateIncidentStatusSchema,
} from "@infralens/shared";
import type { Request, Response } from "express";
import { AppError } from "../errors/AppError.js";
import * as incidentService from "../services/incident.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { getAuthenticatedUserId } from "../utils/authorization.js";

function parseIncidentIdParam(rawId: string | string[] | undefined): string {
  const parsed = incidentIdSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new AppError("Invalid incident identifier", 400, "INVALID_ID");
  }

  return parsed.data;
}

export async function createIncident(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const input = createIncidentSchema.parse(req.body);
  const incident = await incidentService.createIncident(ownerId, input);

  sendSuccess(res, "Incident created successfully", { incident }, 201);
}

export async function listIncidents(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const query = incidentQuerySchema.parse(req.query);
  const result = await incidentService.listIncidents(ownerId, query);

  sendSuccess(res, "Incidents retrieved successfully", result, 200);
}

export async function getIncidentStats(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const query = incidentStatsQuerySchema.parse(req.query);
  const stats = await incidentService.getIncidentStats(ownerId, query);

  sendSuccess(res, "Incident statistics retrieved", stats, 200);
}

export async function getIncidentById(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const incidentId = parseIncidentIdParam(req.params["id"]);
  const incident = await incidentService.getIncidentById(ownerId, incidentId);

  sendSuccess(res, "Incident retrieved successfully", { incident }, 200);
}

export async function updateIncidentStatus(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const incidentId = parseIncidentIdParam(req.params["id"]);
  const input = updateIncidentStatusSchema.parse(req.body);
  const incident = await incidentService.transitionIncidentStatus(
    ownerId,
    incidentId,
    input,
  );

  sendSuccess(res, "Incident status updated successfully", { incident }, 200);
}

export async function addInvestigationNote(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const incidentId = parseIncidentIdParam(req.params["id"]);
  const input = createIncidentNoteSchema.parse(req.body);
  const result = await incidentService.addInvestigationNote(ownerId, incidentId, input);

  sendSuccess(res, "Investigation note added successfully", result, 201);
}

export async function getIncidentTimeline(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const incidentId = parseIncidentIdParam(req.params["id"]);
  const result = await incidentService.getIncidentTimeline(ownerId, incidentId);

  sendSuccess(res, "Incident timeline retrieved successfully", result, 200);
}
