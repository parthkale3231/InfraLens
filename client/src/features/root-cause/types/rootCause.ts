import type {
  CandidateEvidenceOrigin,
  CloudMonitoringStatus,
  DependencyRelationship,
  IncidentSeverity,
  IncidentStatus,
  IncidentRootCauseStatus,
  InvestigationPriority,
  ResourceEnvironment,
  ResourceProvider,
  ResourceStatus,
  ResourceType,
  ROOT_CAUSE_ANALYSIS_METHOD,
  ROOT_CAUSE_INCIDENT_SCOPE,
  RootCauseAnalysisStatus,
  RootCauseEvidenceSource,
} from "@infralens/shared";
import type { ResourceSnapshotDto } from "@/features/incidents/types/incident.ts";
import type { MonitoringHealthEvaluationDto } from "@/features/integrations/types/cloud.ts";

export interface MonitoringEvidenceObservationDto {
  resourceId: string;
  resourceName: string;
  resourceType: "EC2" | "RDS" | "S3";
  region: string;
  observedStatus: CloudMonitoringStatus;
  fetchedAt: string;
  observedAt?: string;
  dependencyPath: RootCausePathNodeDto[];
  evaluations: MonitoringHealthEvaluationDto[];
}

export interface RootCauseGraphNodeDto {
  id: string;
  name: string;
  type: ResourceType;
  provider: ResourceProvider;
  environment: ResourceEnvironment;
  status: ResourceStatus;
  region: string;
}

export interface RootCausePathNodeDto {
  id: string;
  name: string;
}

export interface RootCauseCandidateDto {
  resourceId: string;
  name: string;
  type: ResourceType;
  provider: ResourceProvider;
  environment: ResourceEnvironment;
  region: string;
  status: Extract<ResourceStatus, "CRITICAL" | "WARNING">;
  evidenceOrigin: CandidateEvidenceOrigin;
  distance: number;
  relationship: DependencyRelationship;
  investigationPriority: InvestigationPriority;
  dependencyPath: RootCausePathNodeDto[];
  evidence: string[];
  recommendations: string[];
}

export interface RootCauseSummaryDto {
  reachableDependencies: number;
  criticalDependencies: number;
  warningDependencies: number;
  healthyDependencies: number;
  unknownDependencies: number;
  totalCandidates: number;
}

export interface RootCauseAnalysisResult {
  analysisMethod: typeof ROOT_CAUSE_ANALYSIS_METHOD;
  analysisStatus: RootCauseAnalysisStatus;
  analyzedAt: string;
  evidenceSource: RootCauseEvidenceSource;
  origin: RootCauseGraphNodeDto;
  summary: RootCauseSummaryDto;
  primaryCandidate: RootCauseCandidateDto | null;
  candidates: RootCauseCandidateDto[];
  evidenceLimitations: string[];
  originRecommendations: string[];
  monitoringEvidence?: MonitoringEvidenceObservationDto[];
}

export interface IncidentRootCauseContextDto {
  id: string;
  incidentNumber: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  originResourceId: string;
  originResourceSnapshot: ResourceSnapshotDto;
  snapshotCapturedAt: string;
}

export interface IncidentRootCauseResult {
  analysisMethod: typeof ROOT_CAUSE_ANALYSIS_METHOD;
  analysisScope: typeof ROOT_CAUSE_INCIDENT_SCOPE;
  analysisAvailable: boolean;
  analysisStatus: IncidentRootCauseStatus;
  evidenceSource: RootCauseEvidenceSource;
  analyzedAt: string;
  incident: IncidentRootCauseContextDto;
  analysis: RootCauseAnalysisResult | null;
  evidenceLimitations: string[];
}
