import {
  cloudConnectionIdSchema,
  cloudMonitoringQuerySchema,
  createCloudConnectionSchema,
  discoverCloudResourcesSchema,
  importCloudResourcesSchema,
  refreshCloudCostsSchema,
  refreshCloudMonitoringSchema,
  updateCloudConnectionSchema,
  verifyCloudConnectionSchema,
} from "@infralens/shared";
import type { Request, Response } from "express";
import { AppError } from "../errors/AppError.js";
import * as cloudConnectionService from "../services/cloudConnection.service.js";
import * as cloudCostService from "../services/cloudCost.service.js";
import * as cloudMonitoringService from "../services/cloudMonitoring.service.js";
import * as cloudSyncService from "../services/cloudSync.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { getAuthenticatedUserId } from "../utils/authorization.js";

function parseConnectionIdParam(rawId: string | string[] | undefined): string {
  const parsed = cloudConnectionIdSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new AppError("Invalid cloud connection identifier", 400, "INVALID_ID");
  }
  return parsed.data;
}

export async function listConnections(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const result = await cloudConnectionService.listCloudConnections(ownerId);

  sendSuccess(res, "Cloud connections retrieved successfully", result, 200);
}

export async function createConnection(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const input = createCloudConnectionSchema.parse(req.body);
  const result = await cloudConnectionService.createCloudConnection(ownerId, input);

  sendSuccess(res, "Cloud connection initiated", result, 201);
}

export async function getConnectionById(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const connectionId = parseConnectionIdParam(req.params["id"]);
  const result = await cloudConnectionService.getCloudConnectionById(
    ownerId,
    connectionId,
  );

  sendSuccess(res, "Cloud connection retrieved successfully", result, 200);
}

export async function updateConnection(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const connectionId = parseConnectionIdParam(req.params["id"]);
  const input = updateCloudConnectionSchema.parse(req.body);
  const result = await cloudConnectionService.updateCloudConnection(
    ownerId,
    connectionId,
    input,
  );

  sendSuccess(res, "Cloud connection updated successfully", result, 200);
}

export async function verifyConnection(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const connectionId = parseConnectionIdParam(req.params["id"]);
  const input = verifyCloudConnectionSchema.parse(req.body ?? {});
  const result = await cloudConnectionService.verifyCloudConnection(
    ownerId,
    connectionId,
    input,
  );

  sendSuccess(res, "AWS connection verified successfully", result, 200);
}

export async function discoverResources(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const connectionId = parseConnectionIdParam(req.params["id"]);
  const input = discoverCloudResourcesSchema.parse(req.body ?? {});
  const result = await cloudSyncService.discoverConnectionResources(
    ownerId,
    connectionId,
    input,
  );

  sendSuccess(
    res,
    result.partialFailure
      ? "AWS discovery completed with partial service or region warnings"
      : "AWS resources discovered successfully",
    result,
    200,
  );
}

export async function importResources(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const connectionId = parseConnectionIdParam(req.params["id"]);
  const input = importCloudResourcesSchema.parse(req.body);
  const result = await cloudSyncService.importDiscoveredResources(
    ownerId,
    connectionId,
    input,
  );

  sendSuccess(res, "Selected cloud resources imported", result, 201);
}

export async function syncConnection(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const connectionId = parseConnectionIdParam(req.params["id"]);
  const result = await cloudSyncService.synchronizeCloudConnection(ownerId, connectionId);

  sendSuccess(
    res,
    result.partialFailure
      ? "Synchronization completed with partial warnings"
      : "Cloud resources synchronized successfully",
    result,
    200,
  );
}

export async function disconnectConnection(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const connectionId = parseConnectionIdParam(req.params["id"]);
  const result = await cloudSyncService.disconnectCloudConnection(ownerId, connectionId);

  sendSuccess(res, "Cloud connection disconnected", result, 200);
}

export async function getConnectionCosts(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const connectionId = parseConnectionIdParam(req.params["id"]);
  const result = await cloudCostService.getConnectionCostAnalytics(ownerId, connectionId);

  sendSuccess(res, "Cached AWS cost analytics retrieved", result, 200);
}

export async function refreshConnectionCosts(req: Request, res: Response): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const connectionId = parseConnectionIdParam(req.params["id"]);
  const input = refreshCloudCostsSchema.parse(req.body);
  const result = await cloudCostService.refreshConnectionCostAnalytics(
    ownerId,
    connectionId,
    input,
  );

  sendSuccess(res, "AWS cost analytics refreshed", result, 200);
}

export async function getConnectionMonitoring(
  req: Request,
  res: Response,
): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const connectionId = parseConnectionIdParam(req.params["id"]);
  const query = cloudMonitoringQuerySchema.parse(req.query);
  const result = await cloudMonitoringService.getConnectionMonitoringOverview(
    ownerId,
    connectionId,
    query,
  );

  sendSuccess(res, "Cached AWS monitoring metrics retrieved", result, 200);
}

export async function refreshConnectionMonitoring(
  req: Request,
  res: Response,
): Promise<void> {
  const ownerId = getAuthenticatedUserId(req);
  const connectionId = parseConnectionIdParam(req.params["id"]);
  const input = refreshCloudMonitoringSchema.parse(req.body);
  const result = await cloudMonitoringService.refreshConnectionMonitoring(
    ownerId,
    connectionId,
    input,
  );

  sendSuccess(res, "AWS CloudWatch monitoring metrics refreshed", result, 200);
}
