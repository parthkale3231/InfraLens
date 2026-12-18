import type { IncidentSource } from "@infralens/shared";
import { apiRequest } from "@/lib/api/client.ts";
import type {
  CreateIncidentPayload,
  IncidentDto,
  IncidentListResult,
  IncidentNoteResult,
  IncidentQueryParams,
  IncidentStatsResult,
  IncidentTimelineResult,
  TransitionIncidentStatusPayload,
} from "../types/incident.ts";

function buildQueryString(params: IncidentQueryParams): string {
  const searchParams = new URLSearchParams();
  if (params.page !== undefined) {
    searchParams.set("page", String(params.page));
  }
  if (params.limit !== undefined) {
    searchParams.set("limit", String(params.limit));
  }
  if (params.search) {
    searchParams.set("search", params.search);
  }
  if (params.status) {
    searchParams.set("status", params.status);
  }
  if (params.severity) {
    searchParams.set("severity", params.severity);
  }
  if (params.source) {
    searchParams.set("source", params.source);
  }
  if (params.originResourceId) {
    searchParams.set("originResourceId", params.originResourceId);
  }

  const encoded = searchParams.toString();
  return encoded ? `?${encoded}` : "";
}

export function listIncidents(
  params: IncidentQueryParams = {},
  signal?: AbortSignal,
): Promise<IncidentListResult> {
  return apiRequest<IncidentListResult>(`/incidents${buildQueryString(params)}`, {
    signal,
  });
}

export function getIncidentStats(
  source?: IncidentSource,
  signal?: AbortSignal,
): Promise<IncidentStatsResult> {
  const query = source ? `?source=${encodeURIComponent(source)}` : "";
  return apiRequest<IncidentStatsResult>(`/incidents/stats${query}`, { signal });
}

export async function getIncidentById(
  incidentId: string,
  signal?: AbortSignal,
): Promise<IncidentDto> {
  const result = await apiRequest<{ incident: IncidentDto }>(`/incidents/${incidentId}`, {
    signal,
  });
  return result.incident;
}

export async function createIncident(
  payload: CreateIncidentPayload,
): Promise<IncidentDto> {
  const result = await apiRequest<{ incident: IncidentDto }>("/incidents", {
    method: "POST",
    body: payload,
  });
  return result.incident;
}

export async function transitionIncidentStatus(
  incidentId: string,
  payload: TransitionIncidentStatusPayload,
): Promise<IncidentDto> {
  const result = await apiRequest<{ incident: IncidentDto }>(
    `/incidents/${incidentId}/status`,
    {
      method: "PATCH",
      body: payload,
    },
  );
  return result.incident;
}

export function addInvestigationNote(
  incidentId: string,
  message: string,
): Promise<IncidentNoteResult> {
  return apiRequest<IncidentNoteResult>(`/incidents/${incidentId}/notes`, {
    method: "POST",
    body: { message },
  });
}

export function getIncidentTimeline(
  incidentId: string,
  signal?: AbortSignal,
): Promise<IncidentTimelineResult> {
  return apiRequest<IncidentTimelineResult>(`/incidents/${incidentId}/timeline`, {
    signal,
  });
}
