import type {
  ImpactType,
  IncidentSeverity,
  IncidentSource,
  IncidentStatus,
  IncidentTimelineEventType,
  ResourceEnvironment,
  ResourceProvider,
  ResourceType,
  SimulationStatus,
  SimulationType,
} from "@infralens/shared";
import type { PaginationState } from "@/components/common/TablePagination.tsx";

export interface ResourceSnapshotDto {
  id: string;
  name: string;
  environment: ResourceEnvironment;
  type: ResourceType;
  provider: ResourceProvider;
}

export interface AffectedResourceSnapshotDto {
  resourceId: string;
  name: string;
  distance: number;
  impactType: ImpactType;
}

export interface ImpactSnapshotDto {
  capturedAt: string;
  originResourceId: string;
  originResourceName: string;
  originEnvironment: ResourceEnvironment;
  originResourceType: ResourceType;
  originProvider: ResourceProvider;
  totalAffected: number;
  directlyAffected: number;
  indirectlyAffected: number;
  maximumDepth: number;
  affectedResources: AffectedResourceSnapshotDto[];
}

export interface IncidentTimelineEventDto {
  id: string;
  type: IncidentTimelineEventType;
  timestamp: string;
  actorId: string;
  message: string;
  previousStatus?: IncidentStatus;
  newStatus?: IncidentStatus;
}

export interface IncidentSimulationDto {
  status: SimulationStatus;
  type: SimulationType;
  targetResourceId: string;
  targetResourceSnapshot: ResourceSnapshotDto;
  startedAt: string;
  recoveredAt?: string;
  durationMs?: number;
  recoveryNote?: string;
}

export interface IncidentSummaryDto {
  id: string;
  incidentNumber: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  source: IncidentSource;
  originResourceId: string;
  originResourceSnapshot: ResourceSnapshotDto;
  impactSummary: {
    totalAffected: number;
    directlyAffected: number;
    indirectlyAffected: number;
    maximumDepth: number;
    capturedAt: string;
  };
  timelineCount: number;
  openedAt: string;
  investigationStartedAt?: string;
  mitigatedAt?: string;
  resolvedAt?: string;
  resolutionSummary?: string;
  reopenedCount: number;
  simulation?: IncidentSimulationDto;
  createdAt: string;
  updatedAt: string;
}

export interface IncidentDto {
  id: string;
  incidentNumber: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  source: IncidentSource;
  simulation?: IncidentSimulationDto;
  originResourceId: string;
  originResourceSnapshot: ResourceSnapshotDto;
  impactSnapshot: ImpactSnapshotDto;
  timeline: IncidentTimelineEventDto[];
  openedAt: string;
  investigationStartedAt?: string;
  mitigatedAt?: string;
  resolvedAt?: string;
  resolutionSummary?: string;
  reopenedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface IncidentListResult {
  incidents: IncidentSummaryDto[];
  pagination: PaginationState;
}

export interface IncidentTimelineResult {
  incidentId: string;
  incidentNumber: string;
  timeline: IncidentTimelineEventDto[];
}

export interface IncidentNoteResult {
  incidentId: string;
  timelineCount: number;
  event: IncidentTimelineEventDto;
}

export interface IncidentStatsResult {
  totalIncidents: number;
  activeIncidents: number;
  openIncidents: number;
  investigatingIncidents: number;
  mitigatedIncidents: number;
  resolvedIncidents: number;
  activeCriticalIncidents: number;
  severityDistribution: Record<IncidentSeverity, number>;
  meanTimeToResolutionMs: number | null;
}

export interface IncidentQueryParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: IncidentStatus;
  severity?: IncidentSeverity;
  source?: IncidentSource;
  originResourceId?: string;
}

export interface CreateIncidentPayload {
  title: string;
  description: string;
  severity: IncidentSeverity;
  originResourceId: string;
}

export interface TransitionIncidentStatusPayload {
  status: IncidentStatus;
  reason?: string;
  resolutionSummary?: string;
}
