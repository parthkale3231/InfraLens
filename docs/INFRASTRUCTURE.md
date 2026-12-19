# InfraLens Infrastructure Inventory Management

> **Scope & Provider Note:** InfraLens supports both **manually registered** infrastructure resources (across AWS, Azure, GCP, On-Premises, and Other) and **optional read-only AWS Cloud Import** (`CLOUD_IMPORT` via `STS:AssumeRole`). Recorded resource health (`Resource.status`) and manual cost estimates (`Resource.monthlyCostUsd`) are preserved separately from AWS discovery `providerState`, CloudWatch observed telemetry, Cost Explorer account spend, and failure simulation overlays. See [AWS Cloud Integration](AWS_INTEGRATION.md).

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

| Field                     | Storage Type             | API Representation    | Rules & Constraints                                                                                                                                                          |
| ------------------------- | ------------------------ | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ownerId`                 | `ObjectId` (ref `User`)  | Omitted from DTO      | Required, immutable, server-derived only                                                                                                                                     |
| `name`                    | `String`                 | `name`                | Required, trimmed, 2–80 chars                                                                                                                                                |
| `normalizedName`          | `String`                 | Omitted from DTO      | Internal lowercase copy for unique indexing                                                                                                                                  |
| `provider`                | `String` enum            | `provider`            | `AWS`, `AZURE`, `GCP`, `ON_PREMISES`, `OTHER`                                                                                                                                |
| `type`                    | `String` enum            | `type`                | `EC2`, `RDS`, `S3`, `LAMBDA`, `EKS`, `LOAD_BALANCER`, `VIRTUAL_MACHINE`, `DATABASE`, `REDIS`, `KUBERNETES`, `DOCKER_CONTAINER`, `API_SERVICE`, `STORAGE`, `NETWORK`, `OTHER` |
| `environment`             | `String` enum            | `environment`         | `DEVELOPMENT`, `TESTING`, `STAGING`, `PRODUCTION`                                                                                                                            |
| `region`                  | `String`                 | `region`              | Required, trimmed, 1–50 chars (e.g., `ap-south-1`, `us-east-1`, `local`)                                                                                                     |
| `status`                  | `String` enum            | `status`              | `HEALTHY`, `WARNING`, `CRITICAL`, `UNKNOWN` (default `UNKNOWN`)                                                                                                              |
| `description`             | `String` (optional)      | `description`         | Trimmed, max 500 chars                                                                                                                                                       |
| `monthlyCostCents`        | `Number` (integer)       | `monthlyCostUsd`      | Stored in integer cents (`0` to `10,000,000,000`), exposed as fixed 2-decimal string                                                                                         |
| `costEstimateSet`         | `Boolean` (optional)     | `costEstimateSet`     | Explicit flag distinguishing intentional `"0.00"` manual allocation vs unset cloud-import defaults                                                                           |
| `source`                  | `String` enum            | `source`              | `MANUAL` (default, immutable) or `CLOUD_IMPORT`                                                                                                                              |
| `cloudConnectionId`       | `ObjectId` (optional)    | `cloudConnectionId`   | Reference to `CloudConnection` for imported resources                                                                                                                        |
| `cloudAccountId`          | `String` (optional)      | Omitted from DTO      | AWS 12-digit account ID used for internal unique identity indexing                                                                                                           |
| `cloudScope`              | `String` (optional)      | Omitted from DTO      | AWS scope (`<region>` for EC2/RDS, `"global"` for S3 buckets)                                                                                                                |
| `externalResourceId`      | `String` (optional)      | `externalResourceId`  | Provider identifier (EC2 instance ID, RDS identifier, S3 bucket name)                                                                                                        |
| `externalResourceArn`     | `String` (optional)      | `externalResourceArn` | AWS resource ARN when returned by discovery                                                                                                                                  |
| `providerState`           | `String` (optional)      | `providerState`       | Cloud-reported lifecycle state (e.g., `running`, `available`, `bucket-present`)                                                                                              |
| `syncStatus`              | `String` enum (optional) | `syncStatus`          | `SYNCED`, `STALE`, or `DISCONNECTED`                                                                                                                                         |
| `lastSyncedAt`            | `Date` (optional)        | `lastSyncedAt`        | ISO-8601 timestamp of last cloud sync                                                                                                                                        |
| `tags`                    | `String[]`               | `tags`                | Max 10 tags, 1–30 chars each, case-insensitive duplicate rejection                                                                                                           |
| `metadata`                | `Mixed`                  | `metadata`            | Flat key/value map (`string \| number \| boolean`), max 20 keys; blocks `$`, `.`, `__proto__`, `constructor`, `prototype`, nested objects, and credential-like keys          |
| `createdAt` / `updatedAt` | `Date`                   | ISO-8601 string       | Managed automatically via Mongoose `timestamps: true`                                                                                                                        |

---

## 3. Indexing Strategy

| Index Definition                                                                                                                                                              | Purpose                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resource_manual_unique_name`: `{ ownerId: 1, environment: 1, normalizedName: 1 }` (`unique`, `source: "MANUAL"`)                                                             | Enforces case-insensitive unique manual resource names per `(ownerId, environment)` without colliding with cloud-imported assets.                                       |
| `resource_cloud_import_unique_identity`: `{ ownerId: 1, provider: 1, cloudAccountId: 1, cloudScope: 1, type: 1, externalResourceId: 1 }` (`unique`, `source: "CLOUD_IMPORT"`) | Prevents duplicate cloud imports for the same `(ownerId, provider, account, scope, type, externalResourceId)` while keeping `CLOUD_IMPORT` separate from manual assets. |
| `{ ownerId: 1, cloudConnectionId: 1 }`                                                                                                                                        | Supports cloud connection resource counts, sync diffs, and disconnect updates.                                                                                          |
| `{ ownerId: 1, source: 1 }`                                                                                                                                                   | Accelerates filtering by `MANUAL` vs `CLOUD_IMPORT` origin.                                                                                                             |
| `{ ownerId: 1, createdAt: -1, _id: -1 }`                                                                                                                                      | Accelerates default paginated listing sorted newest-first with deterministic `_id` tie-breaking.                                                                        |
| `{ ownerId: 1, status: 1 }`                                                                                                                                                   | Supports status filtering and health breakdowns.                                                                                                                        |
| `{ ownerId: 1, provider: 1 }`                                                                                                                                                 | Supports cloud provider filtering.                                                                                                                                      |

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
- `search` (case-insensitive escaped regex against `name`, `region`, `externalResourceId`, and `tags`; max 100 chars)
- `provider`, `type`, `environment`, `status`, `source` (`MANUAL` | `CLOUD_IMPORT`) (exact enum filters)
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

- **Dependency deletion protection:** `DELETE /api/v1/resources/:id` and environment changes via `PATCH /api/v1/resources/:id` are blocked with `409 RESOURCE_HAS_DEPENDENCIES` while incoming or outgoing dependencies exist. Deleting the target of an active failure simulation is blocked with `409 RESOURCE_IN_ACTIVE_SIMULATION`. See [Dependency Mapping & Failure Impact](DEPENDENCIES.md) and [Failure Simulation & Recovery](SIMULATIONS.md).
- **Incident history preservation:** Deleting an unlinked resource leaves historical `Incident` snapshots (`originResourceSnapshot` and `impactSnapshot`) intact and deletes associated cached `CloudMetricSnapshot` documents cleanly.
- **Provider scope:** Optional read-only cloud discovery, Cost Explorer analytics, and CloudWatch monitoring are implemented for **AWS**; Azure and GCP resources can be modeled manually via the inventory API.
