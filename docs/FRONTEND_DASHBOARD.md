# Frontend Operations Dashboard & Resource Management

This document covers the authenticated **Operations Overview** (`/overview`), **Infrastructure Resources** (`/resources`), and **Resource Detail** (`/resources/:id`) views implemented in `client/src/features/overview/` and `client/src/features/resources/`.

## Operations Overview (`/overview`)

- **API Connectivity Strip:** Preserves `useApiHealthQuery()` against `GET /api/v1/health` with explicit process-scope uptime, browser-local formatted timestamps (`Intl.DateTimeFormat`), expandable technical details, and manual retry/refresh.
- **Real Operational KPI Strip (`MetricCard`):**
  - **Total Resources:** Links to `/resources` and displays observed health summary (`observedHealthResources` and recorded healthy percentage, or `"No health observations available"` when all resources are `UNKNOWN`) from `GET /api/v1/resources/stats`.
  - **Healthy / Warning / Critical / Unknown Health:** Separate status KPI cards linking directly to `/resources?status=HEALTHY`, `/resources?status=WARNING`, `/resources?status=CRITICAL`, and `/resources?status=UNKNOWN`.
  - **Monitoring Coverage:** Reports `monitoredResources/supportedResources` across imported AWS EC2/RDS/S3 targets and links to `/monitoring`.
  - **Active Incidents:** Reads `GET /api/v1/incidents/stats?source=MANUAL` and links to `/incidents?source=MANUAL`. Simulation drill incidents are excluded by default so simulation drills never inflate operational MTTR or P1 metrics.
  - **Manual MTTR:** Formats `meanTimeToResolutionMs` for resolved manual incidents and links to `/incidents?source=MANUAL&status=RESOLVED`.
  - **Estimated Monthly Cost & Cached AWS Cost Callout:** Formats `monthlyCostUsd` / `annualCostUsd` strings using `CurrencyDisplay` (handling unset estimates cleanly) and renders a separate banner card when cached AWS Cost Explorer account expenditure exists.
- **Charts (`OverviewCharts.tsx`, lazy-loaded):**
  - Built with Recharts (`PieChart` donut and `BarChart`) themed via semantic CSS custom properties (`--status-success`, `--status-warning`, `--status-danger`, `--accent-primary`, `--accent-intelligence`).
  - Explicitly renders empty states when inventory or manual incident counts are zero.
- **Active Simulation Awareness:** When `GET /api/v1/simulations/active` returns an active simulation, Overview displays a warning callout banner without mutating recorded resource KPIs.

## Infrastructure Resources (`/resources` & `/resources/:id`)

- **URL-Synced Inventory Table (`ResourcesPage.tsx`):**
  - Synchronizes `search`, `provider`, `type`, `environment`, `status`, `source`, `sortBy`, `sortOrder`, and `page` with React Router search params.
  - Supports responsive table rendering on desktop and stacked card rendering below `md`.
  - Displays non-destructive simulation overlay badges (`FAILED`, `IMPACTED`) alongside authoritative recorded health badges when an active simulation is running.
- **Create / Edit Drawer (`ResourceFormDrawer.tsx`):**
  - Validates inputs with React Hook Form and `@infralens/shared` (`createResourceSchema`, `parseUsdToCents`, `RESOURCE_PROVIDERS`, `RESOURCE_TYPES`, `RESOURCE_ENVIRONMENTS`, `RESOURCE_STATUSES`, `MAX_RESOURCE_TAGS`, `MAX_RESOURCE_METADATA_KEYS`).
  - Rejects credential-like metadata keys client-side and surfaces `ENVIRONMENT_CHANGE_BLOCKED` server conflicts with a direct `/topology?resourceId=...` link.
- **Deletion Protection (`DeleteResourceDialog.tsx`):**
  - Translates `RESOURCE_HAS_DEPENDENCIES` and `RESOURCE_IN_ACTIVE_SIMULATION` (`409`) responses into actionable deep links to `/topology` or `/simulations`.
- **Resource Detail (`/resources/:id`):**
  - Displays full attributes, copyable resource ID, cost allocation, upstream `Depends On` links, downstream `Used By` links, live `GET /api/v1/resources/:id/impact` blast-radius preview, and direct navigation to Topology, RootLens, Manual Incident creation, and Failure Simulation.
