import { createDependencySchema, resourceIdSchema } from "@infralens/shared";
import type { Request, Response } from "express";
import { AppError } from "../errors/AppError.js";
import * as dependencyService from "../services/dependency.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { getAuthenticatedUserId } from "../utils/authorization.js";

function parseResourceIdParam(rawId: string | string[] | undefined): string {
  const parsed = resourceIdSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new AppError("Invalid resource identifier", 400, "INVALID_ID");
  }

  return parsed.data;
}

export async function createDependency(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const sourceResourceId = parseResourceIdParam(req.params["id"]);
  const { dependencyId } = createDependencySchema.parse(req.body);

  const dependency = await dependencyService.createDependency(
    ownerId,
    sourceResourceId,
    dependencyId,
  );

  sendSuccess(res, "Dependency created successfully", { dependency }, 201);
}

export async function getResourceDependencies(
  req: Request,
  res: Response,
): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const resourceId = parseResourceIdParam(req.params["id"]);

  const result = await dependencyService.getResourceDependencies(ownerId, resourceId);

  sendSuccess(res, "Resource dependencies retrieved successfully", result, 200);
}

export async function deleteDependency(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const sourceResourceId = parseResourceIdParam(req.params["id"]);
  const targetResourceId = parseResourceIdParam(req.params["dependencyId"]);

  await dependencyService.deleteDependency(ownerId, sourceResourceId, targetResourceId);

  sendSuccess(res, "Dependency removed successfully", null, 200);
}

export async function getTopology(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const topology = await dependencyService.getInfrastructureTopology(ownerId);

  sendSuccess(res, "Infrastructure topology retrieved successfully", topology, 200);
}

export async function getFailureImpact(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const originResourceId = parseResourceIdParam(req.params["id"]);

  const impact = await dependencyService.getFailureImpactAnalysis(
    ownerId,
    originResourceId,
  );

  sendSuccess(res, "Failure impact analysis completed", impact, 200);
}
