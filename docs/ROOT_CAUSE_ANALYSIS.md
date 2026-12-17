# RootLens — Explainable Root Cause Analysis Engine

## 1. Problem Statement

When a service degrades or an incident is reported, operators must distinguish upstream symptoms from plausible underlying dependency failures. InfraLens stores service dependencies (`A -> B` means `A` depends on `B`) alongside recorded health statuses (`CRITICAL`, `WARNING`, `HEALTHY`, `UNKNOWN`). RootLens provides deterministic, rule-based dependency analysis that surfaces ranked investigation hypotheses with factual graph evidence and non-destructive diagnostic checklists.

> **Important Boundaries:** RootLens uses recorded infrastructure health values to produce investigation hypotheses. It **does not** confirm actual causality, collect live cloud telemetry, execute remediation commands, or invoke external AI or machine learning models.

---

## 2. RootLens Architecture

RootLens separates pure graph algorithms from Express/Mongoose plumbing across three logical components inside [`rootCauseAnalysis.ts`](../server/src/utils/rootCauseAnalysis.ts) and [`investigationRecommendations.ts`](../server/src/utils/investigationRecommendations.ts):

1. **Dependency Candidate Discovery (`discoverReachableDependencies`):** Traverses outgoing dependencies iteratively from the reported origin resource via forward BFS.
2. **Evidence Evaluation & Deterministic Ranking (`evaluateAndRankRootCauseCandidates`):** Filters unhealthy dependencies (`CRITICAL`, `WARNING`), tallies status evidence gaps (`UNKNOWN`), ranks candidates deterministically, and reconstructs shortest paths only for the returned subset (`<= 5`).
3. **Investigation Recommendations (`getInvestigationRecommendations`):** Attaches typed, non-destructive diagnostic checks per `ResourceType` (`15` categories).

Analysis results are calculated **on demand**, never persisted as a separate RCA collection, and never mutate resource health statuses or historical incident snapshots.

---

## 3. Impact Analysis vs. Root Cause Analysis

| Dimension         | Failure Impact Analysis (`GET /resources/:id/impact`) | Root Cause Analysis (`GET /resources/:id/root-cause`)          |
| ----------------- | ----------------------------------------------------- | -------------------------------------------------------------- |
| Edge semantics    | `A -> B` (`A` depends on `B`)                         | `A -> B` (`A` depends on `B`)                                  |
| Traversal graph   | **Reverse BFS** (`target -> sources`)                 | **Forward BFS** (`source -> targets`)                          |
| Question answered | _"If `B` fails, which upstream consumers break?"_     | _"Why might `A` be failing based on underlying dependencies?"_ |
| Path needed?      | Hop distance only                                     | Predecessor pointers + shortest path for top candidates        |

### Dependency Topology Diagram

```mermaid
flowchart LR
    GW["Gateway (WARNING)"] --> CO["Checkout (WARNING)"]
    CO --> PAY["Payments (CRITICAL)"]
    CO --> RED["Redis (HEALTHY)"]
    PAY --> ODB["OrdersDB (CRITICAL)"]
    PAY --> NOT["Notifications (HEALTHY)"]
```

- Investigating **Payments** traverses outgoing edges to `OrdersDB` and `Notifications` (`Gateway` and `Checkout` are upstream consumers and are excluded).
- Investigating **Checkout** evaluates `Payments`, `Redis`, `OrdersDB`, and `Notifications`.

---

## 4. Candidate Discovery Algorithm (Forward BFS)

`discoverReachableDependencies` reuses `buildForwardAdjacencyList` from [`dependencyGraph.ts`](../server/src/utils/dependencyGraph.ts) and performs iterative forward BFS starting from `originId`:

- Maintains a `visited` `Set` seeded with `originId`; marks neighbors visited **at enqueue time** to prevent duplicates on diamond graphs and guarantee termination on cycles or self-loops.
- Uses an indexed array queue (`head++`, avoiding `Array.shift()` overhead).
- Enforces **same-environment** boundaries (`neighbor.environment === origin.environment`) and skips dangling edges whose target node is missing from owner inventory.
- Continues traversing **through** `HEALTHY` and `UNKNOWN` intermediate dependencies so deeper unhealthy nodes remain discoverable.
- Sorts valid outgoing neighbors by `(normalizedName asc, id asc)` before enqueuing so equal-length shortest paths deterministically record the lexicographically earliest predecessor in a compact `Map<string, string>` instead of copying path arrays per queue entry.

---

## 5. Ranking Rules & Analysis Status Precedence

### Ranking Order

Only reachable dependencies with `CRITICAL` or `WARNING` status become candidates:

1. **Recorded Health Severity:** `CRITICAL` (`investigationPriority: "HIGH"`) strictly outranks `WARNING` (`"MEDIUM"`), even at greater hop distance.
2. **Dependency Distance:** Smaller hop count (`distance`) ranks first (`DIRECT` at distance `1` before `INDIRECT` at distance `>= 2`).
3. **Deterministic Tie-Breakers:** Normalized lowercase resource `name` ascending, then canonical `id` ascending.

`HEALTHY` dependencies are excluded from candidates. `UNKNOWN` dependencies are excluded from candidates and tallied as evidence limitations rather than assumed faulty. Up to `MAX_ROOT_CAUSE_CANDIDATES = 5` candidates are returned by default alongside `summary.totalCandidates`. RootLens never emits statistical confidence percentages or failure probabilities.

### `analysisStatus` Precedence

1. **`NO_DEPENDENCIES`:** Zero reachable same-environment dependencies exist from the origin.
2. **`CANDIDATES_FOUND`:** One or more reachable `CRITICAL` or `WARNING` dependencies were found (even if `UNKNOWN` gaps also exist — gaps are noted in `evidenceLimitations`).
3. **`INSUFFICIENT_EVIDENCE`:** Zero unhealthy dependencies were found, AND either `unknownDependencies > 0` or the origin itself reports `CRITICAL`, `WARNING`, or `UNKNOWN`.
4. **`NO_UNHEALTHY_DEPENDENCIES`:** Reachable dependencies exist, all are `HEALTHY`, and the origin itself is `HEALTHY`.

---

## 6. Evidence Generation & Investigation Catalog

- **Observed Evidence:** Generated exclusively from stored resource statuses and reconstructed shortest paths (e.g., `"OrdersDB has a recorded CRITICAL health status."`, `"Payment Service directly depends on OrdersDB."`). No speculative causes (CPU exhaustion, memory leaks, authentication errors, or network outages) are inferred.
- **Investigation Catalog ([`investigationRecommendations.ts`](../server/src/utils/investigationRecommendations.ts)):** Provides `3` non-destructive diagnostic checks for every `ResourceType`: `EC2`, `RDS`, `S3`, `LAMBDA`, `EKS`, `LOAD_BALANCER`, `VIRTUAL_MACHINE`, `DATABASE`, `REDIS`, `KUBERNETES`, `DOCKER_CONTAINER`, `API_SERVICE`, `STORAGE`, `NETWORK`, and `OTHER`.
- When the origin is `HEALTHY` and an unhealthy dependency is present, `originRecommendations` remains `[]` so healthy origins are not blamed. When the origin is `CRITICAL`/`WARNING` and dependencies are healthy, `originRecommendations` surfaces checks for inspecting the origin directly.

---

## 7. API Endpoints & Examples

Both endpoints require authentication (`requireAuth`), enforce `INVALID_ID` (`400`) on malformed ObjectIds, normalize uppercase IDs, and return `404` for missing or foreign-owned entities.

### 7.1 `GET /api/v1/resources/:id/root-cause`

Example response (`200 OK`, standardized `{ success, message, data, timestamp }`):

```json
{
  "success": true,
  "message": "Root cause analysis completed",
  "data": {
    "analysisMethod": "RULE_BASED_DEPENDENCY_ANALYSIS",
    "analysisStatus": "CANDIDATES_FOUND",
    "analyzedAt": "2026-12-17T12:00:00.000Z",
    "evidenceSource": "CURRENT_RECORDED_RESOURCE_STATE",
    "origin": {
      "id": "65f1a2b3c4d5e6f7a8b9c0d1",
      "name": "Payment Service",
      "type": "API_SERVICE",
      "provider": "AWS",
      "environment": "PRODUCTION",
      "status": "CRITICAL",
      "region": "us-east-1"
    },
    "summary": {
      "reachableDependencies": 2,
      "criticalDependencies": 1,
      "warningDependencies": 0,
      "healthyDependencies": 1,
      "unknownDependencies": 0,
      "totalCandidates": 1
    },
    "primaryCandidate": {
      "resourceId": "65f1a2b3c4d5e6f7a8b9c0d2",
      "name": "Orders Database",
      "type": "DATABASE",
      "provider": "AWS",
      "environment": "PRODUCTION",
      "region": "us-east-1",
      "status": "CRITICAL",
      "distance": 1,
      "relationship": "DIRECT",
      "investigationPriority": "HIGH",
      "dependencyPath": [
        { "id": "65f1a2b3c4d5e6f7a8b9c0d1", "name": "Payment Service" },
        { "id": "65f1a2b3c4d5e6f7a8b9c0d2", "name": "Orders Database" }
      ],
      "evidence": [
        "Orders Database has a recorded CRITICAL health status.",
        "Payment Service directly depends on Orders Database."
      ],
      "recommendations": [
        "Verify database connectivity.",
        "Inspect active connections and connection pools.",
        "Review database availability and recent changes."
      ]
    },
    "candidates": ["..."],
    "evidenceLimitations": [],
    "originRecommendations": [
      "Review recent application errors.",
      "Check dependency connectivity.",
      "Inspect recent deployments."
    ]
  },
  "timestamp": "2026-12-17T12:00:00.000Z"
}
```

### 7.2 `GET /api/v1/incidents/:id/root-cause`

Returns `analysisScope: "CURRENT_INFRASTRUCTURE_STATE"`, `analysisAvailable`, `analysisStatus`, incident context (`id`, `incidentNumber`, `severity`, `status`, `originResourceId`, `originResourceSnapshot`, `snapshotCapturedAt`), live `analysis`, and current-state `evidenceLimitations`.

If the incident's original resource was later deleted from inventory, the incident and its historical `impactSnapshot` remain untouched, and this endpoint returns `200 OK` with `analysisAvailable: false`, `analysisStatus: "ORIGIN_RESOURCE_DELETED"`, `analysis: null`, and explicit limitations explaining why live forward traversal cannot run.

---

## 8. Complexity Analysis

Let $V$ be the number of owner-scoped resources, $E$ be dependency edges, $D$ be maximum outgoing degree per node, $C$ be unhealthy candidate count, and $K \le 5$ be returned candidates:

- **Adjacency Construction:** $O(V + E)$ time, $O(V + E)$ space.
- **Forward BFS Discovery:** $O(V + E)$ traversal time and $O(V)$ queue/visited/predecessor space, plus $O(\sum_u d(u) \log d(u)) = O(E \log D)$ when sorting valid outgoing neighbors deterministically for stable path tie-breaking.
- **Candidate Sorting:** $O(C \log C)$ time where $C \le V$.
- **Shortest Path Reconstruction:** $O(K \cdot V)$ worst-case time because paths are materialized exclusively for the $\le 5$ returned candidates.

---

## 9. Authentication, Ownership & Database Efficiency

- Every endpoint loads owner-scoped resources and edges using at most 2 parallel `.lean()` queries (`ResourceModel.find` + `DependencyModel.find`) plus 1 `IncidentModel.findOne` query for incident RCA — zero per-node N+1 queries.
- Sensitive fields (`ownerId` in response DTOs, resource `metadata`, user credentials, and Mongoose `__v`) are omitted via explicit `.select(...)` projections.

---

## 10. Current-State vs. Historical Analysis

Incident impact snapshots record affected downstream dependents (`originResourceSnapshot` and reverse-BFS `impactSnapshot`), **not** the full historical forward dependency topology or past health states of every dependency. Accordingly, `GET /api/v1/incidents/:id/root-cause` is explicitly labeled `CURRENT_INFRASTRUCTURE_STATE` with `evidenceSource: "CURRENT_RECORDED_RESOURCE_STATE"` and warns callers that infrastructure may have changed since `snapshotCapturedAt`.

---

## 11. Testing Strategy

- [`rootCauseAnalysis.test.ts`](../server/tests/unit/rootCauseAnalysis.test.ts): Covers all 22 algorithmic unit cases including the `Gateway -> Checkout -> Payments -> OrdersDB` fixture, diamond ties, cycles, 1,200-node chains without recursion, dangling/cross-environment isolation, candidate capping, and grounded-evidence assertions.
- [`investigationRecommendations.test.ts`](../server/tests/unit/investigationRecommendations.test.ts): Verifies exhaustive `ResourceType` coverage and array immutability.
- [`resource.rootCause.test.ts`](../server/tests/integration/resource.rootCause.test.ts) & [`incident.rootCause.test.ts`](../server/tests/integration/incident.rootCause.test.ts): Isolated `MongoMemoryServer` integration tests covering auth, 400/404 ownership isolation, uppercase IDs, empty/multi-candidate/`UNKNOWN` topologies, current-state updates after incident creation, deleted origin preservation, read-only DB guarantees, and sanitized 500 error responses.

---

## 12. Known Limitations

- Relies strictly on manually recorded `status` fields rather than live health telemetry or metrics correlation.
- Assumes same-environment dependencies; cross-environment dependency analysis is deferred alongside cross-environment links.
- Neighbor sorting inside deterministic BFS adds $O(E \log D)$ overhead beyond raw $O(V + E)$ traversal.
