# InfraLens Infrastructure Inventory Management

> **Scope & Provider Note:** InfraLens currently models **manually registered** cloud and on-premises infrastructure resources. Resource health statuses and monthly cost figures are user-supplied metadata and are not fetched from live AWS, Azure, or GCP APIs.

---

## 1. Architecture Overview

```mermaid
flowchart LR
    Client["Authenticated Client<br/>(Cookie + CSRF Headers)"] --> Router["/api/v1/resources<br/>(requireAuth)"]
    Router --> Guards["Zod Validation +<br/>CSRF / Content-Type"]
    Guards --> Ctrl["resource.controller.ts<br/>(getAuthenticatedUserId)"]
    Ctrl --> Svc["resource.service.ts<br/>(buildOwnedScopeFilter /<br/>buildOwnedResourceFilter)"]
    Svc --> Model["ResourceModel<br/>(MongoDB + Compound Indexes)"]
```

All endpoints under `/api/v1/resources` require an active session (`requireAuth`), derive `ownerId` exclusively from `req.user`, and enforce ownership directly inside MongoDB queries and aggregation pipelines.

---

## 2. Resource Model (`server/src/models/resource.model.ts`)

| Field                     | Storage Type            | API Representation | Rules & Constraints                                                                                                                                                          |
| ------------------------- | ----------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ownerId`                 | `ObjectId` (ref `User`) | Omitted from DTO   | Required, immutable, server-derived only                                                                                                                                     |
| `name`                    | `String`                | `name`             | Required, trimmed, 2–80 chars                                                                                                                                                |
| `normalizedName`          | `String`                | Omitted from DTO   | Internal lowercase copy for unique indexing                                                                                                                                  |
| `provider`                | `String` enum           | `provider`         | `AWS`, `AZURE`, `GCP`, `ON_PREMISES`, `OTHER`                                                                                                                                |
| `type`                    | `String` enum           | `type`             | `EC2`, `RDS`, `S3`, `LAMBDA`, `EKS`, `LOAD_BALANCER`, `VIRTUAL_MACHINE`, `DATABASE`, `REDIS`, `KUBERNETES`, `DOCKER_CONTAINER`, `API_SERVICE`, `STORAGE`, `NETWORK`, `OTHER` |
| `environment`             | `String` enum           | `environment`      | `DEVELOPMENT`, `TESTING`, `STAGING`, `PRODUCTION`                                                                                                                            |
| `region`                  | `String`                | `region`           | Required, trimmed, 1–50 chars (e.g., `ap-south-1`, `us-east-1`, `local`)                                                                                                     |
| `status`                  | `String` enum           | `status`           | `HEALTHY`, `WARNING`, `CRITICAL`, `UNKNOWN` (default `UNKNOWN`)                                                                                                              |
| `description`             | `String` (optional)     | `description`      | Trimmed, max 500 chars                                                                                                                                                       |
| `monthlyCostCents`        | `Number` (integer)      | `monthlyCostUsd`   | Stored in integer cents (`0` to `10,000,000,000`), exposed as fixed 2-decimal string                                                                                         |
| `tags`                    | `String[]`              | `tags`             | Max 10 tags, 1–30 chars each, case-insensitive duplicate rejection                                                                                                           |
| `metadata`                | `Mixed`                 | `metadata`         | Flat key/value map (`string \| number \| boolean`), max 20 keys; blocks `$`, `.`, `__proto__`, `constructor`, `prototype`, nested objects, and credential-like keys          |
| `createdAt` / `updatedAt` | `Date`                  | ISO-8601 string    | Managed automatically via Mongoose `timestamps: true`                                                                                                                        |

---

## 3. Indexing Strategy

| Index Definition                                                     | Purpose                                                                                                                                                                                           |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ ownerId: 1, environment: 1, normalizedName: 1 }` (`unique: true`) | Enforces case-insensitive unique resource names per `(ownerId, environment)` while allowing reuse across environments or users; serves `ownerId` and `ownerId + environment` left-prefix queries. |
| `{ ownerId: 1, createdAt: -1, _id: -1 }`                             | Accelerates default paginated listing sorted newest-first with deterministic `_id` tie-breaking.                                                                                                  |
| `{ ownerId: 1, status: 1 }`                                          | Supports status filtering and health breakdowns.                                                                                                                                                  |
| `{ ownerId: 1, provider: 1 }`                                        | Supports cloud provider filtering.                                                                                                                                                                |

---

## 4. Monetary Representation

API inputs and responses consistently use a two-decimal USD string field named **`monthlyCostUsd`** (for example, `"45.99"`). `parseUsdToCents()` parses the integer and fractional digits directly without `parseFloat`, eliminating binary floating-point rounding bugs (`45.99 * 100`). All persistence and analytics totals (`monthlyCostUsd`, `annualCostUsd = totalCents * 12`) operate in integer cents and format outputs via `formatCentsToUsd()`.

---

## 5. API Endpoint Reference

All state-changing requests (`POST`, `PATCH`, `DELETE`) require `Origin` matching `CLIENT_URL` (when sent by browsers) and `X-Requested-With: XMLHttpRequest`. `POST` and `PATCH` also require `Content-Type: application/json`.

| Method & Path                  | Purpose                                    | Success Status |
| ------------------------------ | ------------------------------------------ | -------------- |
| `POST /api/v1/resources`       | Register a new resource                    | `201 Created`  |
| `GET /api/v1/resources`        | List paginated, filtered, sorted resources | `200 OK`       |
| `GET /api/v1/resources/stats`  | Aggregated inventory health & cost stats   | `200 OK`       |
| `GET /api/v1/resources/:id`    | Retrieve a single owned resource           | `200 OK`       |
| `PATCH /api/v1/resources/:id`  | Partially update an owned resource         | `200 OK`       |
| `DELETE /api/v1/resources/:id` | Delete an owned resource                   | `200 OK`       |

### 5.1 Create Resource (`POST /api/v1/resources`)

**Request:**

```json
{
  "name": "payment-api",
  "provider": "AWS",
  "type": "EC2",
  "environment": "PRODUCTION",
  "region": "ap-south-1",
  "status": "HEALTHY",
  "monthlyCostUsd": "45.00",
  "description": "Payment processing backend",
  "tags": ["payment", "backend"],
  "metadata": {
    "instanceType": "t3.medium",
    "operatingSystem": "Ubuntu"
  }
}
```

**Response (`201 Created`):**

```json
{
  "success": true,
  "message": "Resource created successfully",
  "data": {
    "resource": {
      "id": "65f1a2b3c4d5e6f7a8b9c0d1",
      "name": "payment-api",
      "provider": "AWS",
      "type": "EC2",
      "environment": "PRODUCTION",
      "region": "ap-south-1",
      "status": "HEALTHY",
      "monthlyCostUsd": "45.00",
      "description": "Payment processing backend",
      "tags": ["payment", "backend"],
      "metadata": {
        "instanceType": "t3.medium",
        "operatingSystem": "Ubuntu"
      },
      "createdAt": "2026-12-17T12:00:00.000Z",
      "updatedAt": "2026-12-17T12:00:00.000Z"
    }
  },
  "timestamp": "2026-12-17T12:00:00.000Z"
}
```

### 5.2 Search, Filtering, Sorting & Pagination (`GET /api/v1/resources`)

Supported query parameters (validated via strict `resourceQuerySchema`):

- `page` (default `1`, min `1`, max `10000`)
- `limit` (default `10`, min `1`, max `100`)
- `search` (case-insensitive escaped regex against `name`, `region`, and `tags`; max 100 chars)
- `provider`, `type`, `environment`, `status` (exact enum filters)
- `sortBy` (`createdAt`, `updatedAt`, `name`, `monthlyCostUsd`, `status`, `environment`, `provider`; default `createdAt`)
- `sortOrder` (`asc` | `desc`; default `desc`) with deterministic `_id` tie-breaker

### 5.3 Analytics (`GET /api/v1/resources/stats`)

Runs a `$match` (`ownerId: new ObjectId(ownerId)`) followed by a single `$facet` aggregation pipeline computing:

- Status counts (`totalResources`, `healthyResources`, `warningResources`, `criticalResources`, `unknownResources`)
- `healthPercentage`: `totalResources === 0 ? 0 : Math.round((healthyResources / totalResources) * 10000) / 100`
- Integer-cent `monthlyCostUsd` and `annualCostUsd` (`monthlyCents * 12`)
- Distributions: `byProvider`, `byEnvironment`, and `byType`

---

## 6. Ownership Enforcement & Security

- Client-supplied `ownerId` or internal MongoDB fields are rejected (`400 VALIDATION_ERROR`).
- Single-resource reads, updates, and deletes use `buildOwnedResourceFilter(resourceId, ownerId)` and return `404 RESOURCE_NOT_FOUND` for both missing records and records owned by other users.
- List queries use `buildOwnedScopeFilter(ownerId, extraFilter)` and aggregations start with `$match: { ownerId: new mongoose.Types.ObjectId(ownerId) }`.

---

## 7. Known Limitations & Future Integration

- **Dependency & incident lifecycle:** Deleting a resource via `DELETE /api/v1/resources/:id` currently removes the document directly. Dependency-edge cleanup/protection and incident history retention rules will be introduced when the dependency graph and incident management modules are implemented.
- **Manual inventory only:** Live cloud-provider discovery, billing sync, and automated telemetry polling are out of scope for this milestone.
- **Next integration:** Upcoming dependency-mapping services will reference `Resource._id` (scoped by `ownerId`) as graph nodes for BFS failure-impact and root-cause analysis.
