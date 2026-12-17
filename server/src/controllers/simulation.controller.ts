import {
  createSimulationSchema,
  recoverSimulationSchema,
  resourceIdSchema,
  simulationIdSchema,
  simulationQuerySchema,
} from "@infralens/shared";
import type { Request, Response } from "express";
import { AppError } from "../errors/AppError.js";
import * as simulationService from "../services/simulation.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { getAuthenticatedUserId } from "../utils/authorization.js";

function parseSimulationIdParam(rawId: string | string[] | undefined): string {
  const parsed = simulationIdSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new AppError("Invalid simulation identifier", 400, "INVALID_ID");
  }

  return parsed.data;
}

function parseResourceIdParam(rawId: string | string[] | undefined): string {
  const parsed = resourceIdSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new AppError("Invalid resource identifier", 400, "INVALID_ID");
  }

  return parsed.data;
}

export async function startSimulation(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const input = createSimulationSchema.parse(req.body);
  const result = await simulationService.startSimulation(ownerId, input);

  sendSuccess(res, "Failure simulation started successfully", result, 201);
}

export async function getActiveSimulation(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const result = await simulationService.getActiveSimulation(ownerId);

  sendSuccess(res, "Active failure simulation retrieved", result, 200);
}

export async function listSimulations(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const query = simulationQuerySchema.parse(req.query);
  const result = await simulationService.listSimulations(ownerId, query);

  sendSuccess(res, "Simulations retrieved successfully", result, 200);
}

export async function getSimulationById(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const simulationId = parseSimulationIdParam(req.params["id"]);
  const result = await simulationService.getSimulationById(ownerId, simulationId);

  sendSuccess(res, "Simulation retrieved successfully", result, 200);
}

export async function getSimulationRootCause(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const simulationId = parseSimulationIdParam(req.params["id"]);
  const resourceId = parseResourceIdParam(req.params["resourceId"]);
  const result = await simulationService.analyzeSimulationRootCause(
    ownerId,
    simulationId,
    resourceId,
  );

  sendSuccess(res, "Simulated root cause analysis completed", result, 200);
}

export async function recoverSimulation(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const simulationId = parseSimulationIdParam(req.params["id"]);
  const bodyPayload: unknown = req.body === undefined ? {} : req.body;
  const input = recoverSimulationSchema.parse(bodyPayload);
  const result = await simulationService.recoverSimulation(ownerId, simulationId, input);

  sendSuccess(res, "Failure simulation recovered successfully", result, 200);
}
