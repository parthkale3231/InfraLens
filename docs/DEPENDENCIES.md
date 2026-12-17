# InfraLens Dependency Mapping & Failure Impact Analysis

> **Important Distinction:** The impact analysis endpoint (`GET /api/v1/resources/:id/impact`) computes **potential transitive blast radius** from registered dependency topology. It does **not** perform live cloud monitoring, modify resource health statuses, or create incidents.

---

## 1. Problem Statement & Directed Semantics

Cloud outages cascade upstream across dependent services. InfraLens models infrastructure dependencies as a **directed acyclic graph (DAG)** per user workspace:

- **`A -> B`** (`sourceResourceId: A`, `targetResourceId: B`) means **resource `A` depends on resource `B`**.

Example chain:

```text
API Gateway -> Checkout Service -> Payment Service -> Orders Database
```

- **Forward traversal (`A -> B`):** answers _"What does `A` depend on?"_ (used for dependency listings and cycle detection).
- **Reverse traversal (`B <- A`):** answers _"What fails if `B` goes down?"_ When **Orders Database** fails, BFS over the reverse adjacency list identifies **Payment Service** (`distance: 1`, `DIRECT`), **Checkout Service** (`distance: 2`, `INDIRECT`), and **API Gateway** (`distance: 3`, `INDIRECT`).

---

## 2. Architecture & Request Flow

```mermaid
flowchart LR
    Req["Authenticated Request<br/>(Cookie + CSRF Headers)"] --> Auth["requireAuth Middleware"]
    Auth --> Ctrl["dependency.controller.ts<br/>(Zod + ObjectId Params)"]
    Ctrl --> Svc["dependency.service.ts<br/>(2 Batch Queries per Owner)"]
    Svc --> Graph["dependencyGraph.ts<br/>(Pure Iterative BFS<br/>O(V + E))"]
    Svc --> Models["ResourceModel +<br/>DependencyModel"]
```

```mermaid
sequenceDiagram
    autonumber
    participant Client as Authenticated Client
    participant Ctrl as dependency.controller.ts
    participant Svc as dependency.service.ts
    participant DB as MongoDB (Resource + Dependency)
    participant Graph as dependencyGraph.ts

    Client->>Ctrl: GET /api/v1/resources/:ordersDbId/impact
    Ctrl->>Svc: getFailureImpactAnalysis(ownerId, ordersDbId)
    Svc->>DB: ResourceModel.find({ ownerId }) & DependencyModel.find({ ownerId })
    DB-->>Svc: Owned nodes & edges (2 queries total)
    Svc->>Svc: Verify origin exists in owned nodes (else 404)
    Svc->>Graph: analyzeFailureImpact(nodes, edges, ordersDbId)
    Graph-->>Svc: Reverse-BFS distances & summary
    Svc-->>Client: 200 OK (origin, summary, affectedResources)
```

---

## 3. Database Schema & Index Design (`server/src/models/dependency.model.ts`)

Dependencies are stored in a dedicated `Dependency` collection rather than embedded inside `Resource` documents to avoid bidirectional array drift and document growth limits. Impact results are computed on demand and never persisted.

| Field                     | Type                        | Rules                                        |
| ------------------------- | --------------------------- | -------------------------------------------- |
| `ownerId`                 | `ObjectId` (ref `User`)     | Required, immutable, server-derived          |
| `sourceResourceId`        | `ObjectId` (ref `Resource`) | Required, immutable (the dependent resource) |
| `targetResourceId`        | `ObjectId` (ref `Resource`) | Required, immutable (the dependency target)  |
| `createdAt` / `updatedAt` | `Date`                      | Automatically managed (`timestamps: true`)   |

| Index                                                                       | Purpose                                                                                                      |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `{ ownerId: 1, sourceResourceId: 1, targetResourceId: 1 }` (`unique: true`) | Blocks duplicate directed edges per owner; serves forward lookups and owner-scoped graph loads.              |
| `{ ownerId: 1, targetResourceId: 1, sourceResourceId: 1 }`                  | Accelerates reverse lookups (`getResourceDependencies` incoming dependents and deletion/environment checks). |

---

## 4. Business Rules & Validation

1. **Ownership & existence:** Both `sourceResourceId` and `targetResourceId` must exist and belong to the authenticated `ownerId` (`404 RESOURCE_NOT_FOUND` otherwise; never leaks cross-user existence).
2. **No self-dependencies:** `sourceResourceId === targetResourceId` returns `400 SELF_DEPENDENCY`.
3. **Same-environment MVP rule:** Both resources must share the same `environment` (`400 CROSS_ENVIRONMENT_DEPENDENCY`), and changing a resource's `environment` via `PATCH /api/v1/resources/:id` is blocked with `409 RESOURCE_HAS_DEPENDENCIES` while edges exist.
4. **No duplicates:** Existing `(ownerId, source, target)` edges return `409 DUPLICATE_DEPENDENCY`.
5. **No cycles:** Proposed `A -> B` is rejected with `409 CIRCULAR_DEPENDENCY` if `B` already has a forward path to `A`.
6. **Deletion protection:** `DELETE /api/v1/resources/:id` returns `409 RESOURCE_HAS_DEPENDENCIES` if any incoming or outgoing dependency references the resource.

---

## 5. API Endpoints

All endpoints require authentication (`requireAuth`). State-changing routes (`POST`, `DELETE`) enforce `csrfProtection` (`Origin` + `X-Requested-With: XMLHttpRequest`) and `Content-Type` rules.

| Method & Path                                             | Purpose                                                   | Success       |
| --------------------------------------------------------- | --------------------------------------------------------- | ------------- |
| `POST /api/v1/resources/:id/dependencies`                 | Create directed edge `:id -> dependencyId`                | `201 Created` |
| `GET /api/v1/resources/:id/dependencies`                  | Return resource, `dependencies`, `dependents`, and counts | `200 OK`      |
| `DELETE /api/v1/resources/:id/dependencies/:dependencyId` | Remove directed edge (resources untouched)                | `200 OK`      |
| `GET /api/v1/resources/topology`                          | Return all owned `nodes` (incl. isolated) & `edges`       | `200 OK`      |
| `GET /api/v1/resources/:id/impact`                        | Compute potential BFS blast radius from `:id`             | `200 OK`      |

### 5.1 Create Dependency (`POST /api/v1/resources/:id/dependencies`)

**Request:**

```json
{
  "dependencyId": "65f1a2b3c4d5e6f7a8b9c0d2"
}
```

**Response (`201 Created`):**

```json
{
  "success": true,
  "message": "Dependency created successfully",
  "data": {
    "dependency": {
      "id": "65f1a2b3c4d5e6f7a8b9c0ff",
      "sourceResourceId": "65f1a2b3c4d5e6f7a8b9c0d1",
      "targetResourceId": "65f1a2b3c4d5e6f7a8b9c0d2",
      "createdAt": "2026-12-17T12:00:00.000Z"
    }
  },
  "timestamp": "2026-12-17T12:00:00.000Z"
}
```

### 5.2 Topology (`GET /api/v1/resources/topology`)

Returns graph nodes (`id`, `label`, `type`, `provider`, `environment`, `status`, `region`) and edges (`id`, `source`, `target`) without backend-generated layout coordinates.

### 5.3 Impact Analysis (`GET /api/v1/resources/:id/impact`)

**Response (`200 OK`):**

```json
{
  "success": true,
  "message": "Failure impact analysis completed",
  "data": {
    "origin": {
      "id": "65f1a2b3c4d5e6f7a8b9c0d4",
      "name": "Orders Database"
    },
    "summary": {
      "totalAffected": 3,
      "directlyAffected": 1,
      "indirectlyAffected": 2,
      "maximumDepth": 3
    },
    "affectedResources": [
      {
        "id": "65f1a2b3c4d5e6f7a8b9c0d3",
        "name": "Payment Service",
        "distance": 1,
        "impactType": "DIRECT"
      },
      {
        "id": "65f1a2b3c4d5e6f7a8b9c0d2",
        "name": "Checkout Service",
        "distance": 2,
        "impactType": "INDIRECT"
      },
      {
        "id": "65f1a2b3c4d5e6f7a8b9c0d1",
        "name": "API Gateway",
        "distance": 3,
        "impactType": "INDIRECT"
      }
    ]
  },
  "timestamp": "2026-12-17T12:00:00.000Z"
}
```

---

## 6. Graph Algorithms & Complexity (`server/src/utils/dependencyGraph.ts`)

- **Cycle Detection (`wouldCreateCycle`):** Iterative BFS over the forward adjacency list from `proposedTargetId` checking reachability to `proposedSourceId`.
- **Impact Analysis (`analyzeFailureImpact`):** Iterative BFS over the reverse adjacency list using an indexed queue (`head++`, avoiding $O(n)$ `Array.shift()`), seeding `visited` with `originId`, and marking nodes visited on enqueue so diamond graphs record minimum hop distance and cyclic data terminates safely without duplicates.
- **Complexity:**
  - **Time:** $O(V + E)$ for adjacency construction and BFS traversal, plus $O(A \log A)$ to sort the $A \le V$ affected nodes deterministically by `(distance, name, id)`.
  - **Space:** $O(V + E)$ for adjacency maps, `visited` set, and queue.

---

## 7. Concurrency Considerations & Known Limitations

- **Duplicate edge races:** Enforced atomically by the unique compound index `{ ownerId, sourceResourceId, targetResourceId }` (`E11000` mapped to `409 DUPLICATE_DEPENDENCY`).
- **Single-process per-owner serialization (`server/src/utils/ownerLock.ts`):** Graph-mutating operations (`createDependency`, `deleteDependency`, `deleteResource`, and `environment`-changing `updateResource`) are serialized per `ownerId` inside the Node.js process via `withOwnerLock`. This prevents in-process write-skew races (simultaneous opposing edges, 3-node cycles, resource deletion during edge creation, and environment mutation during edge creation) without blocking unrelated users.
- **Post-insert compensating rollback (best-effort):** As defense-in-depth, `createDependency` verifies resource existence, matching environments, and `hasCycleThroughNode` after insertion inside a `try/catch` block. On any explicit consistency failure or unexpected post-insert query failure, it performs a single owner-scoped rollback (`DependencyModel.deleteOne({ _id: created._id, ownerId })`) without masking the original error. Because rollback is best-effort rather than a distributed/replica-set ACID transaction, a simultaneous database outage that breaks both the post-insert check and the compensating `deleteOne` is logged via Pino (`dependencyId`, `ownerId`, `errorName`) and could leave the newly inserted edge until manual/startup reconciliation.
- **Multi-instance & standalone MongoDB limitation:** Default `MongoMemoryServer` and standalone MongoDB deployments do not support multi-document ACID transactions. Across multiple horizontally scaled API instances without replica-set transactions or distributed coordination, concurrent writes on separate processes could still race; `analyzeFailureImpact` tolerates any residual cycles safely via its `visited` set.
- **Cross-environment MVP constraint:** Dependencies across different environments (e.g., `STAGING -> PRODUCTION`) are disallowed until cross-environment dependency policies are defined.

---

## 8. Testing Strategy

- **Unit tests (`server/tests/unit/dependencyGraph.test.ts`):** Pure graph tests covering empty graphs, isolated nodes, linear chains, the `Gateway -> Checkout -> Payments -> OrdersDB` + `Catalog -> Cache` fixture, diamond shortcuts, disconnected components, self/circular edges, cyclic tolerance, and 2000-node iterative chains.
- **Integration tests (`dependency.test.ts`, `resource.topology.test.ts`, `resource.impact.test.ts`):** Real Supertest + `MongoMemoryServer` tests verifying CRUD, deletion/environment protection, concurrency races, topology isolation, and impact accuracy.
