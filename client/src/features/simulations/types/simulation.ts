import type {
  ImpactType,
  IncidentSeverity,
  IncidentSource,
  IncidentStatus,
  ResourceEnvironment,
  ResourceProvider,
  ResourceStatus,
  ResourceType,
  SimulationOverlayState,
  SimulationStatus,
  SimulationType,
} from "@infralens/shared";
import type { PaginationState } from "@/components/common/TablePagination.tsx";
import type {
  ImpactSnapshotDto,
  IncidentDto,
  ResourceSnapshotDto,
} from "@/features/incidents/types/incident.ts";
import type { RootCauseAnalysisResult } from "@/features/root-cause/types/rootCause.ts";

export interface SimulationImpactSummaryDto {
  totalAffected: number;
  directlyAffected: number;
  indirectlyAffected: number;
  maximumDepth: number;
}

export interface SimulationDto {
  id: string;
  incidentId: string;
  incidentNumber: string;
  incidentStatus: IncidentStatus;
  incidentSeverity: IncidentSeverity;
  status: SimulationStatus;
  type: SimulationType;
  targetResourceId: string;
  targetResourceSnapshot: ResourceSnapshotDto;
  startedAt: string;
  recoveredAt?: string;
  durationMs?: number;
  recoveryNote?: string;
  impactSummary: SimulationImpactSummaryDto;
}

export interface SimulationOverlayResourceDto {
  resourceId: string;
  name: string;
  type: ResourceType;
  provider: ResourceProvider;
  environment: ResourceEnvironment;
  region: string;
  recordedStatus: ResourceStatus;
  simulationState: SimulationOverlayState;
  effectiveStatus: ResourceStatus;
  dependencyDistance: number | null;
  impactType: ImpactType | null;
}

export interface SimulationOverlaySummary {
  totalResources: number;
  failedCount: number;
  impactedCount: number;
  unaffectedCount: number;
}

export interface SimulationOverlayResult {
  summary: SimulationOverlaySummary;
  resources: SimulationOverlayResourceDto[];
}

export interface ActiveSimulationResult {
  simulation: SimulationDto | null;
  overlay: SimulationOverlayResult | null;
}

export interface StartSimulationResult {
  simulation: SimulationDto;
  overlay: SimulationOverlayResult;
  incident: IncidentDto;
}

export interface SimulationDetailResult {
  simulation: SimulationDto;
  overlay: SimulationOverlayResult | null;
  impactSnapshot: ImpactSnapshotDto;
}

export interface SimulationListResult {
  simulations: SimulationDto[];
  pagination: PaginationState;
}

export interface SimulationRecoveryResult {
  simulation: SimulationDto;
  overlay: null;
  incidentStatus: IncidentStatus;
  incidentRemainsOpen: boolean;
  timelineNoteAppended: boolean;
  note: string;
}

export interface SimulationRootCauseResult {
  simulation: SimulationDto;
  analysis: RootCauseAnalysisResult;
  evidenceLimitations: string[];
}

export interface StartSimulationPayload {
  resourceId: string;
  severity?: IncidentSeverity;
  description?: string;
}

export interface RecoverSimulationPayload {
  recoveryNote?: string;
}

export interface SimulationQueryParams {
  page?: number;
  limit?: number;
  status?: SimulationStatus;
  targetResourceId?: string;
}

export type SimulationSourceOverlay = IncidentSource;
