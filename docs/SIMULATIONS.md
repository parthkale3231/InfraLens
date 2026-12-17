# Failure Simulation & Recovery Engine

## 1. Problem Statement

Operators need a safe sandbox to model the blast radius of a service or database outage and practice RootLens triage without triggering real infrastructure failures or corrupting authoritative resource health records or operational incident MTTR metrics.

> **Important Scope Guarantee:** InfraLens failure simulations modify **only** application-level overlay metadata inside InfraLens. No cloud provider APIs, shells, containers, servers, or real infrastructure resources are stopped or altered, and `ResourceModel.status` always remains untouched as the authoritative recorded health value.

---

## 2. Simulation Architecture & Persistence Design

Rather than maintaining an uncoordinated companion collection requiring multi-document replica-set transactions, failure simulations are embedded as a typed optional `simulation` subdocument on `IncidentModel` (`source: "SIMULATION"`):

- A simulation **cannot exist** without its paired incident and shares the incident's `_id` as the simulation ID.
- The simulation directly reuses the incident's frozen `originResourceSnapshot` and reverse-BFS `impactSnapshot` without duplicating affected resource lists.
- Manual incidents keep `simulation: undefined`, while `POST /api/v1/incidents` continues rejecting `source` and system-managed fields via `z.strictObject`.

### Data Model (`IncidentModel.simulation`)

| Field                    | Type                      | Notes                                                             |
| ------------------------ | ------------------------- | ----------------------------------------------------------------- |
| `status`                 | `"ACTIVE" \| "RECOVERED"` | Managed atomically during start and recovery                      |
| `type`                   | `"RESOURCE_FAILURE"`      | Immutable failure simulation classification                       |
| `targetResourceId`       | `ObjectId`                | Ref `Resource`, immutable                                         |
| `targetResourceSnapshot` | `OriginResourceSnapshot`  | Frozen metadata (`id`, `name`, `environment`, `type`, `provider`) |
| `startedAt`              | `Date`                    | Server timestamp when simulation started, immutable               |
| `recoveredAt`            | `Date` (optional)         | Server timestamp when simulation recovered                        |
| `durationMs`             | `Number` (optional)       | `Math.max(0, recoveredAt - startedAt)` in milliseconds            |
| `recoveryNote`           | `String` (optional)       | Trimmed operator recovery note (5–1000 characters)                |

### One-Active-Simulation Invariant

A partial unique MongoDB index enforces at most one `ACTIVE` simulation per owner at the database layer even under concurrent multi-process races:

```ts
incidentSchema.index(
  { ownerId: 1 },
  {
    unique: true,
    name: "unique_active_simulation_per_owner",
    partialFilterExpression: { "simulation.status": "ACTIVE" },
  },
);
```

- Manual incidents and `RECOVERED` simulations do not match `{ "simulation.status": "ACTIVE" }` and never conflict.
- Distinct users hold distinct `ownerId` values and can execute active simulations concurrently.
- Duplicate active starts map deterministically to `409 ACTIVE_SIMULATION_EXISTS`.

---

## 3. Simulation Overlay Design

Computed dynamically in pure TypeScript by [`simulationOverlay.ts`](../server/src/utils/simulationOverlay.ts) using frozen `impactSnapshot.affectedResources` joined with live owner-scoped `ResourceModel` states:

| Resource Role                       | `simulationState` | `effectiveStatus`                                | `dependencyDistance`  | `impactType`              |
| ----------------------------------- | ----------------- | ------------------------------------------------ | --------------------- | ------------------------- |
| Simulation target                   | `FAILED`          | `CRITICAL`                                       | `0`                   | `null`                    |
| In frozen `impactSnapshot`          | `IMPACTED`        | `WARNING` (or `CRITICAL` if already recorded so) | From snapshot (`>=1`) | `"DIRECT"` / `"INDIRECT"` |
| Not target and absent from snapshot | `UNAFFECTED`      | Preserves `recordedStatus` unchanged             | `null`                | `null`                    |

Existing `CRITICAL` impacted dependents are **never downgraded** to `WARNING`, deleted affected resources are excluded rather than fabricated, and normal `/api/v1/resources` responses preserve `recordedStatus` completely unchanged.

---

## 4. Incident & Analytics Consistency

- Simulation creation reuses `createIncidentWithinOwnerLock` inside `withOwnerLock` (zero nested lock acquisition), generating an atomic `INC-XXXX` number, `source: "SIMULATION"`, `status: "OPEN"`, and title `"[Simulation] <resource name> failure"`.
- `GET /api/v1/incidents` exposes `source` on all items and supports optional `?source=MANUAL|SIMULATION` filtering.
- `GET /api/v1/incidents/stats` defaults to `{ ownerId, source: "MANUAL" }` so simulation practice incidents and durations do not pollute operational counts or MTTR unless `?source=SIMULATION` is explicitly queried. Simulation `durationMs` is measured separately on `simulation.durationMs`.

---

## 5. RootLens Integration (`GET /api/v1/simulations/:id/root-cause/:resourceId`)

Reuses `analyzeRootCause` in [`rootCauseAnalysis.ts`](../server/src/utils/rootCauseAnalysis.ts) with `evidenceSource: "SIMULATED_INFRASTRUCTURE_STATE"` and candidate `evidenceOrigin` tags:

- Only the active simulation target receives an in-memory `CRITICAL` override (`evidenceOrigin: "SIMULATED_FAILURE"`) without altering MongoDB or mislabeling it as `"recorded CRITICAL"`.
- Predicted `IMPACTED` dependents keep their actual **recorded** health (`RECORDED_HEALTH`) during forward BFS traversal so predicted downstream effects are never treated as independent faults.
- Normal `GET /api/v1/resources/:id/root-cause` continues reporting `CURRENT_RECORDED_RESOURCE_STATE` independently.
- Deleting an active simulation target is blocked with `409 RESOURCE_IN_ACTIVE_SIMULATION` until recovery completes.

---

## 6. Recovery Workflow & Execution Diagrams

1. `POST /api/v1/simulations/:id/recover` verifies ownership and checks whether `simulation.status` is `ACTIVE` (`409 SIMULATION_ALREADY_RECOVERED` if already recovered).
2. Atomically updates `simulation.status = "RECOVERED"`, `recoveredAt`, `durationMs`, and `recoveryNote` in a conditional `findOneAndUpdate` (`{ _id, ownerId, source: "SIMULATION", "simulation.status": "ACTIVE" }`) without blocking on incident timeline capacity.
3. Best-effort appends `[Simulation recovered] <note>` to the incident timeline if non-reserved capacity allows (preserving reserved lifecycle transition slots).
4. Leaves `ResourceModel.status` untouched so any operator health updates made during the simulation survive, and keeps the incident open for explicit resolution via `PATCH /api/v1/incidents/:id/status`.

```mermaid
sequenceDiagram
    actor User
    participant API as Simulation API
    participant DB as MongoDB (IncidentModel)
    participant RL as RootLens Engine

    User->>API: POST /api/v1/simulations { resourceId: OrdersDB }
    API->>DB: Acquire owner lock, reverse BFS snapshot, insert ACTIVE simulation (INC-XXXX)
    API-->>User: 201 Created (FAILED: OrdersDB, IMPACTED: Payments/Checkout/Gateway)

    User->>API: GET /api/v1/simulations/:id/root-cause/:paymentsId
    API->>RL: In-memory inject OrdersDB CRITICAL (SIMULATED_FAILURE)
    API-->>User: 200 OK (Primary: OrdersDB SIMULATED_FAILURE, evidenceSource: SIMULATED_INFRASTRUCTURE_STATE)

    User->>API: POST /api/v1/simulations/:id/recover { recoveryNote }
    API->>DB: Conditional update ACTIVE -> RECOVERED, set recoveredAt & durationMs
    API-->>User: 200 OK (overlay cleared, recorded health preserved, incident open)
```

---

## 7. API Endpoints

All endpoints require authentication (`requireAuth`); `POST` routes require `csrfProtection`. Static `/active` is registered before `/:id`.

| Method & Path                                        | Purpose                                                               |
| ---------------------------------------------------- | --------------------------------------------------------------------- |
| `POST /api/v1/simulations`                           | Start resource failure simulation + incident (`201`)                  |
| `GET /api/v1/simulations/active`                     | Get active simulation & overlay, or `null` pair (`200`)               |
| `GET /api/v1/simulations`                            | Paginated simulation history (`status`, `sortOrder`, `page`, `limit`) |
| `GET /api/v1/simulations/:id`                        | Simulation details, frozen snapshot, and active overlay if `ACTIVE`   |
| `GET /api/v1/simulations/:id/root-cause/:resourceId` | Simulation-aware RootLens analysis (`409` if `RECOVERED`)             |
| `POST /api/v1/simulations/:id/recover`               | Atomically recover active simulation (`409` if already recovered)     |

Example `POST /api/v1/simulations` request:

```json
{
  "resourceId": "65f1a2b3c4d5e6f7a8b9c0d1",
  "severity": "P1",
  "description": "Simulate production database failure."
}
```

Example `POST /api/v1/simulations/:id/recover` request:

```json
{
  "recoveryNote": "Simulated database availability restored."
}
```

---

## 8. Concurrency & Known Limitations

- **Active limit enforcement:** In-process `withOwnerLock` + database partial unique index (`unique_active_simulation_per_owner`) enforce one active simulation per owner both inside one process and across horizontally scaled instances.
- **Recovery atomicity:** Conditional `findOneAndUpdate` on `"simulation.status": "ACTIVE"` ensures concurrent recovery calls resolve `{200, 409 SIMULATION_ALREADY_RECOVERED}` with zero duplicate state mutations.
- **Snapshot membership stays frozen:** Adding new downstream dependents to the target resource after simulation start does not alter the existing simulation's frozen `impactSnapshot` overlay until a new simulation is started.
- **Simulated vs. historical analysis:** Only one `RESOURCE_FAILURE` simulation target per active simulation is supported in this MVP.
