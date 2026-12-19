import {
  createResourceSchema,
  refreshCloudCostsSchema,
  resourceIdSchema,
  resourceQuerySchema,
  updateResourceSchema,
} from "@infralens/shared";
import type { Request, Response } from "express";
import { AppError } from "../errors/AppError.js";
import * as cloudMonitoringService from "../services/cloudMonitoring.service.js";
import * as resourceService from "../services/resource.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { getAuthenticatedUserId } from "../utils/authorization.js";

function parseResourceIdParam(rawId: string | string[] | undefined): string {
  const parsed = resourceIdSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new AppError("Invalid resource identifier", 400, "INVALID_ID");
  }

  return parsed.data;
}

export async function createResource(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const input = createResourceSchema.parse(req.body);
  const resource = await resourceService.createResource(ownerId, input);

  sendSuccess(res, "Resource created successfully", { resource }, 201);
}

export async function listResources(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const query = resourceQuerySchema.parse(req.query);
  const result = await resourceService.listResources(ownerId, query);

  sendSuccess(res, "Resources retrieved successfully", result, 200);
}

export async function getResourceById(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const resourceId = parseResourceIdParam(req.params["id"]);
  const resource = await resourceService.getResourceById(ownerId, resourceId);

  sendSuccess(res, "Resource retrieved successfully", { resource }, 200);
}

export async function updateResource(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const resourceId = parseResourceIdParam(req.params["id"]);
  const input = updateResourceSchema.parse(req.body);
  const resource = await resourceService.updateResource(ownerId, resourceId, input);

  sendSuccess(res, "Resource updated successfully", { resource }, 200);
}

export async function deleteResource(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const resourceId = parseResourceIdParam(req.params["id"]);
  await resourceService.deleteResource(ownerId, resourceId);

  sendSuccess(res, "Resource deleted successfully", null, 200);
}

export async function getResourceStats(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const stats = await resourceService.getResourceStats(ownerId);

  sendSuccess(res, "Infrastructure statistics retrieved", stats, 200);
}

export async function getResourceMetrics(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const resourceId = parseResourceIdParam(req.params["id"]);
  const result = await cloudMonitoringService.getSingleResourceMetrics(
    ownerId,
    resourceId,
  );

  sendSuccess(res, "Resource CloudWatch metrics retrieved", result, 200);
}

export async function refreshResourceMetrics(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const resourceId = parseResourceIdParam(req.params["id"]);
  refreshCloudCostsSchema.parse(req.body);
  const result = await cloudMonitoringService.refreshSingleResourceMetrics(
    ownerId,
    resourceId,
  );

  sendSuccess(res, "Resource CloudWatch metrics refreshed", result, 200);
}
