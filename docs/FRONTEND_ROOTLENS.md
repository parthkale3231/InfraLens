# Frontend RootLens Analysis Workspace

This document covers the **RootLens** explainable root cause analysis UI (`/root-cause`) implemented in `client/src/features/root-cause/`.

## Analysis Context Modes

RootLens operates in three explicit contexts matching backend endpoints:

1. **Resource Analysis (`/root-cause?resourceId=<id>`):** Calls `GET /api/v1/resources/:id/root-cause` using current recorded resource health states.
2. **Incident Analysis (`/root-cause?mode=incident&incidentId=<id>`):** Calls `GET /api/v1/incidents/:id/root-cause`, highlighting `Scope: Current Infrastructure State` alongside the incident's creation snapshot timestamp.
3. **Simulation Analysis (`/root-cause?mode=simulation&simulationId=<id>&resourceId=<id>`):** Calls `GET /api/v1/simulations/:id/root-cause/:resourceId` to evaluate an active simulation overlay without mutating recorded resource health.

## Explainability & Non-Fabrication Principles (`RootCauseAnalysisPanel.tsx`)

- Explicitly presents findings as **Deterministic Rule-Based Traversal** (forward BFS along `A -> B` dependencies within the same environment), never framing outputs as confirmed causality or AI/ML predictions and never displaying fabricated confidence percentages.
- **Candidate Spotlight & Ranked List:** Shows reachability summary metrics, up to 5 ranked candidates (`HIGH` / `MEDIUM` priority, direct vs indirect hop count), clickable `dependencyPath` breadcrumbs, observed dependency evidence, and resource-type-specific verification steps.
- **Explicit Status & Limitations Handling:** Handles `CANDIDATES_FOUND`, `NO_DEPENDENCIES`, `NO_UNHEALTHY_DEPENDENCIES`, `INSUFFICIENT_EVIDENCE`, and `ORIGIN_RESOURCE_DELETED` (when an incident's original resource was removed from inventory), plus `SIMULATION_NOT_ACTIVE` (`409`) if a simulation is recovered while inspecting.
