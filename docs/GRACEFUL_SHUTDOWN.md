# InfraLens Graceful Shutdown & Lifecycle Management

This document describes the startup, HTTP draining, MongoDB disconnection, and bounded shutdown architecture implemented in `server/src/services/lifecycle.service.ts`, `server/src/server.ts`, and `server/src/config/database.ts`.

---

## 1. Application Lifecycle States

The lifecycle coordinator (`createLifecycleManager`) tracks four explicit states:

| State           | Meaning                                                            | Readiness (`/api/v1/health/ready`)  |
| --------------- | ------------------------------------------------------------------ | ----------------------------------- |
| `STARTING`      | Connecting to MongoDB and initializing HTTP listener               | `503` (until DB connected)          |
| `RUNNING`       | Listening for HTTP requests and serving traffic                    | `200 READY` (when DB ping succeeds) |
| `SHUTTING_DOWN` | Termination signal received; draining HTTP and closing DB          | `503 SERVICE_UNAVAILABLE`           |
| `STOPPED`       | HTTP server closed, DB disconnected, timers and signals cleaned up | Process exiting                     |

---

## 2. Startup Lifecycle

1. `server/src/server.ts` validates environment configuration (`server/src/config/env.ts`), including `SHUTDOWN_TIMEOUT_MS` (default `10000`, range `1000`–`120000`).
2. `createLifecycleManager` is initialized and bound to `bindShutdownStateChecker` so `health.service.ts` and `database.ts` can observe shutdown state without circular imports.
3. `SIGTERM` and `SIGINT` handlers are registered once.
4. `connectDatabase()` connects Mongoose to MongoDB. If a termination signal arrives while connecting, startup aborts into `initiateShutdown("STARTUP_INTERRUPTED")` without opening the HTTP listener.
5. `app.listen(env.PORT)` binds the HTTP server and attaches it to the lifecycle manager. Once `"listening"` fires, state transitions to `RUNNING`.

---

## 3. Graceful Shutdown Sequence

```mermaid
sequenceDiagram
    autonumber
    participant OS as OS / Orchestrator
    participant Lifecycle as LifecycleManager
    participant Readiness as Health Service (/ready)
    participant HTTP as Node HTTP Server
    participant DB as Mongoose / MongoDB

    OS->>Lifecycle: SIGTERM or SIGINT
    Lifecycle->>Lifecycle: State = SHUTTING_DOWN (idempotent)
    Lifecycle->>Lifecycle: Start SHUTDOWN_TIMEOUT_MS timer
    Readiness-->>OS: Any /ready request returns 503 (no DB ping)
    Lifecycle->>HTTP: server.close() + closeIdleConnections()
    Note over HTTP: Stops new connections;<br/>allows active requests to finish
    HTTP-->>Lifecycle: Drained & closed
    Lifecycle->>DB: disconnectDatabase() (intentionalDisconnect = true)
    DB-->>Lifecycle: Disconnected cleanly
    Lifecycle->>Lifecycle: Clear timer, remove SIGTERM/SIGINT listeners, State = STOPPED
```

### Key Guarantees

- **Idempotency:** Duplicate signals (`SIGTERM` followed by `SIGINT`) reuse the same `shutdownPromise`, ensuring `server.close()` and `disconnectDatabase()` each run at most once.
- **Readiness vs. HTTP Closure:** Immediately upon entering `SHUTTING_DOWN`, `evaluateReadiness()` returns `NOT_READY` (`503`) and skips issuing new MongoDB pings. Any in-flight probe that finishes after shutdown starts re-checks `isApplicationShuttingDown()` and still returns `NOT_READY`. Meanwhile, `server.close()` stops accepting new TCP connections; any request already arriving on an open socket before `close()` completes receives `503` on `/ready` while `/live` remains `200` until draining finishes.
- **Node.js 24 Keep-Alive Draining:** `server.close()` stops new connections and `server.closeIdleConnections()` closes idle keep-alive sockets immediately without interrupting in-flight HTTP requests.
- **MongoDB Disconnection:** Executed only after HTTP draining finishes so active request handlers do not lose database connectivity mid-flight. `database.ts` marks `intentionalDisconnect = true` so the `"disconnected"` event logs at `info` level instead of `warn`, prevents duplicate disconnects, and rejects reconnection attempts while shutting down.
- **Bounded Deadline & Forced Fallback:** If HTTP draining or MongoDB disconnection exceeds `SHUTDOWN_TIMEOUT_MS`, the timeout branch logs an error, calls `server.closeAllConnections()`, performs bounded database cleanup, cleans up signal listeners, and invokes `onForceExit(1)` (`process.exit(1)` in `server.ts`). Normal clean shutdown clears the timeout and lets Node.js exit naturally via `process.exitCode = 0`.
