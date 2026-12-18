# Frontend Incident Management & Investigation Workspace

This document covers incident listing, reporting, lifecycle enforcement, and investigation timelines (`/incidents` and `/incidents/:id`) in `client/src/features/incidents/`.

## Incident List & Source Analytics Separation (`/incidents`)

- Supports URL-synced filters (`search`, `status`, `severity`, `source`, `originResourceId`, `page`).
- **Explicit Analytics Scope:** The KPI strip defaults to `source=MANUAL` so manual incident MTTR and P1 counts remain separated from failure simulation drills. A dedicated toggle lets engineers inspect `Simulation KPIs` (`source=SIMULATION`) intentionally.
- **Report Manual Incident (`ReportIncidentDrawer.tsx`):** Uses `createIncidentSchema` (`title` 5–150 chars, `description` 10–2000 chars, `severity`, `originResourceId`) via paginated `ResourceSelector`, previews current blast radius, and navigates directly to `/incidents/:id` upon creation.

## Incident Investigation (`/incidents/:id`)

- **Immutable Snapshot vs. Live Inventory:**
  - Displays `originResourceSnapshot` and `impactSnapshot` captured at creation time (`capturedAt`, `totalAffected`, `directlyAffected`, `indirectlyAffected`, `maximumDepth`, and `affectedResources`).
  - Checks whether the live origin resource still exists; if deleted (`RESOURCE_NOT_FOUND`), renders an informative banner while keeping the historical snapshot intact.
- **Strict Lifecycle Transitions (`IncidentLifecycleBar.tsx`):**
  - Enforces allowed transitions only: `OPEN -> INVESTIGATING -> MITIGATED -> RESOLVED`, plus `RESOLVED -> INVESTIGATING` (Reopen).
  - Validates payloads against `updateIncidentStatusSchema`: resolving requires `resolutionSummary` (10–2000 chars), reopening requires `reason` (1–1000 chars), and `CONCURRENT_STATUS_TRANSITION` (`409`) refreshes the incident automatically.
- **Investigation Notes & Capacity Guard (`IncidentTimelinePanel.tsx`):**
  - Renders chronological timeline events (`INCIDENT_CREATED`, `INVESTIGATION_STARTED`, `NOTE_ADDED`, `INCIDENT_MITIGATED`, `INCIDENT_RESOLVED`, `INCIDENT_REOPENED`) with exact ISO tooltips.
  - Displays remaining events out of `MAX_INCIDENT_TIMELINE_EVENTS = 200` and respects reserved lifecycle transition slots (`OPEN: 3`, `INVESTIGATING: 2`, `MITIGATED: 1`) so mitigation and resolution cannot become blocked.
