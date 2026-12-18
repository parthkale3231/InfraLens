import { apiRequest } from "@/lib/api/client.ts";
import type {
  IncidentRootCauseResult,
  RootCauseAnalysisResult,
} from "../types/rootCause.ts";

export function getResourceRootCause(
  resourceId: string,
  signal?: AbortSignal,
): Promise<RootCauseAnalysisResult> {
  return apiRequest<RootCauseAnalysisResult>(`/resources/${resourceId}/root-cause`, {
    signal,
  });
}

export function getIncidentRootCause(
  incidentId: string,
  signal?: AbortSignal,
): Promise<IncidentRootCauseResult> {
  return apiRequest<IncidentRootCauseResult>(`/incidents/${incidentId}/root-cause`, {
    signal,
  });
}
