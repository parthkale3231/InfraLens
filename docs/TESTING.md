# InfraLens Testing & Quality Verification

This guide documents how automated tests, environment isolation, and CI quality gates work in InfraLens.

---

## 1. Test Stack

- **Test Runner:** Vitest (`server/vitest.config.ts`)
- **HTTP Assertions:** Supertest
- **Isolated Database:** `mongodb-memory-server` (ephemeral local `mongod` binary on dynamically allocated loopback ports)
- **Type Checking:** Strict TypeScript (`server/tsconfig.test.json` with `noEmit: true`)
- **Linting & Formatting:** ESLint (`eslint.config.mjs`) and Prettier (`.prettierrc`)

---

## 2. Test Environment Isolation

Automated tests never require `server/.env` and never connect to MongoDB Atlas:

1. `server/vitest.config.ts` sets deterministic `test.env` variables (`NODE_ENV="test"`, `MONGODB_URI="mongodb://127.0.0.1:27017/infralens_test"`, `MONGODB_DB_NAME="infralens_test"`, `LOG_LEVEL="fatal"`, `SHUTDOWN_TIMEOUT_MS="10000"`).
2. `server/src/config/env.ts` skips `dotenv.config()` whenever `NODE_ENV === "test"` or `VITEST === "true"`, ensuring developer `.env` secrets are never read during test execution.
3. Unit tests (`server/tests/unit/`) run with zero database or network dependencies using test doubles and Vitest fake timers.
4. Integration tests (`server/tests/integration/database.test.ts`) spin up an isolated `MongoMemoryServer` instance on `127.0.0.1` and assert `assertSafeLocalMongoUri()` before connecting so non-local/SRV URIs are rejected immediately.

---

## 3. Test Suites

| Suite                                            | Type        | Coverage                                                                                                                         |
| ------------------------------------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `server/tests/unit/appError.test.ts`             | Unit        | `AppError` inheritance, readonly fields, stack trace                                                                             |
| `server/tests/unit/apiResponse.test.ts`          | Unit        | `sendSuccess<T>()`, `sendError()`, ISO timestamps, 204 empty body                                                                |
| `server/tests/unit/envIsolation.test.ts`         | Unit        | Controlled test env values and `dotenv.config()` suppression                                                                     |
| `server/tests/unit/health.service.test.ts`       | Unit        | Readiness states, ping timeouts, concurrency coalescing, stalled-ping guard, shutdown check                                      |
| `server/tests/unit/lifecycle.service.test.ts`    | Unit        | `SIGTERM`/`SIGINT`, idempotency, draining order, server/DB errors, forced timeout, timer/listener cleanup                        |
| `server/tests/integration/errorHandling.test.ts` | Integration | Health check, 404, malformed JSON (`400`), oversized payload (`413`), unsupported charset (`415`), error mapping & log redaction |
| `server/tests/integration/health.test.ts`        | Integration | `/api/v1/health`, `/live`, `/ready`, `Cache-Control: no-store`, timeout & rejection safety                                       |
| `server/tests/integration/lifecycle.test.ts`     | Integration | Readiness `503` during shutdown, active HTTP request draining before DB disconnect, idempotent disconnect                        |
| `server/tests/integration/database.test.ts`      | Integration | Real `MongoMemoryServer` connect, ping, `/ready` `200`/`503`, CRUD, disconnect, `/live` `200`, reconnect                         |

---

## 4. Running Checks Locally

```bash
# Run server test suite
npm run test -w server

# Run tests from repository root
npm test

# Individual quality gates
npm run typecheck
npm run lint
npm run format:check
npm run build

# Run full local verification pipeline
npm run verify
```

---

## 5. GitHub Actions CI Pipeline

`.github/workflows/ci.yml` runs the `Quality Checks` job on pushes to `main`, pull requests targeting `main`, and manual `workflow_dispatch`:

1. Checkout & Node.js 24 setup with npm cache
2. `npm ci`
3. Cache `~/.cache/mongodb-binaries` for `mongodb-memory-server`
4. `npm run typecheck`
5. `npm run lint`
6. `npm run format:check`
7. `npm run test -w server`
8. `npm run build`

CI runs with `permissions: contents: read` and requires zero repository secrets or Atlas credentials.
