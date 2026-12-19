# InfraLens Demonstration Walkthrough & Screenshot Guide

This guide provides a reproducible **3–5 minute end-to-end demonstration script** for evaluating InfraLens locally (via Docker Compose or `npm run dev`) along with the planned screenshot gallery checklist for final portfolio presentation.

> **Important:** Core InfraLens workflows run cleanly with zero cloud credentials. Optional AWS discovery, Cost Explorer analytics, and CloudWatch monitoring can be demonstrated either in mocked E2E verification (`npm run test:e2e:aws`) or with explicit read-only IAM `STS:AssumeRole` configuration.
>
> **Demonstration Data Disclosure:** Application screenshots use isolated demonstration data. AWS discovery, billing and monitoring examples use mocked provider responses.

---

## 1. Pre-Demo Preparation

Before starting the walkthrough:

1. Start InfraLens using either [Docker Compose](DOCKER.md) (`http://127.0.0.1:8080`) or `npm run dev` (`http://localhost:5173`).
2. Confirm API readiness at `/api/v1/health/ready` (`HTTP 200`, `database: "UP"`).
3. Use a clean test workspace account so empty states, KPI transitions, and blast-radius numbers match the steps below.

---

## 2. Guided 3–5 Minute Demonstration Script

### Step 1 — Registration & Authentication (~0:30)

- **Route:** `/register` (or `/login`)
- **Action:** Create an account with a name, email, and 12+ character password (e.g., `demo-operator@example.com`).
- **What to Highlight:**
  - Server-side `Argon2id` hashing and `HS256` JWT stored in an `HttpOnly`, `SameSite=Lax` cookie—zero tokens in `localStorage`.
  - Protected routes guard private views until `/auth/me` validates the active session.

![InfraLens Sign-In screen in dark theme](screenshots/01-login-dark.png)
_Observation:_ Cookie-backed sign-in interface with theme switch and visual `A -> B` directed dependency explainer.

### Step 2 — Operations Overview & Theme Toggle (~0:30)

- **Route:** `/overview`
- **Action:** Inspect the API connectivity strip, click **Details** to show process uptime and timestamp, toggle Dark/Light theme in the top bar, and review the zero-state KPI strip.
- **What to Highlight:**
  - Empty inventories explicitly report `"No health observations available"` and `"No estimates available"` instead of misleading `0% healthy` or `$0.00` KPIs.
  - Real-time separation between manual incident MTTR and simulation practice runs.

![InfraLens Operations Overview dashboard in dark theme](screenshots/02-dashboard-dark.png)
_Observation:_ Verify the `Available` API status pill, 6 inventory/coverage KPIs, `AWS Account Expenditure (Cached)` summary (`****9012`), and distribution charts without horizontal overflow.

![InfraLens Mobile Operations Overview at 390px viewport](screenshots/13-mobile-dashboard-dark.png)
_Observation:_ Mobile (`390x844`) responsive card stack with drawer trigger and compact header badges.

### Step 3 — Infrastructure Resource Creation (~0:45)

- **Route:** `/resources` (`Add Resource`)
- **Action:** Create a four-tier `PRODUCTION` topology in `ap-south-1`:
  1. `orders-db-primary` (`AWS`, `RDS`, `HEALTHY`, `$180.00/mo`)
  2. `payments-service` (`AWS`, `API_SERVICE`, `HEALTHY`, `$95.00/mo`)
  3. `checkout-service` (`AWS`, `API_SERVICE`, `HEALTHY`, `$85.00/mo`)
  4. `edge-gateway` (`AWS`, `LOAD_BALANCER`, `HEALTHY`, `$60.00/mo`)
- **What to Highlight:**
  - Strict `@infralens/shared` Zod validation (`monthlyCostUsd` parsed into exact integer cents; credential-like `metadata` keys rejected client- and server-side).
  - Resource Source (`MANUAL` vs `CLOUD_IMPORT`) filter and URL-synchronized pagination/sorting.

![InfraLens Infrastructure Resources table in light theme](screenshots/03-resources-light.png)
_Observation:_ Light-theme inventory showing `AWS Import` resources (`Staging`) alongside `Manual` `PRODUCTION` services, inline CloudWatch observation badges, and integer-cent USD cost allocations.

![InfraLens Mobile Resource Inventory at 390px viewport](screenshots/15-mobile-resources-light.png)
_Observation:_ Mobile (`390x844`) resource summary cards stacked cleanly without horizontal scrolling.

### Step 4 — Directed Dependency Mapping (~0:45)

- **Route:** `/topology`
- **Action:** Connect dependencies (`A -> B` means `A` depends on `B`) using the **Add Dependency** modal or handle dragging:
  - `edge-gateway` -> `checkout-service`
  - `checkout-service` -> `payments-service`
  - `payments-service` -> `orders-db-primary`
- **What to Highlight:**
  - Same-environment enforcement (`PRODUCTION` <-> `PRODUCTION`), automatic Dagre `LR` / `TB` layout, cycle prevention (`wouldCreateCycle`), and `Fit View` / `Fit Impact` controls.

![InfraLens Service Topology DAG in dark theme](screenshots/04-topology-dark.png)
_Observation:_ Left-to-right directed dependency topology illustrating `edge-gateway` branching to `catalog-service -> session-redis` and `checkout-service -> payments-service -> orders-db-primary`.

### Step 5 — Reverse-BFS Blast-Radius Inspection (~0:30)

- **Route:** `/topology` (select `orders-db-primary` -> toggle **Highlight Impact**) or `/resources/:id`
- **Action:** Inspect downstream consumers impacted if `orders-db-primary` degrades.
- **What to Highlight:**
  - Reverse BFS identifies **3** affected consumers: `payments-service` (`distance: 1`, `DIRECT`), `checkout-service` (`distance: 2`, `INDIRECT`), and `edge-gateway` (`distance: 3`, `INDIRECT`) without mutating recorded health statuses.

![InfraLens Failure Blast Radius highlight and Node Inspector](screenshots/05-blast-radius-dark.png)
_Observation:_ `orders-db-primary` highlighted as `Failure Origin` with 1 direct and 2 indirect impacted consumers itemized inside the right-hand inspector.

### Step 6 — Incident Creation & Investigation Lifecycle (~0:45)

- **Route:** `/incidents` -> `/incidents/:id`
- **Action:**
  1. Click **Report Incident** targeting `orders-db-primary` (`P1`).
  2. Transition `OPEN` -> `INVESTIGATING` and post an investigation note.
  3. Inspect the immutable `impactSnapshot` captured at creation time.
- **What to Highlight:**
  - Atomic per-owner `INC-0001` sequencing (`CounterModel`), bounded 200-event timeline reserving capacity for lifecycle transitions, and snapshot immutability even if topology changes later.

![InfraLens Incident Management list in light theme](screenshots/06-incidents-light.png)
_Observation:_ Active `INC-0002` (`P1 Critical`, `Investigating`) and historical `INC-0001` (`P2 High`, `Resolved`) scoped under `Manual KPIs`.

![InfraLens Incident Investigation detail screen in dark theme](screenshots/07-incident-investigation-dark.png)
_Observation:_ Lifecycle transition bar (`Open -> Investigating -> Mitigated -> Resolved`), timestamps, and immutable `Impact at Incident Creation` snapshot (`3` affected).

![InfraLens Mobile Incident Investigation view at 390px viewport](screenshots/14-mobile-incident-dark.png)
_Observation:_ Mobile (`390x844`) incident header, action buttons, and lifecycle progress controls wrapping cleanly.

### Step 7 — RootLens Root-Cause Candidate Analysis (~0:30)

- **Route:** `/root-cause`
- **Action:** Update `orders-db-primary` recorded health to `CRITICAL` (or switch to **Incident** mode investigating `edge-gateway` / `checkout-service`), then run RootLens analysis.
- **What to Highlight:**
  - Deterministic forward-BFS traversal ranks `orders-db-primary` as the primary `HIGH` priority candidate, displays the exact shortest dependency path (`edge-gateway -> checkout-service -> payments-service -> orders-db-primary`), factual graph evidence, and `RDS`-specific non-destructive inspection checks—without fabricating AI probabilities.

![InfraLens RootLens Analysis results for edge-gateway](screenshots/08-rootlens-dark.png)
_Observation:_ Forward-BFS summary metrics (`5` reachable dependencies, `2` plausible candidates) and `Primary Suspect #1` (`orders-db-primary`) with shortest path and suggested verification steps.

### Step 8 — Non-Destructive Failure Simulation & Recovery (~0:45)

- **Route:** `/simulations` -> **Start Simulation** targeting `orders-db-primary` -> **Recover Simulation** -> `/incidents/:id` (`MITIGATED` -> `RESOLVED`)
- **Action:**
  1. Start a failure simulation on `orders-db-primary`. Observe the persistent warning banner across `/overview`, `/resources`, and `/topology`, keeping recorded health untouched while marking overlay states (`FAILED` / `IMPACTED`).
  2. Open **Simulated RootLens** from `payments-service` to see `SIMULATED_FAILURE` evidence separated from `RECORDED_HEALTH`.
  3. Click **Recover Simulation**, then explicitly resolve the correlated `SIMULATION` incident (`MITIGATED` -> `RESOLVED` with a resolution summary).
- **What to Highlight:**
  - Enforced single-active-simulation-per-user DB invariant (`unique_active_simulation_per_owner`), zero corruption of `ResourceModel.status`, and separation of `SIMULATION` drills from operational `MANUAL` MTTR metrics.

![InfraLens Failure Simulation overlay in dark theme](screenshots/09-failure-simulation-dark.png)
_Observation:_ Persistent yellow `Simulation Overlay Active` banner across the workspace while `Live Simulation Overlay` separates recorded `Healthy` state from simulated `Failed`/`Impacted` status.

### Step 9 — Optional AWS Discovery, Cost Analytics & Monitoring (~0:45)

- **Routes:** `/integrations`, `/costs`, `/monitoring`
- **Action (when enabled or running mocked AWS E2E):**
  1. Walk through the 5-step **Connect AWS** wizard: generate server-side `ExternalId`, inspect copyable IAM Trust & Read-Only Policies, verify `STS:AssumeRole`, discover assets, selectively import into `PRODUCTION`, and run **Sync Now** / **Disconnect**.
  2. Inspect `/costs` (`Daily Expenditure Trend`, `Service-Wise Expenditure`) and `/monitoring` (EC2 CPU/status checks, RDS storage/connections, S3 `Present` + `Capacity Metrics Available` + `Health Unverified`).
- **What to Highlight:**
  - Manual confirmation dialogs before billable `ce:GetCostAndUsage` / `cloudwatch:GetMetricData` calls, daily request budgets, and honest separation between S3 storage metrics and operational health.

![InfraLens AWS Cloud Integrations discovery preview in light theme](screenshots/10-aws-discovery-light.png)
_Observation:_ Sanitized discovery preview (`AWS Cloud Sandbox`, masked account `****9012`, `us-east-1`) showing EC2, RDS, and S3 service checks before selective import into `Staging`.

![InfraLens AWS Cost Analytics dashboard in dark theme](screenshots/11-cost-analytics-dark.png)
_Observation:_ Mocked Cost Explorer spend (`$254.05` MTD, `+66.0%` comparable period delta across `4` billed services), daily trend chart, and spending distribution.

![InfraLens CloudWatch Monitoring panels in light theme](screenshots/12-cloudwatch-monitoring-light.png)
_Observation:_ Mocked CloudWatch threshold evaluations (`CPUUtilization` `HEALTHY`, `FreeStorageSpace` `INFO`) for `analytics-replica-rds` alongside monitored summary counters.

---

## 3. Complete Screenshot Gallery Index

All **15** gallery captures in [`docs/screenshots/`](screenshots/) were generated using isolated `MongoMemoryServer` persistence, mocked AWS SDK responses, and headless Chromium rendering (`1440x900` desktop and `390x844` mobile) — see [Application Preview](../README.md#application-preview) in the root README for featured embeds.

| #   | File                                                                                   | Route / View     | Viewport / Theme   | Demonstrated State                                                        |
| --- | -------------------------------------------------------------------------------------- | ---------------- | ------------------ | ------------------------------------------------------------------------- |
| 1   | [`01-login-dark.png`](screenshots/01-login-dark.png)                                   | `/login`         | `1440x900` · Dark  | Cookie-backed login screen & topology dependency explainer                |
| 2   | [`02-dashboard-dark.png`](screenshots/02-dashboard-dark.png)                           | `/overview`      | `1440x900` · Dark  | Health KPIs, monitoring coverage, active incident, cached AWS spend       |
| 3   | [`03-resources-light.png`](screenshots/03-resources-light.png)                         | `/resources`     | `1440x900` · Light | Mixed `Manual` & `AWS Import` inventory with CloudWatch status pills      |
| 4   | [`04-topology-dark.png`](screenshots/04-topology-dark.png)                             | `/topology`      | `1440x900` · Dark  | Interactive `A -> B` Dagre graph (`edge-gateway` to `orders-db-primary`)  |
| 5   | [`05-blast-radius-dark.png`](screenshots/05-blast-radius-dark.png)                     | `/topology`      | `1440x900` · Dark  | Reverse-BFS `Fit Impact` highlight & Node Inspector (`3` affected)        |
| 6   | [`06-incidents-light.png`](screenshots/06-incidents-light.png)                         | `/incidents`     | `1440x900` · Light | Active `INC-0002` (`P1`) & resolved `INC-0001` (`P2`) under `Manual KPIs` |
| 7   | [`07-incident-investigation-dark.png`](screenshots/07-incident-investigation-dark.png) | `/incidents/:id` | `1440x900` · Dark  | Lifecycle progression bar & immutable creation blast-radius snapshot      |
| 8   | [`08-rootlens-dark.png`](screenshots/08-rootlens-dark.png)                             | `/root-cause`    | `1440x900` · Dark  | Forward-BFS ranking (`Primary Suspect #1`: `orders-db-primary`)           |
| 9   | [`09-failure-simulation-dark.png`](screenshots/09-failure-simulation-dark.png)         | `/simulations`   | `1440x900` · Dark  | Global active simulation banner & `Live Simulation Overlay` table         |
| 10  | [`10-aws-discovery-light.png`](screenshots/10-aws-discovery-light.png)                 | `/integrations`  | `1440x900` · Light | Sanitized AWS discovery preview & selective environment import            |
| 11  | [`11-cost-analytics-dark.png`](screenshots/11-cost-analytics-dark.png)                 | `/costs`         | `1440x900` · Dark  | Mocked Cost Explorer KPIs, daily expenditure trend & service breakdown    |
| 12  | [`12-cloudwatch-monitoring-light.png`](screenshots/12-cloudwatch-monitoring-light.png) | `/monitoring`    | `1440x900` · Light | Mocked CloudWatch EC2/RDS/S3 metric panels & threshold evaluations        |
| 13  | [`13-mobile-dashboard-dark.png`](screenshots/13-mobile-dashboard-dark.png)             | `/overview`      | `390x844` · Dark   | Responsive mobile overview without horizontal overflow                    |
| 14  | [`14-mobile-incident-dark.png`](screenshots/14-mobile-incident-dark.png)               | `/incidents/:id` | `390x844` · Dark   | Responsive mobile incident lifecycle & timestamp summary cards            |
| 15  | [`15-mobile-resources-light.png`](screenshots/15-mobile-resources-light.png)           | `/resources`     | `390x844` · Light  | Responsive mobile inventory KPI stack in light theme                      |

> **Privacy Rule for Captures:** All screenshots use isolated synthetic demonstration data and mocked AWS responses—never exposing real AWS account IDs, role ARNs, bucket names, secrets, or personal emails.
