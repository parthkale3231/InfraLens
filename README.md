# InfraLens

**Infrastructure visibility, dependency intelligence, and incident investigation in one workspace.**

[![Node.js](<https://img.shields.io/badge/Node.js-24%20(\>=22.14)-339933?logo=nodedotjs&logoColor=white>)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![MongoDB](https://img.shields.io/badge/MongoDB-8.0%20%2F%20Mongoose%209-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Docker](https://img.shields.io/badge/Docker-Compose%20%2B%20Nginx-2496ED?logo=docker&logoColor=white)](Dockerfile)
[![InfraLens CI](https://github.com/parthkale3231/InfraLens/actions/workflows/ci.yml/badge.svg)](https://github.com/parthkale3231/InfraLens/actions/workflows/ci.yml)
[![InfraLens Docker Pipeline](https://github.com/parthkale3231/InfraLens/actions/workflows/docker.yml/badge.svg)](https://github.com/parthkale3231/InfraLens/actions/workflows/docker.yml)

InfraLens is a full-stack MERN operations console for cloud and on-premises infrastructure inventory management, directed dependency topology mapping, breadth-first failure impact analysis, incident lifecycle tracking, deterministic root-cause candidate analysis (**RootLens**), non-destructive failure simulations, and optional read-only AWS integration.

---

## Table of Contents

- [Project Overview](#project-overview)
- [Problem Statement](#problem-statement)
- [Key Features](#key-features)
- [Application Workflow](#application-workflow)
- [Technology Stack](#technology-stack)
- [System Architecture](#system-architecture)
- [Database Design](#database-design)
- [Core Engineering Algorithms](#core-engineering-algorithms)
- [Project Structure](#project-structure)
- [Getting Started — Docker](#getting-started--docker)
- [Getting Started — Local Development](#getting-started--local-development)
- [Environment Configuration](#environment-configuration)
- [AWS Cloud Integration](#aws-cloud-integration)
- [API Documentation](#api-documentation)
- [Security Architecture](#security-architecture)
- [Testing and Quality Assurance](#testing-and-quality-assurance)
- [Application Preview](#application-preview)
- [Known Limitations](#known-limitations)
- [Future Improvements](#future-improvements)
- [AI-Assisted Development](#ai-assisted-development)
- [Author](#author)

---

## Project Overview

InfraLens gives platform engineers, SREs, and full-stack operators a single owner-isolated workspace to model cloud/on-premises infrastructure and trace how component failures propagate across dependent services:

- **Who it serves:** Cloud engineers, DevOps practitioners, and SREs managing multi-tier services who need clear dependency maps, auditable incident workflows, and deterministic triage guidance.
- **How dependency intelligence powers investigation:** Recording directed dependencies (`A -> B` means resource `A` depends on `B`) lets InfraLens compute upstream blast radius via **Reverse BFS** when a database degrades and trace downward root-cause hypotheses via **Forward BFS** (**RootLens**) when an edge service starts failing.
- **With or without AWS:** All core capabilities—authentication, manual inventory management, dependency topology, blast-radius analysis, incident lifecycle management, RootLens analysis, and failure simulation—operate completely offline with zero AWS credentials or API calls. When explicitly enabled, delegated read-only AWS `STS:AssumeRole` integration adds EC2/RDS/S3 discovery & sync, Cost Explorer expenditure analytics, and CloudWatch monitoring evidence.

<p align="center">
  <img src="docs/screenshots/02-dashboard-dark.png" alt="InfraLens Operations Overview dashboard showing resource health KPIs, active P1 incident count, manual MTTR, manual cost estimates, and cached AWS Cost Explorer summary" width="100%" />
</p>
<p align="center">
  <em><strong>Operations Dashboard:</strong> Real-time API health strip, inventory status counts, CloudWatch monitoring coverage, manual MTTR separation, and cached AWS expenditure overview. (<a href="#application-preview">Full screenshot gallery</a>)</em>
</p>

---

## Problem Statement

| Operational Challenge                             | How InfraLens Addresses It                                                                                                                                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Fragmented resource inventories**               | Unified inventory combining manual resources (AWS, Azure, GCP, On-Premises, Other) and selectively imported AWS assets (`MANUAL` vs `CLOUD_IMPORT` tracking, filtering, and integer-cent cost allocations).  |
| **Limited visibility into service relationships** | Interactive DAG topology canvas (`React Flow` + `Dagre`) enforcing acyclic same-environment dependency links (`A -> B`) and visual node inspection.                                                          |
| **Difficulty predicting failure impact**          | On-demand Reverse-BFS traversal (`O(V + E)`) computing direct (`distance: 1`) and indirect (`distance >= 2`) downstream blast radius plus visual impact highlighting.                                        |
| **Time-consuming incident investigation**         | Structured `OPEN -> INVESTIGATING -> MITIGATED -> RESOLVED` lifecycle (`INC-XXXX` counters), immutable creation blast-radius snapshots, append-only timelines, and deterministic RootLens candidate ranking. |
| **Unsafe production failure experiments**         | Non-destructive simulation engine using an application-level overlay on embedded `SIMULATION` incidents without mutating authoritative recorded health statuses or stopping real infrastructure.             |
| **Disconnected operational and cost data**        | Strict accounting separation between per-resource manual monthly allocations, cached AWS Cost Explorer account spend, CloudWatch observed metrics, and simulated overlays.                                   |

---

## Key Features

| Capability                               | Summary                                                                                                                                                                                  | Detailed Guide                                                                                     |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **Authentication & Workspace Isolation** | `Argon2id` password hashing, `HS256` JWT in `HttpOnly` cookies, `tokenVersion` revocation, CSRF origin/header guards, and strict per-`ownerId` DB scoping.                               | [Authentication](docs/AUTHENTICATION.md), [Authorization](docs/AUTHORIZATION.md)                   |
| **Operations Dashboard**                 | Real-time API health strip, inventory status & monitoring coverage KPIs, manual-only MTTR/incident counts, active simulation warning banner, and Recharts distributions.                 | [Frontend Dashboard](docs/FRONTEND_DASHBOARD.md)                                                   |
| **Infrastructure Inventory**             | Paginated, sortable, searchable resource catalog across 15 resource types, 5 providers, and 4 environments with exact USD cent handling and dependency delete guards.                    | [Infrastructure](docs/INFRASTRUCTURE.md)                                                           |
| **Directed Dependency Topology**         | Interactive DAG editor supporting drag-to-connect, cycle detection, auto-layout (`LR`/`TB`), `Fit View`, `Fit Impact`, and edge deletion confirmation.                                   | [Dependencies](docs/DEPENDENCIES.md), [Frontend Topology](docs/FRONTEND_TOPOLOGY.md)               |
| **Blast-Radius Analysis**                | Reverse-BFS failure propagation calculating affected dependents, hop distance, and `DIRECT` vs `INDIRECT` impact summary.                                                                | [Dependencies](docs/DEPENDENCIES.md)                                                               |
| **Incident Lifecycle Management**        | Atomic `INC-XXXX` numbering, frozen creation `impactSnapshot`, guarded status transitions + reopening, and 200-event timeline with reserved lifecycle slots.                             | [Incidents](docs/INCIDENTS.md), [Frontend Incidents](docs/FRONTEND_INCIDENTS.md)                   |
| **RootLens Candidate Analysis**          | Deterministic forward-BFS rule engine ranking `CRITICAL`/`WARNING` dependencies, reconstructing shortest paths, noting `UNKNOWN` evidence gaps, and surfacing typed runbook checks.      | [Root Cause Analysis](docs/ROOT_CAUSE_ANALYSIS.md), [Frontend RootLens](docs/FRONTEND_ROOTLENS.md) |
| **Non-Destructive Failure Simulation**   | One-active-per-owner failure drills (`FAILED` / `IMPACTED` / `UNAFFECTED` overlay), simulation-aware RootLens evidence, and recovery keeping correlated incidents open for resolution.   | [Simulations](docs/SIMULATIONS.md), [Frontend Simulations](docs/FRONTEND_SIMULATIONS.md)           |
| **AWS Account Integration**              | Disabled-by-default delegated `STS:AssumeRole` onboarding with server-generated `ExternalId` 2-probe trust verification and role/account/region allowlists.                              | [AWS Integration](docs/AWS_INTEGRATION.md)                                                         |
| **Selective Cloud Resource Import**      | Paginated EC2, RDS, and S3 discovery backed by TTL-expiring `DiscoveryPreview` tokens preventing client-forged metadata imports.                                                         | [AWS Integration](docs/AWS_INTEGRATION.md)                                                         |
| **AWS Synchronization**                  | Non-destructive metadata sync preserving manual health, descriptions, costs, dependencies, and incidents while flagging absent assets `STALE` on complete runs.                          | [AWS Integration](docs/AWS_INTEGRATION.md)                                                         |
| **Cost Explorer Analytics**              | Manual-refresh `DAILY` `UnblendedCost` grouped by `SERVICE`, `10^-8` `BigInt` precision, UTC comparable-period clamping, `LINKED_ACCOUNT` scoping, and daily request budgets.            | [AWS Cost Analytics](docs/AWS_COST_ANALYTICS.md)                                                   |
| **CloudWatch Monitoring**                | Manual-refresh EC2, RDS, and daily S3 capacity telemetry (`BucketSizeBytes`/`NumberOfObjects`) evaluated across sustained 5-minute intervals without conflating S3 capacity with health. | [AWS Monitoring](docs/AWS_MONITORING.md)                                                           |
| **Responsive Interface & Themes**        | Desktop collapsible sidebar + mobile Radix drawer, mobile card tables, accessible semantic controls, zero-flash Dark default and Light theme switcher.                                   | [Frontend Architecture](docs/FRONTEND_ARCHITECTURE.md)                                             |
| **Docker Deployment & CI**               | Multi-stage non-root Dockerfile (`web`, `api`, `mongo`), internal bridge isolation, least-privilege Mongo app user, health checks, and CI smoke/persistence workflows.                   | [Docker](docs/DOCKER.md), [Deployment](docs/DEPLOYMENT.md)                                         |

---

## Application Workflow

Consider a `PRODUCTION` checkout dependency chain (`A -> B` means `A` depends on `B`):

```text
Edge Gateway  -->  Checkout Service  -->  Payments Service  -->  Orders Database
```

1. **Modeling & Topology:** An operator registers all four resources under `PRODUCTION` and maps directed dependencies (`edge-gateway -> checkout-service -> payments-service -> orders-db-primary`). Cross-environment links and circular graphs are rejected cleanly.
2. **Blast-Radius Preview:** Selecting `orders-db-primary` in `/topology` runs Reverse BFS and highlights `payments-service` (`distance: 1`, `DIRECT`), `checkout-service` (`distance: 2`, `INDIRECT`), and `edge-gateway` (`distance: 3`, `INDIRECT`).
3. **Real Incident vs. Simulation:**
   - **Real Incident (`/incidents`):** When `orders-db-primary` degrades to `CRITICAL`, the operator reports a `P1` incident (`INC-0001`). InfraLens freezes `originResourceSnapshot` and the 3-service `impactSnapshot`, then guides triage through `OPEN -> INVESTIGATING` (with timeline notes) -> **RootLens** (`/root-cause?mode=incident&incidentId=...` on `edge-gateway` identifying `orders-db-primary` via shortest path `edge-gateway -> checkout-service -> payments-service -> orders-db-primary`) -> `MITIGATED` -> `RESOLVED` (with `resolutionSummary`), contributing to **Manual MTTR**.
   - **Practice Simulation (`/simulations`):** Starting a failure simulation on `orders-db-primary` creates an `ACTIVE` `SIMULATION`-sourced incident without changing `orders-db-primary`'s recorded DB health. `Overview`, `Resources`, and `Topology` show a non-destructive `FAILED`/`IMPACTED` overlay banner, **Simulated RootLens** isolates `SIMULATED_FAILURE` evidence, **Recover Simulation** clears the overlay (`RECOVERED`) while leaving the correlated drill incident open for explicit resolution, and **Manual MTTR** remains completely unpolluted.

---

## Technology Stack

<details open>
<summary><strong>Frontend, Backend, Database, Cloud, Testing & DevOps Stack</strong></summary>

### Frontend (`@infralens/client`)

| Technology                              | Version                | Purpose                                                                     |
| --------------------------------------- | ---------------------- | --------------------------------------------------------------------------- |
| React & React DOM                       | `^19.3.1`              | Component UI runtime                                                        |
| TypeScript                              | `~6.0.3`               | Strict static typing (separate app/node/test tsconfigs)                     |
| Vite (`@vitejs/plugin-react`)           | `^8.4.3`               | Dev proxy & production Rolldown chunk bundling                              |
| Tailwind CSS (`@tailwindcss/vite`)      | `^4.3.5`               | Semantic design tokens (`tokens.css`) & responsive layout                   |
| React Router (`react-router-dom`)       | `^7.18.8`              | Lazy route loading, guest/protected route guards, URL-synced filters        |
| TanStack Query                          | `^5.108.8`             | Server-state caching with user-scoped `queryKeys` & session cache isolation |
| React Hook Form + `@hookform/resolvers` | `^7.93.0` / `^7.0.22`  | Schema-driven form validation shared with backend                           |
| `@xyflow/react` + `@dagrejs/dagre`      | `^13.1.0` / `^3.1.5`   | Interactive dependency DAG visualization & layered layout                   |
| Recharts                                | `^3.11.3`              | Operational health, inventory, Cost Explorer & CloudWatch charts            |
| Radix UI Primitives & Lucide React      | `^1.x–2.x` / `^1.94.0` | Accessible dialogs, popovers, dropdowns, tabs, tooltips, icons              |
| Sonner & Motion                         | `^2.0.8` / `^15.0.3`   | Toast notifications & reduced-motion-aware UI transitions                   |
| `@fontsource/inter` & `jetbrains-mono`  | `^5.3.x`               | Self-hosted offline typography                                              |

### Backend & Shared Contracts (`@infralens/server`, `@infralens/shared`)

| Technology                         | Version                        | Purpose                                                                        |
| ---------------------------------- | ------------------------------ | ------------------------------------------------------------------------------ |
| Node.js                            | `24` (`>=22.14.0` engine)      | ESM server runtime                                                             |
| Express.js                         | `^5.3.0`                       | REST API routing & centralized async error pipeline                            |
| TypeScript                         | `^6.0.3`                       | Strict ESM compilation across `shared/` and `server/`                          |
| Zod                                | `^4.6.7`                       | Strict runtime validation (`z.strictObject`), env validation, shared DTO types |
| Argon2 (`argon2`)                  | `^0.45.3`                      | Memory-hard Argon2id password hashing                                          |
| `jsonwebtoken` + `cookie-parser`   | `^9.0.3` / `^1.4.7`            | Explicit `HS256` JWT signing/verification & HTTP-only cookie parsing           |
| Helmet, CORS, `express-rate-limit` | `^9.0.0` / `^2.8.6` / `^8.7.6` | Security headers, origin credential CORS, auth & cloud API rate limits         |
| Pino & `pino-http`                 | `^10.4.0` / `^11.0.0`          | Structured JSON logging with secret/credential field redaction                 |

### Database

| Technology | Version                   | Purpose                                                                 |
| ---------- | ------------------------- | ----------------------------------------------------------------------- |
| MongoDB    | `8.0.40` (Docker) / Atlas | Document store for users, resources, DAG edges, incidents, cloud caches |
| Mongoose   | `^9.13.6`                 | Schema constraints, compound/partial/TTL indexes, `$facet` aggregations |

### Cloud Integration (Optional Read-Only AWS)

| Package                                          | Version     | Purpose                                                                           |
| ------------------------------------------------ | ----------- | --------------------------------------------------------------------------------- |
| `@aws-sdk/client-sts`                            | `^3.1193.0` | `AssumeRole` with `ExternalId`, session policy & `GetCallerIdentity` verification |
| `@aws-sdk/client-ec2`, `client-rds`, `client-s3` | `^3.1193.0` | Read-only EC2 instance, RDS DB instance & S3 bucket discovery                     |
| `@aws-sdk/client-cost-explorer`                  | `^3.1194.0` | Paginated `DAILY` `UnblendedCost` queries (`LINKED_ACCOUNT` scoped)               |
| `@aws-sdk/client-cloudwatch`                     | `^3.1194.0` | `GetMetricData` telemetry retrieval for EC2, RDS, and daily S3 capacity           |

### Testing, Code Quality & DevOps

| Tool                                 | Version                                      | Purpose                                                                        |
| ------------------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------ |
| Vitest                               | `^5.1.2`                                     | Server unit/integration & client jsdom component test runner                   |
| Supertest & `mongodb-memory-server`  | `^7.3.2` / `^12.0.0`                         | Isolated HTTP API & real ephemeral `mongod` integration suites                 |
| React Testing Library & `user-event` | `^16.3.3` / `^14.6.15`                       | User-centric frontend accessibility & workflow assertions                      |
| Standalone Chromium CDP Runners      | `e2e/`                                       | End-to-end Golden Scenario & mocked-AWS browser test suites                    |
| ESLint & Prettier                    | `^10.17.0` / `^3.10.3`                       | Cross-workspace linting & consistent formatting                                |
| Docker, Compose & Nginx              | `node:24-bookworm-slim`, `nginx:1.30-alpine` | Multi-stage builds, non-root containers, SPA serving & reverse proxy           |
| GitHub Actions                       | `ci.yml`, `docker.yml`                       | Automated typecheck/lint/format/test/build & container persistence smoke tests |

</details>

---

## System Architecture

```mermaid
flowchart LR
    Browser["Browser Client<br/>(Dark/Light UI)"] -->|"HTTP/HTTPS"| WebProxy["Nginx Reverse Proxy / Vite Dev Proxy<br/>(Static SPA + /api/* Proxy)"]
    WebProxy -->|"/api/v1/*"| Express["Express 5 REST API<br/>(Helmet, CORS, Pino HTTP, Cookie Parser)"]
    Express --> Guards["Security & Validation<br/>(requireAuth JWT, csrfProtection, Zod strictObject, Rate Limiters)"]
    Guards --> Services["Domain & Operations Services<br/>(Resource, Dependency DAG, Incident Lifecycle, RootLens, Simulation, Health)"]
    Services <-->|"Mongoose 9<br/>Owner-Scoped Queries"| MongoDB[("MongoDB 8.0 / Atlas<br/>infralens_prod / dev")]

    Services -->|"Optional (AWS_INTEGRATION_ENABLED=true)"| AwsAdapter["AWS Read-Only Adapter<br/>(awsCredentials, cloudSync, cloudCost, cloudMonitoring)"]
    AwsAdapter -->|"AssumeRole + ExternalId<br/>+ Inline Session Policy"| STS["AWS STS"]
    STS -->|"Short-Lived Credentials"| AwsRead["AWS Read-Only APIs<br/>(EC2, RDS, S3, Cost Explorer, CloudWatch)"]
```

- **Local Development:** Vite serves React on `:5173` and proxies `/api/*` directly to Express on `:5000`.
- **Docker Production Stack:** `web` (Nginx `1.30-alpine`, UID `101`) is the only host-bound service (`127.0.0.1:8080`), serving immutable `/assets/*` bundles and proxying `/api/*` over the internal `infralens_net` bridge network to `api` (Node.js `24-bookworm-slim`, UID `1001`) and `mongo` (`mongo:8.0.40`).
- **AWS Boundary:** When `AWS_INTEGRATION_ENABLED=false` (default), zero AWS SDK requests execute; core inventory, topology, incidents, RootLens, and simulations function uninterrupted.

---

## Database Design

```mermaid
erDiagram
    User ||--o{ Resource : "owns (ownerId)"
    User ||--o{ Dependency : "owns (ownerId)"
    User ||--o{ Counter : "sequences (ownerId, scope)"
    User ||--o{ Incident : "owns (ownerId)"
    User ||--o{ CloudConnection : "configures (ownerId)"
    User ||--o{ DiscoveryPreview : "owns (TTL expiresAt)"
    User ||--o{ CloudCostSnapshot : "caches (ownerId)"
    User ||--o{ CloudMetricSnapshot : "caches (ownerId)"
    User ||--o{ CloudApiBudget : "tracks daily quota"

    Resource ||--o{ Dependency : "sourceResourceId -> targetResourceId"
    Resource ||--o{ Incident : "originResourceId (snapshot preserved)"
    Resource ||--o{ CloudMetricSnapshot : "resourceId (unique per owner)"

    CloudConnection ||--o{ Resource : "cloudConnectionId (CLOUD_IMPORT)"
    CloudConnection ||--o{ DiscoveryPreview : "cloudConnectionId"
    CloudConnection ||--o{ CloudCostSnapshot : "cloudConnectionId"
    CloudConnection ||--o{ CloudMetricSnapshot : "cloudConnectionId"
    CloudConnection ||--o{ CloudApiBudget : "cloudConnectionId"

    Incident ||--o| IncidentSimulation : "embedded simulation subdocument (source=SIMULATION)"
```

### Schema & Indexing Highlights

- **Strict Ownership Boundaries:** Every collection apart from `User` stores an immutable `ownerId` (`ObjectId` ref `User`), populated solely from `req.user` and included as the leading field in compound indexes.
- **Directed Dependency Edges:** Stored in a dedicated `Dependency` collection (`{ ownerId, sourceResourceId, targetResourceId }` unique compound index + `{ ownerId, targetResourceId, sourceResourceId }` reverse index) rather than embedded arrays on `Resource`.
- **Manual vs. Cloud-Imported Resource Uniqueness:** `ResourceModel` uses two **partial unique indexes**:
  - `resource_manual_unique_name`: `{ ownerId: 1, environment: 1, normalizedName: 1 }` scoped to `source: "MANUAL"`.
  - `resource_cloud_import_unique_identity`: `{ ownerId: 1, provider: 1, cloudAccountId: 1, cloudScope: 1, type: 1, externalResourceId: 1 }` scoped to `source: "CLOUD_IMPORT"`.
- **Immutable Incident Snapshots & Embedded Simulation:** `IncidentModel` captures frozen `originResourceSnapshot` and BFS `impactSnapshot` at creation so later graph edits or resource deletions never rewrite historical blast radius. Failure simulations embed as `Incident.simulation` (`source: "SIMULATION"`), enforcing at most one active simulation per user via partial unique index `unique_active_simulation_per_owner` (`{ ownerId: 1 }`, `partialFilterExpression: { "simulation.status": "ACTIVE" }`).
- **TTL Temporary Records:** `DiscoveryPreviewModel` sets `{ expiresAt: 1 }` with `{ expireAfterSeconds: 0 }` so ephemeral preview tokens expire automatically (`DISCOVERY_PREVIEW_TTL_MINUTES`).

---

## Core Engineering Algorithms

### Example Dependency Graph (`A -> B` means `A` depends on `B`)

```mermaid
flowchart LR
    GW["Edge Gateway<br/>(HEALTHY)"] --> CO["Checkout Service<br/>(WARNING)"]
    CO --> PAY["Payments Service<br/>(WARNING)"]
    CO --> CACHE["Redis Cache<br/>(HEALTHY)"]
    PAY --> ODB["Orders Database<br/>(CRITICAL)"]
```

| Algorithm / Component                                                                                                             | Direction & Semantics                                                               | Complexity                                                                                                               | Key Guarantees                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cycle Prevention** ([dependencyGraph.ts](file:///C:/Projects/InfraLens/server/src/utils/dependencyGraph.ts))                    | **Forward BFS** from `proposedTargetId` checking reachability to `proposedSourceId` | **`O(V + E)`** time, **`O(V + E)`** space                                                                                | Self-loop guard (`400 SELF_DEPENDENCY`), cycle rejection (`409 CIRCULAR_DEPENDENCY`), post-insert `hasCycleThroughNode()` verification + compensating rollback inside `withOwnerLock`.                           |
| **Failure Impact Analysis** ([dependencyGraph.ts](file:///C:/Projects/InfraLens/server/src/utils/dependencyGraph.ts))             | **Reverse BFS** (`target -> sources`) from failing origin                           | **`O(V + E)`** traversal + **`O(A log A)`** sort (`A` = affected nodes); **`O(V + E)`** space                            | Indexed queue (`head++`), marks `visited` on enqueue for exact minimum hop distance, excludes origin, safely terminates on cycles/diamonds without recursion stack overflow.                                     |
| **RootLens Candidate Discovery** ([rootCauseAnalysis.ts](file:///C:/Projects/InfraLens/server/src/utils/rootCauseAnalysis.ts))    | **Forward BFS** (`source -> targets`) across same-environment edges                 | **`O(V + E)`** traversal (+ neighbor sorting per visited node & **`O(K * depth)`** path reconstruction for top `K <= 5`) | Traverses _through_ `HEALTHY`/`UNKNOWN` nodes so deeper `CRITICAL`/`WARNING` dependencies remain discoverable; records predecessor pointers instead of copying path arrays per queue entry.                      |
| **Deterministic Candidate Ranking** ([rootCauseAnalysis.ts](file:///C:/Projects/InfraLens/server/src/utils/rootCauseAnalysis.ts)) | Rule-based sort over `CRITICAL`/`WARNING` reachable dependencies                    | **`O(C log C)`** (`C` = unhealthy candidates)                                                                            | 1) Severity (`CRITICAL` > `WARNING`), 2) Hop distance ascending, 3) Case-insensitive resource `name`, 4) Canonical `id`. **RootLens uses deterministic rules only—never ML, LLMs, or fabricated probabilities.** |
| **Simulation Overlay Calculation** ([simulationOverlay.ts](file:///C:/Projects/InfraLens/server/src/utils/simulationOverlay.ts))  | Joins frozen `impactSnapshot` with live `Resource` list                             | **`O(N log N)`** (`N` = owner resources, map lookup + deterministic state/distance/name sort)                            | Target = `FAILED` (`CRITICAL`, distance `0`); snapshot dependents = `IMPACTED` (`WARNING`, never downgrading existing `CRITICAL`); others = `UNAFFECTED` (`recordedStatus`).                                     |

---

## Project Structure

```text
InfraLens/
├── client/                  # React 19 + TypeScript SPA (pages, components, TanStack Query, tests)
├── server/                  # Express 5 ESM REST API (routes, controllers, services, models, AWS adapter, tests)
├── shared/                  # @infralens/shared Zod strict schemas, enums, ID normalization & USD cent helpers
├── e2e/                     # Standalone headless Chromium CDP E2E & mocked-AWS E2E verification runners
├── docker/                  # Mongo least-privilege init script, Nginx reverse proxy config, env/smoke scripts
├── docs/                    # Architecture, API, frontend, AWS, Docker, deployment, demo & testing guides
├── .github/workflows/       # GitHub Actions CI (ci.yml) and Docker persistence smoke pipeline (docker.yml)
├── Dockerfile               # Multi-stage non-root build (api-runtime UID 1001, web-runtime Nginx UID 101)
├── compose.yaml             # Self-contained local 3-container stack (web, api, mongo)
├── compose.external.yaml    # External MongoDB / Atlas container stack (web, api)
├── .env.docker.example      # Safe Docker environment template
└── package.json             # npm workspaces root scripts (verify, dev, build, test, test:e2e, format)
```

---

## Getting Started — Docker

The fastest way to run the complete InfraLens stack (`Nginx` + `Express API` + `MongoDB 8.0.40`) without installing MongoDB locally:

### Prerequisites

- Docker Desktop (Windows 11 WSL 2 or macOS) or Docker Engine + Docker Compose v2 plugin (Linux)
- Git

### 1. Clone & Generate Private Docker Environment

```bash
git clone https://github.com/parthkale3231/InfraLens.git
cd InfraLens
```

Generate a Git-ignored `.env.docker` file with cryptographically random secrets (`JWT_SECRET`, MongoDB root password, and least-privilege app database user password):

- **Windows (PowerShell):**

  ```powershell
  .\docker\scripts\setup-local-env.ps1
  ```

- **Linux / macOS (Bash):**

  ```bash
  ./docker/scripts/setup-local-env.sh
  ```

_(Pass `-WebPort 8082` on PowerShell or `--port=8082` on Bash if port `8080` is already in use.)_

### 2. Build & Start Containers

```bash
docker compose --env-file .env.docker build
docker compose --env-file .env.docker up -d
docker compose --env-file .env.docker ps
```

### 3. Access & Verify

- **Web Console:** `http://127.0.0.1:8080`
- **Nginx Health:** `http://127.0.0.1:8080/nginx-health`
- **API Readiness (checks MongoDB):** `http://127.0.0.1:8080/api/v1/health/ready`
- **Logs:** `docker compose --env-file .env.docker logs --tail=100 api` (or `web`, `mongo`)

### 4. Safe Shutdown (Preserving Database Persistence)

```bash
docker compose --env-file .env.docker down
```

Data persists across container restarts and `down`/`up -d` cycles inside the named `infralens_mongo_data` Docker volume. Avoid `-v` unless you intentionally wish to wipe the local database volume. For MongoDB Atlas production deployment (`compose.external.yaml`), see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and [docs/DOCKER.md](docs/DOCKER.md).

---

## Getting Started — Local Development

### Prerequisites

- **Node.js `24`** (`engines.node >= 22.14.0`) and **npm `>= 10.0.0`**
- Reachable **MongoDB** instance (local `mongod` or MongoDB Atlas URI for dev runtime; automated tests use `mongodb-memory-server` and require no external DB)

### Setup & Startup

```bash
git clone https://github.com/parthkale3231/InfraLens.git
cd InfraLens
npm ci
```

Create `server/.env` from `server/.env.example`, configure `MONGODB_URI`, `MONGODB_DB_NAME`, and generate a random `JWT_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Start the shared schema watcher, Express API, and Vite React frontend concurrently:

```bash
npm run dev
```

| Service                | Local Dev URL                                                  |
| ---------------------- | -------------------------------------------------------------- |
| Frontend (Vite React)  | `http://localhost:5173`                                        |
| Backend API            | `http://localhost:5000`                                        |
| API Health & Readiness | `http://localhost:5000/api/v1/health` · `/api/v1/health/ready` |

<details>
<summary><strong>Workspace-Specific Development & Verification Commands</strong></summary>

| Command                                     | Purpose                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------- |
| `npm run dev`                               | Build `@infralens/shared` and watch `client`, `server`, and `shared`      |
| `npm run dev:client` / `npm run dev:server` | Start only frontend or backend workspace                                  |
| `npm run build`                             | Compile `shared`, `server`, and `client` production bundles               |
| `npm run typecheck`                         | Type-check all workspaces (`app`, `node`, `test` tsconfigs)               |
| `npm run lint`                              | Run ESLint across all 3 workspaces                                        |
| `npm run format:check` / `npm run format`   | Verify or apply Prettier formatting                                       |
| `npm test`                                  | Run Vitest suites (`server` then `client`)                                |
| `npm run test:e2e`                          | Run Chromium Golden Scenario E2E against isolated `MongoMemoryServer`     |
| `npm run test:e2e:aws`                      | Run Chromium mocked-AWS integration E2E                                   |
| `npm run verify`                            | Full quality gate (`typecheck`, `lint`, `format:check`, `test`, `build`)  |
| `npm run migrate:resources -w server`       | Dry-run inspect (`--apply` to execute) pre-AWS `Resource` index migration |

</details>

---

## Environment Configuration

All backend environment variables are validated at startup via Zod in [server/src/config/env.ts](file:///C:/Projects/InfraLens/server/src/config/env.ts). Never commit `.env` or `.env.docker`.

<details>
<summary><strong>Full Environment Variable Reference (Core, DB, Auth, Proxy, AWS, Docker)</strong></summary>

### Core Application & Database

| Variable              | Required | Default                 | Description                                                                      |
| --------------------- | -------- | ----------------------- | -------------------------------------------------------------------------------- |
| `NODE_ENV`            | No       | `development`           | `development`, `test`, or `production`                                           |
| `PORT`                | No       | `5000`                  | Express listening port (`1–65535`)                                               |
| `CLIENT_URL`          | No       | `http://localhost:5173` | Allowed CORS & CSRF browser origin (`http://127.0.0.1:8080` in local Docker)     |
| `LOG_LEVEL`           | No       | `info`                  | Pino level (`fatal`, `error`, `warn`, `info`, `debug`, `trace`)                  |
| `SHUTDOWN_TIMEOUT_MS` | No       | `10000`                 | Graceful HTTP drain deadline (`1000–120000`)                                     |
| `MONGODB_URI`         | **Yes**  | —                       | MongoDB connection string (`mongodb://...` or `mongodb+srv://...`)               |
| `MONGODB_DB_NAME`     | **Yes**  | —                       | Database name (e.g., `infralens_dev`, `infralens_prod`)                          |
| `DNS_SERVERS`         | No       | empty                   | Optional comma-separated DNS IPs (e.g., `1.1.1.1,8.8.8.8`) for SRV lookup issues |

### Authentication, Proxy & Cookie Settings

| Variable                      | Required | Default                              | Description                                                                         |
| ----------------------------- | -------- | ------------------------------------ | ----------------------------------------------------------------------------------- |
| `JWT_SECRET`                  | **Yes**  | —                                    | HS256 signing key (min 32 chars; generate 48+ random bytes)                         |
| `JWT_EXPIRES_IN_SECONDS`      | No       | `28800`                              | Token & cookie TTL (`60–604800`, 8h default)                                        |
| `JWT_ISSUER` / `JWT_AUDIENCE` | No       | `infralens-api` / `infralens-client` | Enforced JWT `iss` and `aud` claims                                                 |
| `AUTH_COOKIE_NAME`            | No       | `infralens_session`                  | Session cookie identifier                                                           |
| `AUTH_COOKIE_SECURE`          | No       | `true` in `production`               | Set `false` **only** for local plain-HTTP Docker testing (`http://127.0.0.1:8080`)  |
| `TRUST_PROXY`                 | No       | `false` (`1` in Docker)              | Hop count (`1–5`) or `loopback`/`linklocal`/`uniquelocal` (rejects wildcard `true`) |

### Optional AWS Discovery, Cost Explorer & CloudWatch (Disabled by Default)

| Variable                                                             | Required      | Default                | Description                                                                             |
| -------------------------------------------------------------------- | ------------- | ---------------------- | --------------------------------------------------------------------------------------- |
| `AWS_INTEGRATION_ENABLED`                                            | No            | `false`                | Master switch for AWS STS, discovery, import, and sync                                  |
| `AWS_INTEGRATION_MODE`                                               | No            | `assume_role`          | Production and enabled mode strictly require `assume_role`                              |
| `AWS_PROFILE`                                                        | No            | empty                  | Optional non-production local CLI source profile (rejected in `production`)             |
| `AWS_INTEGRATION_ALLOWED_ROLE_ARNS`                                  | When enabled* | empty                  | Comma-separated allowlisted customer IAM Role ARNs                                      |
| `AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS`                                | When enabled* | empty                  | Comma-separated allowlisted 12-digit AWS account IDs (*at least one allowlist required) |
| `AWS_INTEGRATION_DEFAULT_REGION`                                     | No            | `ap-south-1`           | Default regional STS endpoint (must belong to `AWS_INTEGRATION_ALLOWED_REGIONS`)        |
| `AWS_INTEGRATION_ALLOWED_REGIONS`                                    | No            | `ap-south-1,us-east-1` | Comma-separated allowed AWS regions                                                     |
| `AWS_INTEGRATION_SOURCE_PRINCIPAL_ARN`                               | No            | placeholder            | Principal ARN displayed in copyable IAM trust policy templates                          |
| `AWS_REQUEST_TIMEOUT_MS`                                             | No            | `8000`                 | Per-SDK call timeout (`1000–30000` ms)                                                  |
| `DISCOVERY_PREVIEW_TTL_MINUTES`                                      | No            | `15`                   | Discovery preview token lifetime (`1–60` min)                                           |
| `AWS_COST_EXPLORER_ENABLED`                                          | No            | `false`                | Enables manual `ce:GetCostAndUsage` queries                                             |
| `AWS_CLOUDWATCH_ENABLED`                                             | No            | `false`                | Enables manual `cloudwatch:GetMetricData` queries                                       |
| `AWS_COST_EXPLORER_REGION`                                           | No            | `us-east-1`            | Dedicated Cost Explorer endpoint region                                                 |
| `AWS_COST_CACHE_TTL_MINUTES` / `AWS_METRICS_CACHE_TTL_MINUTES`       | No            | `360` / `15`           | Cache freshness windows                                                                 |
| `AWS_COST_MAX_REQUESTS_PER_DAY` / `AWS_METRICS_MAX_REQUESTS_PER_DAY` | No            | `10` / `50`            | Daily UTC request budgets per connection                                                |
| `AWS_MONITORING_CPU_WARNING_PERCENT` / `CRITICAL`                    | No            | `70` / `90`            | Sustained 2-interval CPU evaluation thresholds                                          |

### Docker Compose Settings (`.env.docker.example`)

| Variable                                    | Required (Local Stack)   | Default                | Description                                             |
| ------------------------------------------- | ------------------------ | ---------------------- | ------------------------------------------------------- |
| `COMPOSE_PROJECT_NAME`                      | No                       | `infralens-deployment` | Docker Compose project namespace                        |
| `WEB_BIND_ADDRESS` / `WEB_PORT`             | No                       | `127.0.0.1` / `8080`   | Loopback host binding & Nginx port                      |
| `MONGO_INITDB_ROOT_USERNAME` / `_PASSWORD`  | **Yes** (`compose.yaml`) | —                      | Mongo root admin credentials (initialization only)      |
| `MONGO_APP_USERNAME` / `MONGO_APP_PASSWORD` | **Yes** (`compose.yaml`) | —                      | Least-privilege `readWrite` database user used by `api` |

_Frontend build/dev note:_ Optional `VITE_API_BASE_URL` overrides the default `/api/v1` base path.

</details>

---

## AWS Cloud Integration

InfraLens implements an **optional, strictly read-only** AWS integration (`AWS_INTEGRATION_ENABLED=false`, `AWS_COST_EXPLORER_ENABLED=false`, `AWS_CLOUDWATCH_ENABLED=false` by default):

- **Delegated `STS:AssumeRole` & External ID:** No AWS access keys, secret keys, or session tokens are requested from users or saved to MongoDB. Connections generate a unique server-side `ExternalId` (`infralens-<40-hex>`) and verify via two negative probes (`missing` and `incorrect` ExternalId) that the target IAM role rejects unauthorized assumption (`AccessDenied`), scoped to server `ALLOWED_ROLE_ARNS` / `ALLOWED_ACCOUNT_IDS` / `ALLOWED_REGIONS` and inline least-privilege STS session policies.
- **Supported Discovery & Sync:** Paginated `EC2` (`ec2:DescribeInstances`), `RDS` (`rds:DescribeDBInstances`), and `S3` (`s3:ListAllMyBuckets`) discovery creates short-lived server-verified `DiscoveryPreview` tokens for selective import, non-destructive `STALE` flagging when missing from complete syncs, and safe `DISCONNECTED` revocation.
- **Billing & Metric Guardrails:** `ce:GetCostAndUsage` (`~$0.01`/request) and `cloudwatch:GetMetricData` (`~$0.01`/1,000 metrics) are **never** polled automatically—refreshes require explicit UI confirmation (`confirmBillableRequest: true`) and enforce daily `CloudApiBudget` limits.
- **Strict Operational Signal Separation:**
  - **Manual cost estimates** (`Resource.monthlyCostUsd`) are kept completely separate from **account-level AWS Cost Explorer spend** (`CloudCostSnapshot`).
  - **Recorded health** (`Resource.status`), **AWS provider state** (`running`, `available`, green `Present` for discovered S3 buckets), **CloudWatch observed health** (`HEALTHY`/`WARNING`/`CRITICAL`/`UNKNOWN`/`STALE`), and **Simulation overlay** (`FAILED`/`IMPACTED`/`UNAFFECTED`) are stored and surfaced independently.
  - **S3 Capacity Honesty:** Daily S3 `BucketSizeBytes` (`StandardStorage`) and `NumberOfObjects` (`AllStorageTypes`) surface as **`Capacity Metrics Available`** with **`Health Unverified`** (`UNKNOWN`) because storage size never proves application or operational health.

Detailed guides: [AWS Integration](docs/AWS_INTEGRATION.md) · [Cost Analytics](docs/AWS_COST_ANALYTICS.md) · [CloudWatch Monitoring](docs/AWS_MONITORING.md)

---

## API Documentation

InfraLens exposes a REST JSON API under `/api/v1` returning standardized `{ success: true, message, data, timestamp }` and `{ success: false, message, code, timestamp }` envelopes (all endpoints except `/health*` and `/auth/*` require `requireAuth`; mutating routes require `Origin` + `X-Requested-With: XMLHttpRequest` + `Content-Type: application/json`). No OpenAPI/Swagger generator is used; per-module specs live in `docs/`.

<details>
<summary><strong>Implemented REST Endpoint Summary</strong></summary>

| Module                    | Endpoints                                                                                                                                                                                                                  | Reference                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Health**                | `GET /api/v1/health`, `GET /api/v1/health/live`, `GET /api/v1/health/ready`                                                                                                                                                | [Health Checks](docs/HEALTH_CHECKS.md)                                         |
| **Auth**                  | `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`                                                                                                                 | [Authentication](docs/AUTHENTICATION.md)                                       |
| **Resources & Metrics**   | `GET/POST /api/v1/resources`, `GET /api/v1/resources/stats`, `GET/PATCH/DELETE /api/v1/resources/:id`, `GET /api/v1/resources/:id/metrics`, `POST /api/v1/resources/:id/metrics/refresh`                                   | [Infrastructure](docs/INFRASTRUCTURE.md), [Monitoring](docs/AWS_MONITORING.md) |
| **Dependencies & Impact** | `GET /api/v1/resources/topology`, `POST /api/v1/resources/:id/dependencies`, `GET /api/v1/resources/:id/dependencies`, `DELETE /api/v1/resources/:id/dependencies/:dependencyId`, `GET /api/v1/resources/:id/impact`       | [Dependencies](docs/DEPENDENCIES.md)                                           |
| **Incidents**             | `GET/POST /api/v1/incidents`, `GET /api/v1/incidents/stats`, `GET /api/v1/incidents/:id`, `PATCH /api/v1/incidents/:id/status`, `POST /api/v1/incidents/:id/notes`, `GET /api/v1/incidents/:id/timeline`                   | [Incidents](docs/INCIDENTS.md)                                                 |
| **RootLens**              | `GET /api/v1/resources/:id/root-cause`, `GET /api/v1/incidents/:id/root-cause`                                                                                                                                             | [Root Cause Analysis](docs/ROOT_CAUSE_ANALYSIS.md)                             |
| **Simulations**           | `GET /api/v1/simulations/active`, `GET/POST /api/v1/simulations`, `GET /api/v1/simulations/:id`, `GET /api/v1/simulations/:id/root-cause/:resourceId`, `POST /api/v1/simulations/:id/recover`                              | [Simulations](docs/SIMULATIONS.md)                                             |
| **AWS Cloud**             | `GET/POST /api/v1/cloud/connections`, `GET/PATCH /api/v1/cloud/connections/:id`, `POST .../verify\|discover\|import\|sync\|disconnect`, `GET /costs`, `POST /costs/refresh`, `GET /monitoring`, `POST /monitoring/refresh` | [AWS Integration](docs/AWS_INTEGRATION.md)                                     |

</details>

---

## Security Architecture

- **Credential Storage & Auth:** Passwords are hashed once with memory-hard `Argon2id`; login executes a dummy hash check when an email does not exist to reduce timing side channels. JWTs lock explicitly to `HS256` with `iss`/`aud` claims in `HttpOnly`, `SameSite=Lax` cookies (`Secure` enforced in production).
- **Session Revocation & Cache Safety:** `POST /api/v1/auth/logout` atomically increments `User.tokenVersion` to invalidate sessions server-side; the React client wipes private TanStack Query caches and advances its monotonic session epoch guard.
- **CSRF & Input Validation:** Mutating endpoints enforce `Origin`/`Referer` origin matching, `X-Requested-With: XMLHttpRequest`, `application/json` content checks, `express.json({ limit: "1mb" })`, and `z.strictObject` validation rejecting unknown fields and prototype/credential metadata keys (`__proto__`, `password`, `token`, `apiKey`, etc.).
- **Owner-Scoped Queries:** Every domain lookup uses `buildOwnedResourceFilter` / `buildOwnedScopeFilter`, returning `404` on foreign or missing IDs to avoid cross-tenant existence leakage.
- **Rate Limiting & Log Redaction:** In-memory `express-rate-limit` caps `/register` & `/login` (`10` req / `15m` outside tests) and `/cloud/*` discovery/refresh calls (`20` req / `1m`), while Pino + `errorMiddleware` redact authorization headers, cookies, MongoDB URIs, and AWS credentials (`AKIA`/`ASIA`, SigV4, `SecretAccessKey`, `SessionToken`).
- **Container Hardening:** `api-runtime` (`UID 1001`) and `web-runtime` (`UID 101`) drop all Linux capabilities (`cap_drop: ALL`, `no-new-privileges:true`), Nginx publishes only loopback `127.0.0.1:8080`, and MongoDB uses a database-scoped `readWrite` app user rather than root credentials.

---

## Testing and Quality Assurance

All automated suites run completely isolated from MongoDB Atlas and live AWS APIs using `mongodb-memory-server`, jsdom, mocked AWS SDK clients, and temporary local ports:

| Suite / Pipeline                                  | Scope                                                                                                                                                                                    | Verified Result                               | Execution Context                          |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------ |
| **Backend (`npm run test -w server`)**            | Unit (`dependencyGraph`, `rootCauseAnalysis`, `simulationOverlay`, `awsIntegration`, `incidentLifecycle`, `deploymentConfig`, etc.) + Mongoose/`MongoMemoryServer` API integration tests | **37 files passed, 207 tests passed**         | Local & GitHub Actions (`ci.yml`)          |
| **Frontend (`npm run test -w client`)**           | React Testing Library component, router, session isolation, query contract & table accessibility tests                                                                                   | **20 files passed, 75 tests passed**          | Local & GitHub Actions (`ci.yml`)          |
| **Full Workspace Gate (`npm run verify`)**        | `typecheck` + `lint` + `format:check` + **282** tests + production `build`                                                                                                               | **Passed** (`exit 0`)                         | Local & GitHub Actions (`ci.yml`)          |
| **Browser Golden E2E (`npm run test:e2e`)**       | Headless Chromium CDP against built SPA + Express API + `MongoMemoryServer` (full workflow, responsive layout, tenant isolation)                                                         | **Passed (`0` console/page/5xx errors)**      | Local Chromium E2E                         |
| **Mocked AWS E2E (`npm run test:e2e:aws`)**       | Headless Chromium CDP with injected mocked `AwsClientFactory` (wizard, import, costs, monitoring, mixed source filter, stale sync, disconnect)                                           | **Passed (`0` errors)**                       | Local Chromium E2E                         |
| **Docker Smoke & Persistence (`smoke-test.mjs`)** | **21** API/Nginx/auth/CSRF/RCA/simulation checks + `docker compose restart api mongo` data persistence check                                                                             | **21/21 checks + restart persistence passed** | GitHub Actions (`docker.yml`) & Docker CLI |

See [docs/TESTING.md](docs/TESTING.md) and [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) for test configuration and Windows `MongoMemoryServer` tips.

---

## Application Preview

> **Demonstration Data Disclosure:** Application screenshots use isolated demonstration data. AWS discovery, billing and monitoring examples use mocked provider responses.

The **Operations Dashboard** (`02-dashboard-dark.png`) is featured above under [Project Overview](#project-overview). The highlighted workflows below walk through dependency mapping, blast-radius traversal, RootLens triage, non-destructive failure drills, and AWS expenditure analytics across dark and light themes.

### Service Topology (`A -> B` Directed Graph)

Interactive React Flow + Dagre workspace modeling same-environment service dependencies across `edge-gateway`, `checkout-service`, `payments-service`, `orders-db-primary`, `catalog-service`, and `session-redis`.

![InfraLens Service Topology DAG in dark theme](docs/screenshots/04-topology-dark.png)

### Failure Blast Radius (Reverse BFS)

Selecting `orders-db-primary` and enabling **Highlight Impact** traverses incoming edges (`O(V + E)`) to reveal direct (`payments-service`, 1 hop) and indirect (`checkout-service`, 2 hops; `edge-gateway`, 3 hops) failure impact without mutating recorded resource health.

![InfraLens Failure Blast Radius highlight and node inspector](docs/screenshots/05-blast-radius-dark.png)

### RootLens Analysis (Forward BFS)

Investigating `edge-gateway` traverses outgoing dependencies via Forward BFS to rank `orders-db-primary` (`CRITICAL`) as `Primary Suspect #1`, displaying the shortest dependency path, rule-based evidence, and non-destructive RDS checks.

![InfraLens RootLens Analysis identifying orders-db-primary via shortest dependency path](docs/screenshots/08-rootlens-dark.png)

### Non-Destructive Failure Simulation

Running a failure drill on `orders-db-primary` activates the workspace-wide **Simulation Overlay Active** banner (`INC-0003`) and separates recorded health (`Healthy`) from simulated overlay states (`Failed` / `Impacted`).

![InfraLens Failure Simulation overlay and live affected dependents table](docs/screenshots/09-failure-simulation-dark.png)

### AWS Cost Analytics (Cost Explorer)

Account-level AWS `UnblendedCost` expenditure (`$254.05` month-to-date vs. `$153.00` prior complete month, masked account `****9012`), UTC window indicators, daily trend chart, and service distribution kept strictly separate from manual estimates.

![InfraLens AWS Cost Analytics with daily expenditure trend and service breakdown](docs/screenshots/11-cost-analytics-dark.png)

<details>
<summary><strong>Additional Desktop Workflows (Authentication, Inventory, Incidents, Discovery &amp; Monitoring)</strong></summary>

#### Authentication & Topology Model (Dark Theme)

Cookie-backed workspace sign-in (`HttpOnly`, `SameSite=Lax`) paired with an architectural diagram of the `A -> B` directed dependency model.

![InfraLens Sign-In page in dark theme](docs/screenshots/01-login-dark.png)

#### Infrastructure Resource Inventory (Light Theme)

Unified inventory combining `Manual` `PRODUCTION` services and `AWS Import` `STAGING` assets with inline provider state (`Running`, `Available`, `Present`) and CloudWatch observation pills.

![InfraLens Infrastructure Resources table in light theme](docs/screenshots/03-resources-light.png)

#### Incident Management & Manual MTTR (Light Theme)

Severity, lifecycle status, and source filtering (`Manual KPIs` isolated from `Simulation KPIs`), tracking active `P1` (`INC-0002`) and resolved `P2` (`INC-0001`) incidents.

![InfraLens Incident Management console in light theme](docs/screenshots/06-incidents-light.png)

#### Incident Investigation & Immutable Creation Snapshot (Dark Theme)

Guarded `Open -> Investigating -> Mitigated -> Resolved` workflow on `INC-0002` with timestamps and an immutable `Impact at Incident Creation` snapshot (`3` affected resources).

![InfraLens Incident Investigation detail page showing lifecycle steps and immutable snapshot](docs/screenshots/07-incident-investigation-dark.png)

#### AWS Read-Only Discovery Preview (Light Theme)

Delegated `STS:AssumeRole` discovery (`us-east-1`) listing EC2, RDS, and S3 service checks alongside selectable preview rows prior to explicit import into `Staging`.

![InfraLens Cloud Integrations discovery preview table in light theme](docs/screenshots/10-aws-discovery-light.png)

#### CloudWatch Monitoring & Threshold Evaluation (Light Theme)

On-demand CloudWatch metrics (`CPUUtilization`, `DatabaseConnections`, `FreeStorageSpace`) showing sustained threshold evaluation for `analytics-replica-rds` while keeping S3 capacity-only telemetry separate from operational health.

![InfraLens CloudWatch Monitoring panels in light theme](docs/screenshots/12-cloudwatch-monitoring-light.png)

</details>

### Mobile Responsive Console (`390x844`)

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/13-mobile-dashboard-dark.png" alt="Mobile Operations Overview in dark theme" width="260" />
      <br />
      <sub><strong>Operations Overview</strong> (Dark)</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/14-mobile-incident-dark.png" alt="Mobile Incident Investigation in dark theme" width="260" />
      <br />
      <sub><strong>Incident Investigation</strong> (Dark)</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/15-mobile-resources-light.png" alt="Mobile Resource Inventory in light theme" width="260" />
      <br />
      <sub><strong>Resource Inventory</strong> (Light)</sub>
    </td>
  </tr>
</table>

For a guided **3–5 minute walkthrough** paired with every screenshot, see **[docs/DEMO.md](docs/DEMO.md)**.

---

## Known Limitations

- **AWS Only Live Cloud Provider:** Optional automated discovery, Cost Explorer, and CloudWatch integrations support **AWS** only; Azure and GCP resources are modeled manually and clearly badged as `Future Integration`.
- **Manual Dependency Topology:** Dependency edges (`A -> B`) are curated manually rather than auto-discovered from runtime tracing or VPC flow logs, and edges are scoped within the same `environment` (`DEVELOPMENT`, `TESTING`, `STAGING`, `PRODUCTION`).
- **Single Active Simulation per Workspace:** Enforced at the MongoDB layer (`unique_active_simulation_per_owner`) so simulation overlays remain unambiguous across the console.
- **Deterministic RootLens Boundaries:** RootLens surfaces rule-based hypotheses from recorded statuses and dependency paths—it does not establish definitive root-cause causality or run ML anomaly models.
- **AWS Telemetry & Billing Semantics:** S3 CloudWatch metrics cover daily capacity (`StandardStorage` bytes / `AllStorageTypes` objects), keeping `observedStatus` at `UNKNOWN` (`Health Unverified`); EC2/RDS metrics update only on explicit manual refresh; Cost Explorer data can lag real-time AWS usage by up to 24 hours.
- **Single-Instance Coordination:** `withOwnerLock` (`ownerLock.ts`), `activeSyncConnectionIds`, and `express-rate-limit` `MemoryStore` are in-process controls designed for single-container/single-node deployments.
- **Pre-AWS Database Index Migration:** Existing pre-AWS MongoDB collections must run `npm run migrate:resources -w server -- --apply` once before importing cloud resources cleanly.
- **Local Docker HTTP vs. Production HTTPS:** `compose.yaml` binds plain HTTP on `127.0.0.1:8080` (`AUTH_COOKIE_SECURE=false` for local testing); public deployments require external TLS termination and `AUTH_COOKIE_SECURE=true` ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)).

---

## Future Improvements

The following capabilities are potential future enhancements and are **not currently implemented**:

- **Additional Cloud Providers:** Implementing `CloudProviderAdapter` drivers for Microsoft Azure (Resource Graph / Monitor) and Google Cloud Platform (Cloud Asset Inventory / Cloud Monitoring).
- **Kubernetes Integration:** Cluster, namespace, deployment, and pod dependency ingestion.
- **Automated Dependency Discovery:** Inferring service edges from OpenTelemetry spans or AWS X-Ray / VPC metadata.
- **Alert & Notification Channels:** Outbound webhooks (Slack, PagerDuty, email) triggered on P1 incident openings or CloudWatch threshold breaches.
- **Distributed Locks & Shared Rate Limiting:** Redis-backed locks and rate-limit stores for multi-replica horizontal API scaling.
- **Multi-User Team Collaboration & RBAC:** Organization workspaces, shared incident assignments, and role-based permissions alongside password reset and MFA flows.
- **Extended Observability:** Scheduled/event-driven metric ingestion with configurable retention and multi-account cost rollups.

---

## AI-Assisted Development

Code0 (VS Code extension) was used selectively for architecture, API contract, graph algorithm, AWS security, and FinOps/monitoring reviews, alongside Antigravity for multi-step implementation, test authoring, and verification. All AI-generated suggestions were independently verified against repository source code and test runs, with inaccurate or out-of-scope recommendations explicitly rejected or deferred.

| #   | Code0 Review Activity       | Code0 Contribution                                                        | Independent Validation                                                                            | Outcome                                                                                                               |
| --- | --------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | Monorepo Architecture       | Reviewed workspace names, module type, `zod` deps, and ESLint setup       | Checked `package.json` manifests; rejected false claim on missing `.env.example`                  | Standardized `@infralens/shared` & cross-workspace linting (`773f4fd`)                                                |
| 2   | API Contract & Filtering    | Reviewed `resourcesApi`/`simulationsApi` serialization & cache keys       | Inspected callers; rejected pagination/cache rewrites; ran 12 targeted UI tests                   | Fixed `source` serialization & removed `targetResourceId` param (`4095554`)                                           |
| 3   | Graph & RootLens Algorithms | Evaluated diamond/cycle BFS, ranking precedence & simulation overlays     | Traced `A..F` graph & `resolveAnalysisStatus`; rejected status override claim; ran 20 graph tests | Confirmed `O(V + E)` traversal & ranking rules; no code change needed                                                 |
| 4   | AWS Cloud Integration       | Evaluated 6 edge-case scenarios across STS, sync, stale & partial indexes | Inspected services & ran 23 mocked-AWS / `MongoMemoryServer` integration tests                    | Retained conservative sync; deferred distributed locks ([PR #24](https://github.com/parthkale3231/InfraLens/pull/24)) |
| 5   | Cost Analytics & CloudWatch | Reviewed `BigInt` precision, null vs `$0.00`, credits & S3 capacity rules | Inspected evaluators & ran 5 UI tests + overlapping AWS suites                                    | Confirmed precision & S3 `Health Unverified` separation; no code change needed                                        |

Full activity logs, rejected suggestions, verification command outputs, and evidence screenshots are documented in **[docs/AI_DEVELOPMENT.md](docs/AI_DEVELOPMENT.md)**.

| #   | Code0 Review Activity       | Code0 Contribution                                                        | Independent Validation                                                                            | Outcome                                                                                                               |
| --- | --------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | Monorepo Architecture       | Reviewed workspace names, module type, `zod` deps, and ESLint setup       | Checked `package.json` manifests; rejected false claim on missing `.env.example`                  | Standardized `@infralens/shared` & cross-workspace linting (`773f4fd`)                                                |
| 2   | API Contract & Filtering    | Reviewed `resourcesApi`/`simulationsApi` serialization & cache keys       | Inspected callers; rejected pagination/cache rewrites; ran 12 targeted UI tests                   | Fixed `source` serialization & removed `targetResourceId` param (`4095554`)                                           |
| 3   | Graph & RootLens Algorithms | Evaluated diamond/cycle BFS, ranking precedence & simulation overlays     | Traced `A..F` graph & `resolveAnalysisStatus`; rejected status override claim; ran 20 graph tests | Confirmed `O(V + E)` traversal & ranking rules; no code change needed                                                 |
| 4   | AWS Cloud Integration       | Evaluated 6 edge-case scenarios across STS, sync, stale & partial indexes | Inspected services & ran 23 mocked-AWS / `MongoMemoryServer` integration tests                    | Retained conservative sync; deferred distributed locks ([PR #24](https://github.com/parthkale3231/InfraLens/pull/24)) |
| 5   | Cost Analytics & CloudWatch | Reviewed `BigInt` precision, null vs `$0.00`, credits & S3 capacity rules | Inspected evaluators & ran 5 UI tests + overlapping AWS suites                                    | Confirmed precision & S3 `Health Unverified` separation; no code change needed                                        |

Full activity logs, rejected suggestions, verification command outputs, and evidence screenshots are documented in **[docs/AI_DEVELOPMENT.md](docs/AI_DEVELOPMENT.md)**.

---

## Author

- **Parth Kale**
- GitHub: [https://github.com/parthkale3231](https://github.com/parthkale3231)
