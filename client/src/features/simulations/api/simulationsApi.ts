import { apiRequest } from "@/lib/api/client.ts";
import type {
  ActiveSimulationResult,
  RecoverSimulationPayload,
  SimulationDetailResult,
  SimulationListResult,
  SimulationQueryParams,
  SimulationRecoveryResult,
  SimulationRootCauseResult,
  StartSimulationPayload,
  StartSimulationResult,
} from "../types/simulation.ts";

function buildQueryString(params: SimulationQueryParams): string {
  const searchParams = new URLSearchParams();
  if (params.page !== undefined) {
    searchParams.set("page", String(params.page));
  }
  if (params.limit !== undefined) {
    searchParams.set("limit", String(params.limit));
  }
  if (params.status) {
    searchParams.set("status", params.status);
  }
  if (params.targetResourceId) {
    searchParams.set("targetResourceId", params.targetResourceId);
  }

  const encoded = searchParams.toString();
  return encoded ? `?${encoded}` : "";
}

export function getActiveSimulation(
  signal?: AbortSignal,
): Promise<ActiveSimulationResult> {
  return apiRequest<ActiveSimulationResult>("/simulations/active", { signal });
}

export function listSimulations(
  params: SimulationQueryParams = {},
  signal?: AbortSignal,
): Promise<SimulationListResult> {
  return apiRequest<SimulationListResult>(`/simulations${buildQueryString(params)}`, {
    signal,
  });
}

export function getSimulationById(
  simulationId: string,
  signal?: AbortSignal,
): Promise<SimulationDetailResult> {
  return apiRequest<SimulationDetailResult>(`/simulations/${simulationId}`, { signal });
}

export function startSimulation(
  payload: StartSimulationPayload,
): Promise<StartSimulationResult> {
  return apiRequest<StartSimulationResult>("/simulations", {
    method: "POST",
    body: payload,
  });
}

export function recoverSimulation(
  simulationId: string,
  payload: RecoverSimulationPayload = {},
): Promise<SimulationRecoveryResult> {
  return apiRequest<SimulationRecoveryResult>(`/simulations/${simulationId}/recover`, {
    method: "POST",
    body: payload,
  });
}

export function getSimulationRootCause(
  simulationId: string,
  resourceId: string,
  signal?: AbortSignal,
): Promise<SimulationRootCauseResult> {
  return apiRequest<SimulationRootCauseResult>(
    `/simulations/${simulationId}/root-cause/${resourceId}`,
    { signal },
  );
}
