import type {
  CloudConnectionStatus,
  IncidentSeverity,
  IncidentStatus,
  ResourceStatus,
  ResourceSyncStatus,
  SimulationOverlayState,
  SimulationStatus,
} from "@infralens/shared";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Clock,
  Flame,
  HelpCircle,
  Link2Off,
  RotateCcw,
  ShieldCheck,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Badge, type BadgeProps } from "./Badge.tsx";

export type KnownStatusValue =
  | ResourceStatus
  | IncidentStatus
  | SimulationStatus
  | IncidentSeverity
  | SimulationOverlayState
  | CloudConnectionStatus
  | ResourceSyncStatus;

interface StatusDescriptor {
  label: string;
  variant: NonNullable<BadgeProps["variant"]>;
  icon: LucideIcon;
  mono?: boolean;
}

const STATUS_DESCRIPTOR_MAP: Readonly<Record<KnownStatusValue, StatusDescriptor>> = {
  // Resource statuses
  HEALTHY: {
    label: "Healthy",
    variant: "success",
    icon: CheckCircle2,
  },
  WARNING: {
    label: "Warning",
    variant: "warning",
    icon: AlertTriangle,
  },
  CRITICAL: {
    label: "Critical",
    variant: "danger",
    icon: AlertOctagon,
  },
  UNKNOWN: {
    label: "Unknown",
    variant: "neutral",
    icon: HelpCircle,
  },

  // Incident lifecycle statuses
  OPEN: {
    label: "Open",
    variant: "danger",
    icon: Flame,
  },
  INVESTIGATING: {
    label: "Investigating",
    variant: "intelligence",
    icon: Activity,
  },
  MITIGATED: {
    label: "Mitigated",
    variant: "warning",
    icon: ShieldCheck,
  },
  RESOLVED: {
    label: "Resolved",
    variant: "success",
    icon: CheckCircle2,
  },

  // Simulation statuses
  ACTIVE: {
    label: "Active",
    variant: "danger",
    icon: Zap,
  },
  RECOVERED: {
    label: "Recovered",
    variant: "success",
    icon: RotateCcw,
  },

  // Incident severity levels
  P1: {
    label: "P1 Critical",
    variant: "danger",
    icon: AlertOctagon,
    mono: true,
  },
  P2: {
    label: "P2 High",
    variant: "warning",
    icon: AlertTriangle,
    mono: true,
  },
  P3: {
    label: "P3 Medium",
    variant: "primary",
    icon: Activity,
    mono: true,
  },
  P4: {
    label: "P4 Low",
    variant: "neutral",
    icon: CircleDashed,
    mono: true,
  },

  // Simulation overlay classifications
  FAILED: {
    label: "Failed",
    variant: "danger",
    icon: AlertOctagon,
  },
  IMPACTED: {
    label: "Impacted",
    variant: "warning",
    icon: AlertTriangle,
  },
  UNAFFECTED: {
    label: "Unaffected",
    variant: "neutral",
    icon: CircleDashed,
  },

  // Cloud connection and resource sync states
  PENDING: {
    label: "Pending Setup",
    variant: "neutral",
    icon: Clock,
  },
  CONNECTED: {
    label: "Connected",
    variant: "success",
    icon: CheckCircle2,
  },
  ERROR: {
    label: "Error",
    variant: "danger",
    icon: AlertOctagon,
  },
  DISCONNECTED: {
    label: "Disconnected",
    variant: "neutral",
    icon: Link2Off,
  },
  SYNCED: {
    label: "Synced",
    variant: "success",
    icon: CheckCircle2,
  },
  STALE: {
    label: "Stale",
    variant: "warning",
    icon: AlertTriangle,
  },
};

export interface StatusBadgeProps {
  status: KnownStatusValue;
  className?: string;
}

/**
 * Semantic status indicator pairing icon + visible text label so status is
 * never communicated through color alone.
 */
export function StatusBadge({ status, className }: StatusBadgeProps) {
  const descriptor = STATUS_DESCRIPTOR_MAP[status];
  const Icon = descriptor.icon;

  return (
    <Badge
      variant={descriptor.variant}
      data-status={status}
      className={descriptor.mono ? `font-mono ${className ?? ""}` : className}
    >
      <Icon aria-hidden="true" className="h-3 w-3 shrink-0" />
      <span>{descriptor.label}</span>
    </Badge>
  );
}
