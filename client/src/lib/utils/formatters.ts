import type {
  CloudConnectionStatus,
  IncidentSeverity,
  IncidentSource,
  IncidentStatus,
  IncidentTimelineEventType,
  ResourceEnvironment,
  ResourceProvider,
  ResourceSource,
  ResourceStatus,
  ResourceSyncStatus,
  ResourceType,
  RootCauseAnalysisStatus,
  SimulationOverlayState,
  SimulationStatus,
} from "@infralens/shared";

const USD_WHOLE_FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const USD_PRECISE_FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function normalizeZeroForCurrency(numeric: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(numeric * factor);
  return rounded === 0 ? 0 : numeric;
}

export function formatUsd(
  amountUsd: number | string | null | undefined,
  options: { compactWhole?: boolean; fallback?: string } = {},
): string {
  const { compactWhole = false, fallback = "$0.00" } = options;

  if (amountUsd === null || amountUsd === undefined || amountUsd === "") {
    return fallback;
  }

  const rawNumeric = typeof amountUsd === "string" ? Number(amountUsd) : amountUsd;
  if (!Number.isFinite(rawNumeric)) {
    return fallback;
  }

  if (compactWhole && Number.isInteger(rawNumeric)) {
    return USD_WHOLE_FORMATTER.format(normalizeZeroForCurrency(rawNumeric, 0));
  }

  return USD_PRECISE_FORMATTER.format(normalizeZeroForCurrency(rawNumeric, 2));
}

export function formatUsdFromCents(
  cents: number | null | undefined,
  options: { compactWhole?: boolean; fallback?: string } = {},
): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) {
    return options.fallback ?? "$0.00";
  }

  return formatUsd(cents / 100, options);
}

export function formatCurrencyWithCode(
  amount: string | number | null | undefined,
  currency: string | null | undefined = "USD",
  fallback = "Unavailable",
): string {
  if (amount === null || amount === undefined || amount === "") {
    return fallback;
  }
  const rawNumeric = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(rawNumeric)) {
    return fallback;
  }
  const code = currency && /^[A-Z]{3}$/.test(currency) ? currency : "USD";
  const roundedToFour = Math.round(Math.abs(rawNumeric) * 10_000);
  if (roundedToFour === 0) {
    try {
      return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: code,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(0);
    } catch {
      return `${code} 0.00`;
    }
  }

  const isSubCent = Math.abs(rawNumeric) < 0.01;
  const decimals = isSubCent ? 4 : 2;
  const numeric = normalizeZeroForCurrency(rawNumeric, decimals);
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(numeric);
  } catch {
    return `${code} ${numeric.toFixed(decimals)}`;
  }
}

export function formatBytes(
  bytes: number | null | undefined,
  fallback = "Unavailable",
): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return fallback;
  }
  if (bytes === 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const scaled = bytes / 1024 ** idx;
  return `${scaled >= 100 || idx === 0 ? scaled.toFixed(0) : scaled.toFixed(2)} ${units[idx]}`;
}

export function formatMetricValue(
  value: number | null | undefined,
  unit: string,
  fallback = "No data",
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  if (unit === "Bytes") {
    return formatBytes(value, fallback);
  }
  if (unit === "%") {
    return `${value.toFixed(1)}%`;
  }
  if (unit === "ms") {
    return `${value.toFixed(2)} ms`;
  }
  if (unit === "Count") {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value);
  }
  return `${value} ${unit}`;
}

export function formatDurationMs(
  durationMs: number | null | undefined,
  fallback = "Unavailable",
): string {
  if (
    durationMs === null ||
    durationMs === undefined ||
    !Number.isFinite(durationMs) ||
    durationMs < 0
  ) {
    return fallback;
  }

  const totalSeconds = Math.round(durationMs / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }

  const totalMinutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  if (totalMinutes < 60) {
    return remainingSeconds > 0
      ? `${totalMinutes}m ${remainingSeconds}s`
      : `${totalMinutes}m`;
  }

  const totalHours = Math.floor(totalMinutes / 60);
  const remainingMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    return remainingMinutes > 0
      ? `${totalHours}h ${remainingMinutes}m`
      : `${totalHours}h`;
  }

  const days = Math.floor(totalHours / 24);
  const remainingHours = totalHours % 24;
  return remainingHours > 0 ? `${days}d ${remainingHours}h` : `${days}d`;
}

const ENVIRONMENT_LABELS: Readonly<Record<ResourceEnvironment, string>> = {
  PRODUCTION: "Production",
  STAGING: "Staging",
  TESTING: "Testing",
  DEVELOPMENT: "Development",
};

export function formatEnvironmentLabel(environment: ResourceEnvironment): string {
  return ENVIRONMENT_LABELS[environment];
}

const PROVIDER_LABELS: Readonly<Record<ResourceProvider, string>> = {
  AWS: "AWS",
  AZURE: "Azure",
  GCP: "GCP",
  ON_PREMISES: "On-Premises",
  OTHER: "Other",
};

export function formatProviderLabel(provider: ResourceProvider): string {
  return PROVIDER_LABELS[provider];
}

const RESOURCE_TYPE_LABELS: Readonly<Record<ResourceType, string>> = {
  EC2: "EC2",
  RDS: "RDS",
  S3: "S3",
  LAMBDA: "Lambda",
  EKS: "EKS",
  LOAD_BALANCER: "Load Balancer",
  VIRTUAL_MACHINE: "Virtual Machine",
  DATABASE: "Database",
  REDIS: "Redis",
  KUBERNETES: "Kubernetes",
  DOCKER_CONTAINER: "Container",
  API_SERVICE: "API Service",
  STORAGE: "Storage",
  NETWORK: "Network",
  OTHER: "Other",
};

export function formatResourceTypeLabel(type: ResourceType): string {
  return RESOURCE_TYPE_LABELS[type];
}

const RESOURCE_STATUS_LABELS: Readonly<Record<ResourceStatus, string>> = {
  HEALTHY: "Healthy",
  WARNING: "Warning",
  CRITICAL: "Critical",
  UNKNOWN: "Unknown",
};

export function formatResourceStatusLabel(status: ResourceStatus): string {
  return RESOURCE_STATUS_LABELS[status];
}

const INCIDENT_STATUS_LABELS: Readonly<Record<IncidentStatus, string>> = {
  OPEN: "Open",
  INVESTIGATING: "Investigating",
  MITIGATED: "Mitigated",
  RESOLVED: "Resolved",
};

export function formatIncidentStatusLabel(status: IncidentStatus): string {
  return INCIDENT_STATUS_LABELS[status];
}

const INCIDENT_SEVERITY_LABELS: Readonly<Record<IncidentSeverity, string>> = {
  P1: "P1 Critical",
  P2: "P2 High",
  P3: "P3 Medium",
  P4: "P4 Low",
};

export function formatIncidentSeverityLabel(severity: IncidentSeverity): string {
  return INCIDENT_SEVERITY_LABELS[severity];
}

const INCIDENT_SOURCE_LABELS: Readonly<Record<IncidentSource, string>> = {
  MANUAL: "Manual",
  SIMULATION: "Simulation",
};

export function formatIncidentSourceLabel(source: IncidentSource): string {
  return INCIDENT_SOURCE_LABELS[source];
}

const TIMELINE_EVENT_LABELS: Readonly<Record<IncidentTimelineEventType, string>> = {
  INCIDENT_CREATED: "Incident Opened",
  INVESTIGATION_STARTED: "Investigation Started",
  NOTE_ADDED: "Investigation Note",
  INCIDENT_MITIGATED: "Incident Mitigated",
  INCIDENT_RESOLVED: "Incident Resolved",
  INCIDENT_REOPENED: "Incident Reopened",
};

export function formatTimelineEventLabel(type: IncidentTimelineEventType): string {
  return TIMELINE_EVENT_LABELS[type];
}

const SIMULATION_STATUS_LABELS: Readonly<Record<SimulationStatus, string>> = {
  ACTIVE: "Active",
  RECOVERED: "Recovered",
};

export function formatSimulationStatusLabel(status: SimulationStatus): string {
  return SIMULATION_STATUS_LABELS[status];
}

const OVERLAY_STATE_LABELS: Readonly<Record<SimulationOverlayState, string>> = {
  FAILED: "Failed",
  IMPACTED: "Impacted",
  UNAFFECTED: "Unaffected",
};

export function formatSimulationOverlayLabel(state: SimulationOverlayState): string {
  return OVERLAY_STATE_LABELS[state];
}

const RCA_STATUS_LABELS: Readonly<Record<RootCauseAnalysisStatus, string>> = {
  CANDIDATES_FOUND: "Candidates Identified",
  NO_DEPENDENCIES: "No Upstream Dependencies",
  NO_UNHEALTHY_DEPENDENCIES: "No Unhealthy Dependencies",
  INSUFFICIENT_EVIDENCE: "Insufficient Evidence",
};

export function formatRootCauseStatusLabel(status: RootCauseAnalysisStatus): string {
  return RCA_STATUS_LABELS[status];
}

const RESOURCE_SOURCE_LABELS: Readonly<Record<ResourceSource, string>> = {
  MANUAL: "Manual",
  CLOUD_IMPORT: "AWS Import",
};

export function formatResourceSourceLabel(source: ResourceSource): string {
  return RESOURCE_SOURCE_LABELS[source];
}

const SYNC_STATUS_LABELS: Readonly<Record<ResourceSyncStatus, string>> = {
  SYNCED: "Synced",
  STALE: "Stale",
  DISCONNECTED: "Disconnected",
};

export function formatSyncStatusLabel(status: ResourceSyncStatus): string {
  return SYNC_STATUS_LABELS[status];
}

const CLOUD_CONNECTION_STATUS_LABELS: Readonly<Record<CloudConnectionStatus, string>> = {
  PENDING: "Setup Pending",
  CONNECTED: "Connected",
  ERROR: "Error",
  DISCONNECTED: "Disconnected",
};

export function formatCloudConnectionStatusLabel(status: CloudConnectionStatus): string {
  return CLOUD_CONNECTION_STATUS_LABELS[status];
}

export function truncateId(id: string, head = 6, tail = 4): string {
  if (id.length <= head + tail + 3) {
    return id;
  }
  return `${id.slice(0, head)}...${id.slice(-tail)}`;
}
