import {
  ROOT_CAUSE_ANALYSIS_METHOD,
  ROOT_CAUSE_EVIDENCE_SOURCE,
  ROOT_CAUSE_INCIDENT_SCOPE,
  type IncidentRootCauseStatus,
  type IncidentSeverity,
  type IncidentStatus,
} from "@infralens/shared";
import mongoose from "mongoose";
import { AppError } from "../errors/AppError.js";
import { DependencyModel } from "../models/dependency.model.js";
import { IncidentModel, type IOriginResourceSnapshot } from "../models/incident.model.js";
import { ResourceModel } from "../models/resource.model.js";
import { buildOwnedResourceFilter } from "../utils/authorization.js";
import type { GraphEdge } from "../utils/dependencyGraph.js";
import {
  analyzeRootCause,
  type RootCauseAnalysisResult,
  type RootCauseGraphNode,
} from "../utils/rootCauseAnalysis.js";

export interface IncidentRootCauseContextDto {
  id: string;
  incidentNumber: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  originResourceId: string;
  originResourceSnapshot: IOriginResourceSnapshot;
  snapshotCapturedAt: string;
}

export interface IncidentRootCauseResult {
  analysisMethod: typeof ROOT_CAUSE_ANALYSIS_METHOD;
  analysisScope: typeof ROOT_CAUSE_INCIDENT_SCOPE;
  analysisAvailable: boolean;
  analysisStatus: IncidentRootCauseStatus;
  evidenceSource: typeof ROOT_CAUSE_EVIDENCE_SOURCE;
  analyzedAt: string;
  incident: IncidentRootCauseContextDto;
  analysis: RootCauseAnalysisResult | null;
  evidenceLimitations: string[];
}

/**
 * Loads owner-scoped resource nodes selecting only non-sensitive topology fields
 * required for RootLens and failure simulation overlays.
 */
export async function loadOwnerOverlayResources(
  ownerObjId: mongoose.Types.ObjectId,
): Promise<RootCauseGraphNode[]> {
  const resourceDocs = await ResourceModel.find({ ownerId: ownerObjId })
    .select("name type provider environment status region")
    .lean();

  return resourceDocs.map((doc) => ({
    id: doc._id.toString(),
    name: doc.name,
    type: doc.type,
    provider: doc.provider,
    environment: doc.environment,
    status: doc.status,
    region: doc.region,
  }));
}

export async function loadOwnerInfrastructureGraph(
  ownerObjId: mongoose.Types.ObjectId,
): Promise<{
  nodes: RootCauseGraphNode[];
  edges: GraphEdge[];
}> {
  const [nodes, edgeDocs] = await Promise.all([
    loadOwnerOverlayResources(ownerObjId),
    DependencyModel.find({ ownerId: ownerObjId })
      .select("sourceResourceId targetResourceId")
      .lean(),
  ]);

  const edges: GraphEdge[] = edgeDocs.map((doc) => ({
    id: doc._id.toString(),
    sourceId: doc.sourceResourceId.toString(),
    targetId: doc.targetResourceId.toString(),
  }));

  return { nodes, edges };
}

/**
 * Evaluates current-state dependency root cause candidates for an owned resource
 * using two bounded owner-scoped database queries and zero persistence side effects.
 */
export async function analyzeResourceRootCause(
  ownerId: string,
  resourceId: string,
): Promise<RootCauseAnalysisResult> {
  const filter = buildOwnedResourceFilter(resourceId, ownerId);
  const ownerObjId = new mongoose.Types.ObjectId(filter.ownerId);

  const { nodes, edges } = await loadOwnerInfrastructureGraph(ownerObjId);
  const originExists = nodes.some((node) => node.id === filter._id);
  if (!originExists) {
    throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
  }

  return analyzeRootCause(filter._id, nodes, edges);
}

/**
 * Evaluates current infrastructure state for an owned incident's origin resource,
 * explicitly labeling findings as current-state analysis rather than historical truth.
 */
export async function analyzeIncidentRootCause(
  ownerId: string,
  incidentId: string,
): Promise<IncidentRootCauseResult> {
  const filter = buildOwnedResourceFilter(incidentId, ownerId);
  const incidentObjId = new mongoose.Types.ObjectId(filter._id);
  const ownerObjId = new mongoose.Types.ObjectId(filter.ownerId);

  const incidentDoc = await IncidentModel.findOne({
    _id: incidentObjId,
    ownerId: ownerObjId,
  })
    .select(
      "incidentNumber severity status originResourceId originResourceSnapshot impactSnapshot.capturedAt",
    )
    .lean();

  if (!incidentDoc) {
    throw new AppError("Incident not found", 404, "INCIDENT_NOT_FOUND");
  }

  const originResourceId = incidentDoc.originResourceId.toString();
  const snapshotCapturedAt = incidentDoc.impactSnapshot.capturedAt.toISOString();
  const analyzedAt = new Date().toISOString();

  const incidentContext: IncidentRootCauseContextDto = {
    id: incidentDoc._id.toString(),
    incidentNumber: incidentDoc.incidentNumber,
    severity: incidentDoc.severity,
    status: incidentDoc.status,
    originResourceId,
    originResourceSnapshot: {
      id: incidentDoc.originResourceSnapshot.id,
      name: incidentDoc.originResourceSnapshot.name,
      environment: incidentDoc.originResourceSnapshot.environment,
      type: incidentDoc.originResourceSnapshot.type,
      provider: incidentDoc.originResourceSnapshot.provider,
    },
    snapshotCapturedAt,
  };

  const { nodes, edges } = await loadOwnerInfrastructureGraph(ownerObjId);
  const originExists = nodes.some((node) => node.id === originResourceId);

  if (!originExists) {
    return {
      analysisMethod: ROOT_CAUSE_ANALYSIS_METHOD,
      analysisScope: ROOT_CAUSE_INCIDENT_SCOPE,
      analysisAvailable: false,
      analysisStatus: "ORIGIN_RESOURCE_DELETED",
      evidenceSource: ROOT_CAUSE_EVIDENCE_SOURCE,
      analyzedAt,
      incident: incidentContext,
      analysis: null,
      evidenceLimitations: [
        "RootLens performs current-state analysis rather than reconstructing historical root causes because incident snapshots preserve affected dependents without storing past forward dependency graphs or past resource health states.",
        `Original resource "${incidentContext.originResourceSnapshot.name}" (${originResourceId}) has been deleted from inventory, so live forward dependency analysis is unavailable.`,
      ],
    };
  }

  const analysis = analyzeRootCause(originResourceId, nodes, edges, { analyzedAt });

  return {
    analysisMethod: ROOT_CAUSE_ANALYSIS_METHOD,
    analysisScope: ROOT_CAUSE_INCIDENT_SCOPE,
    analysisAvailable: true,
    analysisStatus: analysis.analysisStatus,
    evidenceSource: ROOT_CAUSE_EVIDENCE_SOURCE,
    analyzedAt,
    incident: incidentContext,
    analysis,
    evidenceLimitations: [
      `Current-state analysis: dependency topology and recorded resource health statuses may have changed since this incident snapshot was captured at ${snapshotCapturedAt}.`,
      "Incident snapshots capture historical affected dependents, not complete historical forward dependency graphs or historical health telemetry.",
      ...analysis.evidenceLimitations,
    ],
  };
}
