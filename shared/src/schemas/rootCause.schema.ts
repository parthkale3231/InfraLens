import { z } from "zod";

export const ROOT_CAUSE_ANALYSIS_METHOD = "RULE_BASED_DEPENDENCY_ANALYSIS" as const;
export const ROOT_CAUSE_EVIDENCE_SOURCE = "CURRENT_RECORDED_RESOURCE_STATE" as const;
export const ROOT_CAUSE_SIMULATED_EVIDENCE_SOURCE =
  "SIMULATED_INFRASTRUCTURE_STATE" as const;
export const ROOT_CAUSE_INCIDENT_SCOPE = "CURRENT_INFRASTRUCTURE_STATE" as const;
export const MAX_ROOT_CAUSE_CANDIDATES = 5;

export const ROOT_CAUSE_EVIDENCE_SOURCES = [
  ROOT_CAUSE_EVIDENCE_SOURCE,
  ROOT_CAUSE_SIMULATED_EVIDENCE_SOURCE,
] as const;

export const CANDIDATE_EVIDENCE_ORIGINS = [
  "RECORDED_HEALTH",
  "SIMULATED_FAILURE",
] as const;

export const ROOT_CAUSE_ANALYSIS_STATUSES = [
  "CANDIDATES_FOUND",
  "NO_UNHEALTHY_DEPENDENCIES",
  "INSUFFICIENT_EVIDENCE",
  "NO_DEPENDENCIES",
] as const;

export const INCIDENT_ROOT_CAUSE_STATUSES = [
  ...ROOT_CAUSE_ANALYSIS_STATUSES,
  "ORIGIN_RESOURCE_DELETED",
] as const;

export const INVESTIGATION_PRIORITIES = ["HIGH", "MEDIUM"] as const;
export const DEPENDENCY_RELATIONSHIPS = ["DIRECT", "INDIRECT"] as const;

export const rootCauseAnalysisStatusSchema = z.enum(ROOT_CAUSE_ANALYSIS_STATUSES);
export const incidentRootCauseStatusSchema = z.enum(INCIDENT_ROOT_CAUSE_STATUSES);
export const investigationPrioritySchema = z.enum(INVESTIGATION_PRIORITIES);
export const dependencyRelationshipSchema = z.enum(DEPENDENCY_RELATIONSHIPS);
export const rootCauseEvidenceSourceSchema = z.enum(ROOT_CAUSE_EVIDENCE_SOURCES);
export const candidateEvidenceOriginSchema = z.enum(CANDIDATE_EVIDENCE_ORIGINS);

export type RootCauseAnalysisStatus = z.infer<typeof rootCauseAnalysisStatusSchema>;
export type IncidentRootCauseStatus = z.infer<typeof incidentRootCauseStatusSchema>;
export type InvestigationPriority = z.infer<typeof investigationPrioritySchema>;
export type DependencyRelationship = z.infer<typeof dependencyRelationshipSchema>;
export type RootCauseEvidenceSource = z.infer<typeof rootCauseEvidenceSourceSchema>;
export type CandidateEvidenceOrigin = z.infer<typeof candidateEvidenceOriginSchema>;
