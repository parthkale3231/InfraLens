# Incident Management & Lifecycle Architecture

## 1. Problem Statement

When a critical cloud resource degrades or fails, engineering teams need a reliable system of record to declare incidents, understand which downstream services are affected at the moment of the outage, coordinate investigation notes, enforce an auditable remediation workflow, and measure operational metrics such as Mean Time to Resolution (MTTR).

Recalculating blast radius dynamically at query time corrupts post-incident analysis whenever services are renamed, dependencies are re-wired, or failed nodes are decommissioned. InfraLens solves this by binding every incident to an immutable BFS impact snapshot captured at creation time, enforcing atomic lifecycle transitions with an append-only timeline, and aggregating operational analytics directly in MongoDB.

---

## 2. Incident & Counter Data Models

### 2.1 `CounterModel` (`server/src/models/counter.model.ts`)

Generates human-friendly per-owner sequential identifiers (`INC-0001`, `INC-0002`, ...) without `countDocuments() + 1` race conditions.

| Field     | Type       | Constraints / Purpose                                |
| --------- | ---------- | ---------------------------------------------------- |
| `ownerId` | `ObjectId` | Ref `User`, required, immutable                      |
| `scope`   | `String`   | Sequence namespace (`"incident"`)                    |
| `seq`     | `Number`   | Non-negative integer incremented atomically (`$inc`) |

Unique index: `{ ownerId: 1, scope: 1 }`. One retry is performed if concurrent first-time `upsert: true` writes collide with `E11000`. Sequence gaps are permitted if an operation fails after counter increment.

### 2.2 `IncidentModel` (`server/src/models/incident.model.ts`)

| Field                    | Type                      | Constraints / Notes                                                 |
| ------------------------ | ------------------------- | ------------------------------------------------------------------- |
| `ownerId`                | `ObjectId`                | Server-derived authenticated owner, immutable                       |
| `incidentNumber`         | `String`                  | Format `INC-0001`, immutable, unique per `ownerId`                  |
| `title`                  | `String`                  | Trimmed, 5–150 characters                                           |
| `description`            | `String`                  | Trimmed, 10–2000 characters                                         |
| `severity`               | `IncidentSeverity`        | Enum: `P1`, `P2`, `P3`, `P4`                                        |
| `status`                 | `IncidentStatus`          | Enum: `OPEN`, `INVESTIGATING`, `MITIGATED`, `RESOLVED`              |
| `source`                 | `IncidentSource`          | Enum: `MANUAL`, `SIMULATION` (public API always `MANUAL`)           |
| `originResourceId`       | `ObjectId`                | Ref `Resource`, immutable                                           |
| `originResourceSnapshot` | `OriginResourceSnapshot`  | Embedded snapshot (`id`, `name`, `environment`, `type`, `provider`) |
| `impactSnapshot`         | `ImpactSnapshot`          | Immutable BFS impact state captured at creation                     |
| `timeline`               | `IncidentTimelineEvent[]` | Append-only chronological history (capped at 200 events)            |
| `openedAt`               | `Date`                    | Original creation timestamp, immutable                              |
| `investigationStartedAt` | `Date` (optional)         | Set on investigation start and reset upon reopening                 |
| `mitigatedAt`            | `Date` (optional)         | Set on mitigation; cleared upon reopening                           |
| `resolvedAt`             | `Date` (optional)         | Set on resolution; cleared upon reopening                           |
| `resolutionSummary`      | `String` (optional)       | Required when resolving (10–2000 chars); cleared on reopen          |
| `reopenedCount`          | `Number`                  | Non-negative integer, defaults to `0`, incremented on reopen        |
| `createdAt`, `updatedAt` | `Date`                    | Managed automatically by Mongoose timestamps                        |

#### Indexes

- `{ ownerId: 1, incidentNumber: 1 }` (`unique: true`) — Guarantees unique incident numbers per user workspace.
- `{ ownerId: 1, createdAt: -1, _id: -1 }` — Accelerates default paginated listing sorted stably by creation date.
- `{ ownerId: 1, status: 1, createdAt: -1 }` — Accelerates status filtering and active/resolved queries.
- `{ ownerId: 1, severity: 1, createdAt: -1 }` — Accelerates severity filtering and active `P1` queries.
- `{ ownerId: 1, originResourceId: 1, createdAt: -1 }` — Accelerates origin resource incident lookups.

---

## 3. Severity Classification

| Severity | Meaning  | Typical Operational Criteria                                                                                    |
| -------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| `P1`     | Critical | Complete production outage or severe customer-facing failure (`activeCriticalIncidents` tracks unresolved `P1`) |
| `P2`     | High     | Major degradation or partial outage with high customer impact                                                   |
| `P3`     | Medium   | Localized issue, non-critical service impairment, or degraded redundancy                                        |
| `P4`     | Low      | Minor anomaly, staging/dev issue, or cosmetic operational defect                                                |

---

## 4. Incident Lifecycle & State Machine

### 4.1 Transition Rules (`server/src/utils/incidentLifecycle.ts`)

| Current Status  | Allowed Target  | Required Payload Fields | Timeline Event Type     | Timestamp & Field Effects                                                                                         |
| --------------- | --------------- | ----------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `OPEN`          | `INVESTIGATING` | None                    | `INVESTIGATION_STARTED` | Sets `investigationStartedAt`                                                                                     |
| `INVESTIGATING` | `MITIGATED`     | None                    | `INCIDENT_MITIGATED`    | Sets `mitigatedAt`                                                                                                |
| `MITIGATED`     | `RESOLVED`      | `resolutionSummary`     | `INCIDENT_RESOLVED`     | Sets `resolvedAt`, stores `resolutionSummary`                                                                     |
| `RESOLVED`      | `INVESTIGATING` | `reason`                | `INCIDENT_REOPENED`     | Increments `reopenedCount`, clears `resolvedAt`/`mitigatedAt`/`resolutionSummary`, preserves `openedAt` & history |

- Unchanged status transitions (`OPEN -> OPEN`, etc.) and disallowed jumps (such as `OPEN -> RESOLVED`) return HTTP `409 INVALID_STATUS_TRANSITION`.
- Resolving without `resolutionSummary` returns HTTP `400 RESOLUTION_SUMMARY_REQUIRED`.
- Reopening without `reason` returns HTTP `400 REOPEN_REASON_REQUIRED`.

### 4.2 Lifecycle Diagram

```mermaid
stateDiagram-v2
    [*] --> OPEN: POST /api/v1/incidents (INCIDENT_CREATED)
    OPEN --> INVESTIGATING: INVESTIGATION_STARTED
    INVESTIGATING --> MITIGATED: INCIDENT_MITIGATED
    MITIGATED --> RESOLVED: INCIDENT_RESOLVED (resolutionSummary required)
    RESOLVED --> INVESTIGATING: INCIDENT_REOPENED (reason required, reopenedCount + 1)
```

---

## 5. Incident Creation Execution Flow

When `POST /api/v1/incidents` is called:

1. Authenticate user via `requireAuth` and verify JSON + `X-Requested-With: XMLHttpRequest` via `requireJsonContentType` and `csrfProtection`.
2. Validate request payload with `createIncidentSchema` (rejects `ownerId`, `incidentNumber`, `source`, `impactSnapshot`, `timeline`, timestamps, or unexpected fields via `z.strictObject`).
3. Derive `ownerId` from `getAuthenticatedUserId(req)` and normalize `originResourceId` to lowercase hex.
4. Acquire the single-process per-owner lock (`withOwnerLock`) to prevent in-process dependency graph mutations during snapshot capture. Inside the lock:
   - Verify origin resource ownership in `ResourceModel`. Return `404 RESOURCE_NOT_FOUND` if missing or owned by another user.
   - Invoke `getFailureImpactAnalysis(ownerId, originResourceId)` (does **not** acquire `withOwnerLock`, preventing nested lock deadlock).
   - Verify `impact.affectedResources.length <= MAX_INCIDENT_SNAPSHOT_AFFECTED_RESOURCES` (`500`). Reject with `422 IMPACT_SNAPSHOT_LIMIT_EXCEEDED` instead of truncating.
   - Atomically increment the per-owner counter to allocate `INC-XXXX`.
   - Record the initial `INCIDENT_CREATED` timeline event using server timestamp `openedAt`.
   - Persist the incident with `status: "OPEN"` and `source: "MANUAL"` without altering resource health statuses.
5. Return HTTP `201` using `sendSuccess`.

---

## 6. Impact Snapshot Architecture

Each incident permanently embeds:

- `originResourceSnapshot`: `id`, `name`, `environment`, `type`, `provider`
- `impactSnapshot`: `capturedAt`, origin metadata, `totalAffected`, `directlyAffected`, `indirectlyAffected`, `maximumDepth`, and sorted `affectedResources` (`resourceId`, `name`, `distance`, `impactType`)

Normal incident reads (`GET /api/v1/incidents`, `GET /api/v1/incidents/:id`) return the stored snapshot directly and **never** recompute live graph traversal. Renaming nodes, adding/removing dependency edges, updating resource health statuses, or deleting resources does not alter historical incident reports.

To keep MongoDB documents and API responses bounded without silently dropping blast-radius data, `MAX_INCIDENT_SNAPSHOT_AFFECTED_RESOURCES` is enforced at `500`. If a graph exceeds `500` affected resources, incident creation fails explicitly with HTTP `422 IMPACT_SNAPSHOT_LIMIT_EXCEEDED` rather than silently truncating affected nodes.

`GET /api/v1/incidents` projects away `impactSnapshot.affectedResources` and exposes `impactSummary` + `timelineCount` to keep list responses compact, while `GET /api/v1/incidents/:id` returns the full snapshot and timeline.

---

## 7. Append-Only Timeline Design

Every incident maintains an embedded chronological `timeline` array supporting six event types:

- `INCIDENT_CREATED`
- `INVESTIGATION_STARTED`
- `NOTE_ADDED`
- `INCIDENT_MITIGATED`
- `INCIDENT_RESOLVED`
- `INCIDENT_REOPENED`

Each event stores an immutable server-generated `id`, `type`, `timestamp`, `actorId`, `message`, and optional `previousStatus`/`newStatus`. Prior resolution summaries are recorded directly inside the `INCIDENT_RESOLVED` message so reopening clears current resolution fields without losing prior resolution context.

- No endpoints exist to edit, delete, or reorder historical events (nor hard-delete incidents).
- To prevent unbounded document growth toward MongoDB's 16 MiB limit **without silently losing history** (no `$slice` eviction), timeline appends and lifecycle transitions share a `200`-event budget (`MAX_INCIDENT_TIMELINE_EVENTS = 200`) with **status-based reserved capacity** so investigation notes can never wedge an active incident out of mitigation or resolution:

| Status / Operation                   | Reserved / Required Slots | Guaranteed Future Events                                           |
| ------------------------------------ | ------------------------- | ------------------------------------------------------------------ |
| `OPEN` (notes allowed up to 197)     | `3` reserved              | `INVESTIGATION_STARTED`, `INCIDENT_MITIGATED`, `INCIDENT_RESOLVED` |
| `INVESTIGATING` (up to 198)          | `2` reserved              | `INCIDENT_MITIGATED`, `INCIDENT_RESOLVED`                          |
| `MITIGATED` (up to 199)              | `1` reserved              | `INCIDENT_RESOLVED`                                                |
| `RESOLVED` (up to 200)               | `0` reserved              | Terminal unless reopened                                           |
| Reopen (`RESOLVED -> INVESTIGATING`) | `3` required (`<= 197`)   | `INCIDENT_REOPENED` + `INCIDENT_MITIGATED` + `INCIDENT_RESOLVED`   |

- `addInvestigationNote` atomically evaluates `$size($timeline) + 1 + reservedSlots($status) <= 200` inside MongoDB `findOneAndUpdate`. Once reserved lifecycle slots are reached, new notes are rejected with HTTP `409 TIMELINE_LIMIT_REACHED`.
- If a `RESOLVED` incident has more than `197` timeline events (`<= 2` slots left), reopening is rejected explicitly with HTTP `409 TIMELINE_LIMIT_REACHED` while keeping the incident `RESOLVED`.

| Status / Operation                   | Reserved / Required Slots | Guaranteed Future Events                                           |
| ------------------------------------ | ------------------------- | ------------------------------------------------------------------ |
| `OPEN` (notes allowed up to 197)     | `3` reserved              | `INVESTIGATION_STARTED`, `INCIDENT_MITIGATED`, `INCIDENT_RESOLVED` |
| `INVESTIGATING` (up to 198)          | `2` reserved              | `INCIDENT_MITIGATED`, `INCIDENT_RESOLVED`                          |
| `MITIGATED` (up to 199)              | `1` reserved              | `INCIDENT_RESOLVED`                                                |
| `RESOLVED` (up to 200)               | `0` reserved              | Terminal unless reopened                                           |
| Reopen (`RESOLVED -> INVESTIGATING`) | `3` required (`<= 197`)   | `INCIDENT_REOPENED` + `INCIDENT_MITIGATED` + `INCIDENT_RESOLVED`   |

- `addInvestigationNote` atomically evaluates `$size($timeline) + 1 + reservedSlots($status) <= 200` inside MongoDB `findOneAndUpdate`. Once reserved lifecycle slots are reached, new notes are rejected with HTTP `409 TIMELINE_LIMIT_REACHED`.
- If a `RESOLVED` incident has more than `197` timeline events (`<= 2` slots left), reopening is rejected explicitly with HTTP `409 TIMELINE_LIMIT_REACHED` while keeping the incident `RESOLVED`.

---

## 8. API Request & Response Examples

All endpoints require authentication (`requireAuth`), and mutating endpoints require `Content-Type: application/json` and `X-Requested-With: XMLHttpRequest`.

### Create Incident — `POST /api/v1/incidents`

Request:

```json
{
  "title": "Production database unavailable",
  "description": "Orders database is unavailable and payment requests are failing.",
  "severity": "P1",
  "originResourceId": "65f1a2b3c4d5e6f7a8b9c0d1"
}
```

Response (`201 Created`): Standardized `{ success: true, message, data: { incident }, timestamp }` envelope with `incidentNumber: "INC-0001"`, `status: "OPEN"`, `source: "MANUAL"`, immutable `impactSnapshot`, and initial `timeline`.

### List Incidents — `GET /api/v1/incidents`

Supports query parameters: `page`, `limit`, `search` (title or `incidentNumber`, regex-escaped), `severity`, `status`, `source` (`MANUAL` | `SIMULATION`), `originResourceId`, and `sortOrder` (`asc` | `desc`, defaulting to `desc`).

### Incident Analytics — `GET /api/v1/incidents/stats`

Registered before `/:id`. Returns owner-scoped counts, severity breakdown, and MTTR. Defaults to `source=MANUAL` so simulation practice incidents are excluded from operational MTTR unless `?source=SIMULATION` is supplied.

### Get Incident Details — `GET /api/v1/incidents/:id`

Returns full incident details including complete `impactSnapshot.affectedResources` and chronological `timeline`.

### Transition Incident Status — `PATCH /api/v1/incidents/:id/status`

Investigate (`200`): `{ "status": "INVESTIGATING" }`  
Resolve (`200`): `{ "status": "RESOLVED", "resolutionSummary": "Database connectivity was restored and application health checks passed." }`  
Reopen (`200`): `{ "status": "INVESTIGATING", "reason": "Database connectivity failed again." }`

### Add Investigation Note — `POST /api/v1/incidents/:id/notes`

Request (`201`): `{ "message": "Database network connectivity is under investigation." }`

### Get Timeline — `GET /api/v1/incidents/:id/timeline`

Returns `{ incidentId, incidentNumber, timeline }` in chronological order.

---

## 9. MTTR Formula & Analytics

`GET /api/v1/incidents/stats` runs a single MongoDB `$facet` aggregation pipeline scoped by `{ $match: { ownerId } }`:

- `activeIncidents`: count of incidents where `status !== "RESOLVED"`
- `openIncidents`, `investigatingIncidents`, `mitigatedIncidents`, `resolvedIncidents`: per-status counts
- `activeCriticalIncidents`: count of incidents where `status !== "RESOLVED"` and `severity === "P1"`
- `severityDistribution`: counts for `P1`, `P2`, `P3`, and `P4` (defaulted to `0` when absent)
- `meanTimeToResolutionMs`:

$$\text{MTTR}_{\text{ms}} = \frac{1}{|R|} \sum_{i \in R} (\text{resolvedAt}_i - \text{openedAt}_i)$$

where $R$ is the set of currently `RESOLVED` incidents owned by the caller.

- Returns `null` when $|R| = 0$ (no currently resolved incidents).
- **Effect of reopened incidents:** When a `RESOLVED` incident transitions to `INVESTIGATING`, `resolvedAt` is cleared and `status` becomes active again, so it leaves $R$ (excluded from MTTR) and re-enters `activeIncidents` (and `activeCriticalIncidents` if `P1`). Once mitigated and resolved again, `openedAt` remains the original opening timestamp and the new `resolvedAt` is used, capturing total wall-clock elapsed time until final resolution.

---

## 10. Ownership Isolation & Security Controls

- All reads, filters, transitions, notes, timelines, and aggregations scope by the authenticated `req.user.id` via `getAuthenticatedUserId`, `buildOwnedResourceFilter`, and `buildOwnedScopeFilter`.
- Nonexistent and cross-user incidents consistently return HTTP `404 INCIDENT_NOT_FOUND` (and cross-user origin resources return `404 RESOURCE_NOT_FOUND`).
- Regex search queries escape metacharacters before building case-insensitive MongoDB `RegExp` filters.
- `z.strictObject` prevents mass assignment of protected fields (`ownerId`, `incidentNumber`, `source`, `status`, `openedAt`, `resolvedAt`, `reopenedCount`, `impactSnapshot`, `timeline`).

---

## 11. Concurrency Handling

1. **Incident Numbering:** `CounterModel.findOneAndUpdate(..., { $inc: { seq: 1 } }, { upsert: true })` generates unique per-owner numbers atomically without `countDocuments() + 1`, with up to two duplicate-key retries (`MAX_COUNTER_UPSERT_ATTEMPTS = 3`) for simultaneous first-time upserts. Sequence gaps are explicitly permitted if a write fails after counter increment.
2. **Creation Snapshot Consistency:** `createIncident` runs resource lookup and `getFailureImpactAnalysis` under `withOwnerLock(ownerId)` so in-process dependency or resource environment edits cannot race mid-snapshot. Because `getFailureImpactAnalysis` does not acquire `withOwnerLock`, nested lock deadlock is impossible.
3. **Optimistic Concurrency Control & Atomic Capacity for Status Transitions and Notes:** `transitionIncidentStatus` reads `{ status, reopenedCount }` and applies an atomic conditional `findOneAndUpdate` matching `{ _id, ownerId, status: current.status, reopenedCount: current.reopenedCount, $expr: { $lte: [{ $add: [{ $size: "$timeline" }, requiredSlots] }, 200] } }` together with `$push: { timeline: event }`. Concurrent or stale transitions (including ABA updates after a reopen cycle) fail safely with HTTP `409 CONCURRENT_STATUS_TRANSITION`, ensuring status changes and timeline appends stay atomic without duplicate or partial events. Likewise, `addInvestigationNote` uses a single atomic `findOneAndUpdate` with a `$switch` over `$status` so concurrent notes never steal reserved lifecycle slots.

---

## 12. Testing Strategy

Verified entirely offline against isolated `MongoMemoryServer` instances:

- `server/tests/unit/incident.validation.test.ts`: Zod schema bounds, ObjectId normalization, strict field rejection, status/summary/reason pairing.
- `server/tests/unit/incidentLifecycle.test.ts`: Allowed transitions, exhaustive invalid/duplicate 409 matrix, required summary/reason errors.
- `server/tests/integration/incident.test.ts`: Auth/CSRF, validation, cross-user resource isolation, concurrent incident numbering, BFS snapshot accuracy & post-mutation/post-deletion immutability, search/filtering/pagination, oversized snapshot rejection, lock release on failure.
- `server/tests/integration/incident.timeline.test.ts`: Full lifecycle through reopen and re-resolution, invalid transitions, investigation notes, chronological timeline, no hard delete, concurrent transition OCC, timeline capacity cap, cross-user isolation, DB error sanitization.
- `server/tests/integration/incident.stats.test.ts`: Empty stats, deterministic millisecond MTTR calculation, severity/active-critical counts, reopened incident analytics effects, cross-tenant isolation.

---

## 13. Known Limitations

- **Hard snapshot and timeline caps:** Snapshots above `500` affected resources and timelines beyond `200` events are rejected explicitly (`422` / `409`) to prevent silent truncation or BSON overflow; very large graphs or long-lived incident streams would eventually require out-of-line archival collections.
- **Single-process snapshot serialization & non-environment renames:** `withOwnerLock` serializes snapshot reads against dependency mutations and environment-changing resource updates within one Node.js instance. Because `updateResource` does not acquire `withOwnerLock` for rename-only or metadata-only updates (`PATCH /api/v1/resources/:id`), a concurrent resource rename in flight between reading the origin resource and computing BFS impact (or across separate API instances without replica-set snapshot reads) can mix pre- and post-rename names between `originResourceSnapshot` and `affectedResources`. By contrast, status transitions and timeline note appends rely purely on MongoDB atomic conditional updates and hold across multiple instances.
- **MTTR semantics on reopens:** Because `resolvedAt - original openedAt` measures wall-clock time from initial creation to final resolution, time spent between initial resolution and reopening is included in elapsed MTTR once re-resolved.
