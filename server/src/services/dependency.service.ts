import {
  formatCentsToUsd,
  type ResourceEnvironment,
  type ResourceProvider,
  type ResourceStatus,
  type ResourceType,
} from "@infralens/shared";
import mongoose from "mongoose";
import { AppError } from "../errors/AppError.js";
import { DependencyModel, type DependencyDto } from "../models/dependency.model.js";
import { ResourceModel, type ResourceDto } from "../models/resource.model.js";
import { buildOwnedResourceFilter } from "../utils/authorization.js";
import { withOwnerLock } from "../utils/ownerLock.js";
import {
  analyzeFailureImpact,
  hasCycleThroughNode,
  wouldCreateCycle,
  type GraphEdge,
  type GraphNode,
  type ImpactAnalysisResult,
} from "../utils/dependencyGraph.js";

export interface ResourceSummaryDto {
  id: string;
  name: string;
  provider: ResourceProvider;
  type: ResourceType;
  environment: ResourceEnvironment;
  region: string;
  status: ResourceStatus;
}

export interface ResourceDependenciesResult {
  resource: ResourceDto;
  dependencies: ResourceSummaryDto[];
  dependents: ResourceSummaryDto[];
  dependencyCount: number;
  dependentCount: number;
}

export interface TopologyNodeDto {
  id: string;
  label: string;
  type: ResourceType;
  provider: ResourceProvider;
  environment: ResourceEnvironment;
  status: ResourceStatus;
  region: string;
}

export interface TopologyEdgeDto {
  id: string;
  source: string;
  target: string;
}

export interface TopologyResult {
  nodes: TopologyNodeDto[];
  edges: TopologyEdgeDto[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isMongoDuplicateKeyError(err: unknown): boolean {
  if (!isRecord(err)) {
    return false;
  }

  if (err["code"] === 11000) {
    return true;
  }

  const cause = err["cause"];
  return isRecord(cause) && cause["code"] === 11000;
}

function toGraphEdges(
  docs: ReadonlyArray<{
    _id: mongoose.Types.ObjectId;
    sourceResourceId: mongoose.Types.ObjectId;
    targetResourceId: mongoose.Types.ObjectId;
  }>,
): GraphEdge[] {
  return docs.map((doc) => ({
    id: doc._id.toString(),
    sourceId: doc.sourceResourceId.toString(),
    targetId: doc.targetResourceId.toString(),
  }));
}

function toResourceSummaryDto(doc: {
  _id: mongoose.Types.ObjectId;
  name: string;
  provider: ResourceProvider;
  type: ResourceType;
  environment: ResourceEnvironment;
  region: string;
  status: ResourceStatus;
}): ResourceSummaryDto {
  return {
    id: doc._id.toString(),
    name: doc.name,
    provider: doc.provider,
    type: doc.type,
    environment: doc.environment,
    region: doc.region,
    status: doc.status,
  };
}

function sortResourceSummaries(items: ResourceSummaryDto[]): ResourceSummaryDto[] {
  return items.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/**
 * Creates a directed dependency `sourceResourceId -> targetResourceId`
 * (source depends on target) with ownership, environment, duplicate,
 * and cycle checks plus post-insert consistency verification.
 */
export async function createDependency(
  ownerId: string,
  sourceResourceId: string,
  targetResourceId: string,
): Promise<DependencyDto> {
  buildOwnedResourceFilter(sourceResourceId, ownerId);
  buildOwnedResourceFilter(targetResourceId, ownerId);

  if (sourceResourceId === targetResourceId) {
    throw new AppError("A resource cannot depend on itself", 400, "SELF_DEPENDENCY");
  }

  const ownerObjId = new mongoose.Types.ObjectId(ownerId);
  const sourceObjId = new mongoose.Types.ObjectId(sourceResourceId);
  const targetObjId = new mongoose.Types.ObjectId(targetResourceId);

  return withOwnerLock(ownerId, async () => {
    const [resources, existingEdgeDocs] = await Promise.all([
      ResourceModel.find({
        _id: { $in: [sourceObjId, targetObjId] },
        ownerId: ownerObjId,
      })
        .select("_id environment")
        .lean(),
      DependencyModel.find({ ownerId: ownerObjId })
        .select("_id sourceResourceId targetResourceId")
        .lean(),
    ]);

    const sourceDoc = resources.find((r) => r._id.toString() === sourceResourceId);
    const targetDoc = resources.find((r) => r._id.toString() === targetResourceId);

    if (!sourceDoc || !targetDoc) {
      throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
    }

    if (sourceDoc.environment !== targetDoc.environment) {
      throw new AppError(
        "Dependencies can only be created between resources in the same environment",
        400,
        "CROSS_ENVIRONMENT_DEPENDENCY",
      );
    }

    const graphEdges = toGraphEdges(existingEdgeDocs);

    const alreadyExists = graphEdges.some(
      (edge) => edge.sourceId === sourceResourceId && edge.targetId === targetResourceId,
    );
    if (alreadyExists) {
      throw new AppError(
        "Dependency relationship already exists",
        409,
        "DUPLICATE_DEPENDENCY",
      );
    }

    if (wouldCreateCycle(graphEdges, sourceResourceId, targetResourceId)) {
      throw new AppError(
        "Dependency would create a circular dependency",
        409,
        "CIRCULAR_DEPENDENCY",
      );
    }

    let created;
    try {
      created = await DependencyModel.create({
        ownerId: ownerObjId,
        sourceResourceId: sourceObjId,
        targetResourceId: targetObjId,
      });
    } catch (error: unknown) {
      if (isMongoDuplicateKeyError(error)) {
        throw new AppError(
          "Dependency relationship already exists",
          409,
          "DUPLICATE_DEPENDENCY",
        );
      }

      throw error;
    }

    // Post-insert check defends against external/multi-instance opposing-edge or resource races.
    const [postResources, postEdgeDocs] = await Promise.all([
      ResourceModel.find({
        _id: { $in: [sourceObjId, targetObjId] },
        ownerId: ownerObjId,
      })
        .select("_id environment")
        .lean(),
      DependencyModel.find({ ownerId: ownerObjId })
        .select("_id sourceResourceId targetResourceId")
        .lean(),
    ]);

    const postSource = postResources.find((r) => r._id.toString() === sourceResourceId);
    const postTarget = postResources.find((r) => r._id.toString() === targetResourceId);

    if (!postSource || !postTarget) {
      await DependencyModel.deleteOne({ _id: created._id });
      throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
    }

    if (postSource.environment !== postTarget.environment) {
      await DependencyModel.deleteOne({ _id: created._id });
      throw new AppError(
        "Dependencies can only be created between resources in the same environment",
        400,
        "CROSS_ENVIRONMENT_DEPENDENCY",
      );
    }

    const postGraphEdges = toGraphEdges(postEdgeDocs);
    if (hasCycleThroughNode(postGraphEdges, sourceResourceId)) {
      await DependencyModel.deleteOne({ _id: created._id });
      throw new AppError(
        "Dependency would create a circular dependency",
        409,
        "CIRCULAR_DEPENDENCY",
      );
    }

    return {
      id: created._id.toString(),
      sourceResourceId,
      targetResourceId,
      createdAt: created.createdAt.toISOString(),
    };
  });
}

export async function getResourceDependencies(
  ownerId: string,
  resourceId: string,
): Promise<ResourceDependenciesResult> {
  const filter = buildOwnedResourceFilter(resourceId, ownerId);
  const ownerObjId = new mongoose.Types.ObjectId(ownerId);
  const resourceObjId = new mongoose.Types.ObjectId(resourceId);

  const resourceDoc = await ResourceModel.findOne(filter).lean();
  if (!resourceDoc) {
    throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
  }

  const [outgoingEdges, incomingEdges] = await Promise.all([
    DependencyModel.find({ ownerId: ownerObjId, sourceResourceId: resourceObjId })
      .select("targetResourceId")
      .lean(),
    DependencyModel.find({ ownerId: ownerObjId, targetResourceId: resourceObjId })
      .select("sourceResourceId")
      .lean(),
  ]);

  const dependencyIds = outgoingEdges.map((edge) => edge.targetResourceId);
  const dependentIds = incomingEdges.map((edge) => edge.sourceResourceId);
  const relatedIds = [...dependencyIds, ...dependentIds];

  const relatedResources =
    relatedIds.length === 0
      ? []
      : await ResourceModel.find({
          _id: { $in: relatedIds },
          ownerId: ownerObjId,
        })
          .select("name provider type environment region status")
          .lean();

  const summaryById = new Map<string, ResourceSummaryDto>();
  for (const doc of relatedResources) {
    summaryById.set(doc._id.toString(), toResourceSummaryDto(doc));
  }

  const dependencies = sortResourceSummaries(
    dependencyIds
      .map((id) => summaryById.get(id.toString()))
      .filter((item): item is ResourceSummaryDto => item !== undefined),
  );

  const dependents = sortResourceSummaries(
    dependentIds
      .map((id) => summaryById.get(id.toString()))
      .filter((item): item is ResourceSummaryDto => item !== undefined),
  );

  const resource: ResourceDto = {
    id: resourceDoc._id.toString(),
    name: resourceDoc.name,
    provider: resourceDoc.provider,
    type: resourceDoc.type,
    environment: resourceDoc.environment,
    region: resourceDoc.region,
    status: resourceDoc.status,
    monthlyCostUsd: formatCentsToUsd(resourceDoc.monthlyCostCents),
    ...(resourceDoc.description !== undefined && {
      description: resourceDoc.description,
    }),
    tags: resourceDoc.tags ?? [],
    metadata: resourceDoc.metadata ?? {},
    createdAt: resourceDoc.createdAt.toISOString(),
    updatedAt: resourceDoc.updatedAt.toISOString(),
  };

  return {
    resource,
    dependencies,
    dependents,
    dependencyCount: dependencies.length,
    dependentCount: dependents.length,
  };
}

export async function deleteDependency(
  ownerId: string,
  sourceResourceId: string,
  targetResourceId: string,
): Promise<void> {
  buildOwnedResourceFilter(sourceResourceId, ownerId);
  buildOwnedResourceFilter(targetResourceId, ownerId);

  const ownerObjId = new mongoose.Types.ObjectId(ownerId);
  const sourceObjId = new mongoose.Types.ObjectId(sourceResourceId);
  const targetObjId = new mongoose.Types.ObjectId(targetResourceId);

  await withOwnerLock(ownerId, async () => {
    const sourceExists = await ResourceModel.exists({
      _id: sourceObjId,
      ownerId: ownerObjId,
    });
    if (!sourceExists) {
      throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
    }

    const deleted = await DependencyModel.findOneAndDelete({
      ownerId: ownerObjId,
      sourceResourceId: sourceObjId,
      targetResourceId: targetObjId,
    }).lean();

    if (!deleted) {
      throw new AppError(
        "Dependency relationship not found",
        404,
        "DEPENDENCY_NOT_FOUND",
      );
    }
  });
}

export async function getInfrastructureTopology(
  ownerId: string,
): Promise<TopologyResult> {
  if (!mongoose.isValidObjectId(ownerId)) {
    throw new AppError("Authentication required", 401, "UNAUTHORIZED");
  }

  const ownerObjId = new mongoose.Types.ObjectId(ownerId);

  const [resourceDocs, edgeDocs] = await Promise.all([
    ResourceModel.find({ ownerId: ownerObjId })
      .select("name type provider environment status region")
      .sort({ normalizedName: 1, _id: 1 })
      .lean(),
    DependencyModel.find({ ownerId: ownerObjId })
      .select("sourceResourceId targetResourceId")
      .sort({ _id: 1 })
      .lean(),
  ]);

  const ownedNodeIds = new Set<string>();
  const nodes: TopologyNodeDto[] = resourceDocs.map((doc) => {
    const id = doc._id.toString();
    ownedNodeIds.add(id);

    return {
      id,
      label: doc.name,
      type: doc.type,
      provider: doc.provider,
      environment: doc.environment,
      status: doc.status,
      region: doc.region,
    };
  });

  const edges: TopologyEdgeDto[] = [];
  for (const edge of edgeDocs) {
    const source = edge.sourceResourceId.toString();
    const target = edge.targetResourceId.toString();

    if (ownedNodeIds.has(source) && ownedNodeIds.has(target)) {
      edges.push({
        id: edge._id.toString(),
        source,
        target,
      });
    }
  }

  return { nodes, edges };
}

export async function getFailureImpactAnalysis(
  ownerId: string,
  originResourceId: string,
): Promise<ImpactAnalysisResult> {
  buildOwnedResourceFilter(originResourceId, ownerId);
  const ownerObjId = new mongoose.Types.ObjectId(ownerId);

  const [resourceDocs, edgeDocs] = await Promise.all([
    ResourceModel.find({ ownerId: ownerObjId }).select("name").lean(),
    DependencyModel.find({ ownerId: ownerObjId })
      .select("sourceResourceId targetResourceId")
      .lean(),
  ]);

  const graphNodes: GraphNode[] = resourceDocs.map((doc) => ({
    id: doc._id.toString(),
    name: doc.name,
  }));

  const originExists = graphNodes.some((node) => node.id === originResourceId);
  if (!originExists) {
    throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
  }

  const graphEdges = toGraphEdges(edgeDocs);

  return analyzeFailureImpact(graphNodes, graphEdges, originResourceId);
}
