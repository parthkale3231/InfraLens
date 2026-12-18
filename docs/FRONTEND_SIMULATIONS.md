# Frontend Failure Simulation & Recovery Workspace

This document covers the application-wide active simulation banner, simulation workspace (`/simulations`), and simulation detail view (`/simulations/:id`) in `client/src/features/simulations/`.

## Global Simulation Overlay & Integrity Guarantees

- **Persistent Shell Awareness (`ActiveSimulationBanner.tsx`):** Mounted inside `AppShell`, displaying the active simulation's target resource, P1–P4 severity, blast-radius count, linked `SIMULATION` incident number, quick links to `/simulations/:id` and Simulated RootLens, and a **Recover** trigger.
- **Strict Recorded vs. Overlay Separation:** Throughout `/overview`, `/resources`, `/resources/:id`, `/topology`, `/simulations`, and `SimulationOverlayTable.tsx`, recorded database health remains authoritative and unchanged while simulated `FAILED` / `IMPACTED` / `UNAFFECTED` overlay classifications are displayed as separate indicators.

## Start & Recovery Workflows

- **Start Simulation (`StartSimulationDialog.tsx`):**
  - Previews predicted blast radius via `GET /api/v1/resources/:id/impact` before confirmation.
  - Enforces the workspace limit of one active simulation at a time and reconciles `ACTIVE_SIMULATION_EXISTS` (`409`) or ambiguous network/5xx errors by refetching `GET /api/v1/simulations/active` so operators can inspect the active simulation directly.
- **Recover Simulation (`RecoverSimulationDialog.tsx`):**
  - Validates `recoveryNote` and calls `POST /api/v1/simulations/:id/recover`.
  - Preserves dialog feedback after recovery clears the active banner, displays whether `timelineNoteAppended` succeeded or was skipped due to incident timeline capacity, and provides a direct **Continue incident investigation** link because recovery does not automatically close the correlated simulation incident.
- **History & Inspection (`/simulations` & `/simulations/:id`):** Lists `ACTIVE` and `RECOVERED` drills with duration formatting, recovery notes, live overlay table when active, and the immutable creation `impactSnapshot`.
