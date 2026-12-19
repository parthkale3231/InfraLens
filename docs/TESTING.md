# InfraLens Testing & Quality Verification

This guide documents how automated tests, environment isolation, and CI quality gates work in InfraLens.

---

## 1. Test Stack

- **Backend Runner:** Vitest (`server/vitest.config.ts`) + Supertest + `mongodb-memory-server`
- **Frontend Runner:** Vitest (`client/vitest.config.ts`) + `jsdom` + React Testing Library (`@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`)
- **Type Checking:** Strict TypeScript (`server/tsconfig.test.json`, `client/tsconfig.test.json`, both excluded from production build output)
- **Linting & Formatting:** ESLint (`eslint.config.mjs`, `client/eslint.config.js`) and Prettier (`.prettierrc`)

---

## 2. Test Environment Isolation

Automated tests never require `server/.env` and never connect to MongoDB Atlas:

1. `server/vitest.config.ts` sets deterministic `test.env` variables (`NODE_ENV="test"`, `MONGODB_URI="mongodb://127.0.0.1:27017/infralens_test"`, `MONGODB_DB_NAME="infralens_test"`, `LOG_LEVEL="fatal"`, `SHUTDOWN_TIMEOUT_MS="10000"`).
2. `server/src/config/env.ts` skips `dotenv.config()` whenever `NODE_ENV === "test"` or `VITEST === "true"`, ensuring developer `.env` secrets are never read during test execution.
3. Unit tests (`server/tests/unit/`) run with zero database or network dependencies using test doubles and Vitest fake timers.
4. Integration suites (`server/tests/integration/*.test.ts`) spin up isolated per-suite `MongoMemoryServer` instances on `127.0.0.1`, assert `assertSafeLocalMongoUri()` before connecting so non-local/SRV URIs are rejected immediately, and tear down both Mongoose (`disconnectDatabase()`) and `mongod.stop()` inside `afterAll`.
5. Server worker concurrency is bounded via `maxWorkers: 2` in `server/vitest.config.ts` (preserving full per-file worker isolation with default `isolate: true`) so integration suites do not launch over a dozen simultaneous `mongod` processes and exhaust disk/CPU bandwidth on Windows or virtualized CI runners.

---

## 3. Test Suites

| Suite                                                             | Type        | Coverage                                                                                                                            |
| ----------------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `server/tests/unit/apiResponse.test.ts`                           | Unit        | `sendSuccess<T>()`, `sendError()`, ISO timestamps, 204 empty body                                                                   |
| `server/tests/unit/appError.test.ts`                              | Unit        | `AppError` inheritance, readonly fields, stack trace                                                                                |
| `server/tests/unit/authorization.test.ts`                         | Unit        | Trusted user extraction, ownership filter construction, malformed ID rejection                                                      |
| `server/tests/unit/awsIntegration.test.ts`                        | Unit        | Mocked AWS STS AssumeRole/GetCallerIdentity, allowlist checks, EC2/RDS/S3 pagination, Cost Explorer/CloudWatch math & redaction     |
| `server/tests/unit/dependencyGraph.test.ts`                       | Unit        | Directed edge adjacency, cycle detection, diamond graphs, BFS reverse blast radius, iterative traversal                             |
| `server/tests/unit/deploymentConfig.test.ts`                      | Unit        | Production cookie defaults, `AUTH_COOKIE_SECURE`, `TRUST_PROXY` validation, startup config guards                                   |
| `server/tests/unit/envIsolation.test.ts`                          | Unit        | Controlled test env values and `dotenv.config()` suppression                                                                        |
| `server/tests/unit/health.service.test.ts`                        | Unit        | Readiness states, ping timeouts, concurrency coalescing, stalled-ping guard, shutdown check                                         |
| `server/tests/unit/incident.validation.test.ts`                   | Unit        | Incident creation, lifecycle status update, note, and query schema strictness                                                       |
| `server/tests/unit/incidentLifecycle.test.ts`                     | Unit        | `OPEN -> INVESTIGATING -> MITIGATED -> RESOLVED -> INVESTIGATING` transitions, reserved timeline capacity, atomic mutations         |
| `server/tests/unit/investigationRecommendations.test.ts`          | Unit        | Non-destructive diagnostic recommendations across all 15 resource types                                                             |
| `server/tests/unit/lifecycle.service.test.ts`                     | Unit        | `SIGTERM`/`SIGINT`, idempotency, draining order, server/DB errors, forced timeout, timer/listener cleanup                           |
| `server/tests/unit/password.test.ts`                              | Unit        | Argon2id password hashing and verification edge cases                                                                               |
| `server/tests/unit/resource.validation.test.ts`                   | Unit        | Strict resource schemas, exact USD cent math, prototype/credential metadata rejection, ObjectId lowercase normalization             |
| `server/tests/unit/rootCauseAnalysis.test.ts`                     | Unit        | Forward-BFS candidate discovery, deterministic severity/distance ranking, path reconstruction, simulation evidence injection        |
| `server/tests/unit/simulationOverlay.test.ts`                     | Unit        | Non-destructive `FAILED`/`IMPACTED`/`UNAFFECTED` overlay status projection and deterministic sorting                                |
| `server/tests/unit/token.test.ts`                                 | Unit        | `HS256` JWT signing, `iss`/`aud`/`tokenVersion` claims validation, algorithm enforcement                                            |
| `server/tests/integration/auth.test.ts`                           | Integration | Registration, login, dummy-hash timing guard, rate limits, CSRF, session revocation (`logout`), cross-user cookie isolation         |
| `server/tests/integration/cloud.test.ts`                          | Integration | Real `MongoMemoryServer` cloud connections, preview security, Cost Explorer & CloudWatch caching/budgets/auth, RootLens & workflows |
| `server/tests/integration/database.test.ts`                       | Integration | Real `MongoMemoryServer` connect, ping, `/ready` `200`/`503`, CRUD, disconnect, `/live` `200`, reconnect                            |
| `server/tests/integration/dependency.test.ts`                     | Integration | Directed dependency CRUD, duplicate/cycle/same-environment checks, concurrent opposing-edge/delete race safety & rollback           |
| `server/tests/integration/errorHandling.test.ts`                  | Integration | Health check, 404, malformed JSON (`400`), oversized payload (`413`), unsupported charset (`415`), error mapping & log redaction    |
| `server/tests/integration/health.test.ts`                         | Integration | `/api/v1/health`, `/live`, `/ready`, `Cache-Control: no-store`, timeout & rejection safety                                          |
| `server/tests/integration/incident.rootCause.test.ts`             | Integration | Incident RootLens (`GET /api/v1/incidents/:id/root-cause`), deleted-origin snapshot fallback, owner isolation                       |
| `server/tests/integration/incident.stats.test.ts`                 | Integration | `MANUAL` vs `SIMULATION` incident analytics separation, active P1 count, MTTR calculation                                           |
| `server/tests/integration/incident.test.ts`                       | Integration | Incident CRUD, atomic `INC-XXXX` counters, immutable BFS blast-radius snapshots (`500+` affected nodes), cross-tenant isolation     |
| `server/tests/integration/incident.timeline.test.ts`              | Integration | Lifecycle transitions, reopen count resets, investigation notes, reserved timeline slot enforcement under 200-event cap             |
| `server/tests/integration/lifecycle.test.ts`                      | Integration | Readiness `503` during shutdown, active HTTP request draining before DB disconnect, idempotent disconnect                           |
| `server/tests/integration/resource.impact.test.ts`                | Integration | Reverse-BFS blast-radius propagation, unrelated branch isolation, read-only guarantee                                               |
| `server/tests/integration/resource.indexMigration.test.ts`        | Integration | Legacy `Resource` fixture index compatibility, `--dry-run`, idempotent backfill & partial unique indexes                            |
| `server/tests/integration/resource.rootCause.test.ts`             | Integration | Resource RootLens (`GET /api/v1/resources/:id/root-cause`), uppercase ID normalization, empty/gap handling                          |
| `server/tests/integration/resource.stats.test.ts`                 | Integration | MongoDB `$facet` inventory stats, monitoring coverage metrics, unset cost estimates, cached AWS billing separation                  |
| `server/tests/integration/resource.test.ts`                       | Integration | Resource CRUD, pagination, sorting, search/filter, duplicate name errors, uppercase IDs, tenant isolation                           |
| `server/tests/integration/resource.topology.test.ts`              | Integration | Topology nodes/edges graph projection including isolated nodes and tenant isolation                                                 |
| `server/tests/integration/simulation.recovery.test.ts`            | Integration | Atomic simulation recovery, preserving newer manual health edits, reserved timeline capacity safety, duplicate recovery guard       |
| `server/tests/integration/simulation.rootCause.test.ts`           | Integration | Simulation-aware RootLens evidence vs normal RootLens & DB isolation                                                                |
| `server/tests/integration/simulation.test.ts`                     | Integration | One-active-simulation partial index concurrency, overlay calculation, target deletion blocking, manual MTTR isolation               |
| `client/src/lib/utils/dateTime.test.ts`                           | Unit        | Timezone-aware `Intl.DateTimeFormat`/`Intl.RelativeTimeFormat` formatting and invalid timestamp fallback                            |
| `client/src/lib/api/client.test.ts`                               | Unit        | API client base URL, cookies, CSRF headers, 429 retry rules, response-read abort/error normalization, session epoch 401 safety      |
| `client/src/hooks/useApiHealthQuery.test.tsx`                     | Unit        | Health query success/unavailable states, TanStack Query retry policy (`shouldRetryQuery`)                                           |
| `client/src/components/ui/DesignSystem.test.tsx`                  | Component   | `Button` variants/loading/disabled, `StatusBadge` labels/icons, `EmptyState`, `LoadingState`, interactive `ErrorState`              |
| `client/src/components/layout/AppShell.test.tsx`                  | Component   | Dark default theme, theme toggle persistence, sidebar collapse persistence, mobile drawer/Escape, active links, header API state    |
| `client/src/features/settings/SettingsPage.test.tsx`              | Component   | Authenticated profile card, logout trigger, theme radio group switching, and sidebar preference reset                               |
| `client/src/features/auth/pages/LoginPage.test.tsx`               | Component   | Login validation, password visibility toggle, credentials error handling, 429 rate-limit, network error, duplicate click guard      |
| `client/src/features/auth/pages/RegisterPage.test.tsx`            | Component   | Name/email/password validation, 12-128 char rules, confirm match, confirmPassword stripping, 409 duplicate email, auto-login        |
| `client/src/features/auth/SessionManagement.test.tsx`             | Routing     | Session loading/restoration, `/auth/me` error retry, `ProtectedRoute`/`GuestRoute`, safe redirects, logout & cache isolation        |
| `client/src/app/router/AppRouter.test.tsx`                        | Routing     | Authenticated `/` -> `/overview` redirect, compact status bar, unknown route 404 recovery, `RouteErrorBoundary`, lazy routes        |
| `client/src/lib/utils/formatters.test.ts`                         | Unit        | USD string/number formatting, millisecond MTTR formatting, shared enum labels, safe `ApiClientError` message translation            |
| `client/src/features/overview/OverviewPage.test.tsx`              | Component   | Live resource/manual incident KPIs, manual MTTR scoping, Recharts distribution containers, and active simulation banner notice      |
| `client/src/features/resources/ResourcesPage.test.tsx`            | Component   | Inventory filtering (`source` included), pagination, simulation overlay vs recorded status, resource CRUD, health popovers          |
| `client/src/features/topology/TopologyPage.test.tsx`              | Unit/UI     | Dagre DAG coordinate layout, impact highlighting & dimming roles, React Flow inspector, and URL-synced `resourceId` focus           |
| `client/src/features/incidents/IncidentsPage.test.tsx`            | Component   | Manual vs Simulation analytics separation, deleted-origin snapshot preservation, lifecycle transitions, and note composer           |
| `client/src/features/root-cause/RootCausePage.test.tsx`           | Component   | Resource & Incident RCA states (`CANDIDATES_FOUND`, `ORIGIN_RESOURCE_DELETED`), shortest path breadcrumbs, and limitations          |
| `client/src/features/simulations/SimulationsPage.test.tsx`        | Component   | Global active simulation banner, overlay table accessibility, simulation query param contract, and post-recovery navigation         |
| `client/src/features/costs/CostAnalyticsPage.test.tsx`            | Component   | Cost Explorer disabled state, billable confirmation, -$0.00 / N/A baseline normalization, zero-spend vs missing-data, credits       |
| `client/src/features/monitoring/MonitoringPage.test.tsx`          | Component   | S3 capacity-only `Health Unverified` / `Capacity Metrics Available` presentation, multi-day UTC labels, refresh confirmation        |
| `client/src/features/integrations/CloudIntegrationsPage.test.tsx` | Component   | Disabled state notice, 5-step AWS setup wizard, IAM policy/ExternalId display, discovery preview, import, sync, and disconnect      |
| `e2e/runE2E.mjs`                                                  | Browser E2E | Real Chromium + compiled SPA + Express API + isolated `MongoMemoryServer` Golden Scenario, responsive checks, & user isolation      |
| `e2e/runAwsMockE2E.mjs`                                           | Browser E2E | Real Chromium mocked-AWS integration E2E (wizard, import, costs, monitoring, mixed source filter, sync/stale, disconnect)           |

---

## 4. Running Checks Locally

```bash
# Run workspace tests
npm run test -w server
npm run test -w client

# Run all workspace test suites from repository root
npm test

# Individual quality gates
npm run typecheck
npm run lint
npm run format:check
npm run build

# Run full local verification pipeline (typecheck, lint, format, unit/integration tests, build)
npm run verify

# Run real headless Chrome end-to-end verification against an isolated MongoMemoryServer instance
# (Builds workspaces cleanly first unless --skip-build is passed; optionally pass --screenshots-dir=<path>)
npm run test:e2e
npm run test:e2e:aws
```

### Troubleshooting Windows `MongoMemoryServer` Startup Timeouts

If a heavily loaded Windows workstation hits `GenericMMSError: Instance failed to start within 10000ms`:

```bash
# Run server suites with a single worker to minimize concurrent disk I/O
npm run test -w server -- --maxWorkers=1

# Run one integration file in isolation
npx vitest run tests/integration/database.test.ts --config server/vitest.config.ts
```

Common causes include concurrent background virus scans on the extracted `mongod` binary, low free space in the OS temp directory, or stale background work competing for disk I/O. Pre-warms in CI cache `~/.cache/mongodb-binaries` cleanly across runs.

---

## 5. GitHub Actions CI Pipeline

`.github/workflows/ci.yml` runs the `Quality Checks` job on pushes to `main`, pull requests targeting `main`, and manual `workflow_dispatch`:

1. Checkout & Node.js 24 setup with npm cache
2. `npm ci`
3. Cache `~/.cache/mongodb-binaries` for `mongodb-memory-server`
4. `npm run typecheck`
5. `npm run lint`
6. `npm run format:check`
7. `npm run test` (runs both server and client workspace test suites)
8. `npm run build`

CI runs with `permissions: contents: read` and requires zero repository secrets or Atlas credentials.
