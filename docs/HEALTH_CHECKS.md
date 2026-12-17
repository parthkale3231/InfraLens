# InfraLens Health Checks

> **Deployment Status Note:** InfraLens is currently not deployed to Kubernetes. The Kubernetes manifest examples below are provided strictly as a **future deployment reference** aligned with the API server's current port (`5000`) and internal probe timeouts.

---

## 1. Purpose of Application Health Checks

Health checks allow orchestrators, load balancers, and monitoring systems to observe whether the InfraLens API server is:

1. **Alive** (the Node.js event loop and HTTP pipeline are responsive).
2. **Ready** (the process can safely serve database-dependent requests).

All health responses set `Cache-Control: no-store` so proxies and HTTP clients never serve stale health status, and none of the health endpoints require authentication.

---

## 2. Liveness vs. Readiness

| Aspect                                     | Liveness (`/api/v1/health/live`)   | Readiness (`/api/v1/health/ready`)                       |
| ------------------------------------------ | ---------------------------------- | -------------------------------------------------------- |
| **Question answered**                      | Is the Node.js process responsive? | Can this instance serve traffic right now?               |
| **MongoDB checked?**                       | **No**                             | **Yes** (Mongoose state + active handle + `{ ping: 1 }`) |
| **Failure consequence (in orchestrators)** | Container restart                  | Remove pod/instance from service load balancer           |
| **Behavior when MongoDB is down**          | Returns `200 OK`                   | Returns `503 Service Unavailable`                        |

**Why database checks must remain outside liveness:**  
If liveness checks failed when MongoDB experienced a transient outage or network blip, an orchestrator would restart healthy API containers in a crash loop (`CrashLoopBackOff`). Restarting the Node.js process does not fix an external database outage and increases recovery latency once MongoDB returns. Instead, `/api/v1/health/ready` removes the instance from traffic rotation until MongoDB recovers.

---

## 3. Endpoint Reference

| Method & Path              | Purpose                                | Healthy Status | Unhealthy Status          |
| -------------------------- | -------------------------------------- | -------------- | ------------------------- |
| `GET /api/v1/health`       | Backward-compatible general API status | `200 OK`       | N/A                       |
| `GET /api/v1/health/live`  | Lightweight process liveness probe     | `200 OK`       | N/A                       |
| `GET /api/v1/health/ready` | MongoDB-backed readiness probe         | `200 OK`       | `503 Service Unavailable` |

---

## 4. Request & Response Examples

### 4.1 General Health (`GET /api/v1/health`)

**Request:**

```bash
curl -i http://localhost:5000/api/v1/health
```

**Response (`200 OK`):**

```json
{
  "success": true,
  "message": "InfraLens API is running",
  "environment": "development",
  "timestamp": "2026-12-17T12:00:00.000Z",
  "uptime": 123.45
}
```

### 4.2 Liveness (`GET /api/v1/health/live`)

**Request:**

```bash
curl -i http://localhost:5000/api/v1/health/live
```

**Response (`200 OK`):**

```json
{
  "success": true,
  "message": "Application is alive",
  "data": {
    "status": "UP"
  },
  "timestamp": "2026-12-17T12:00:00.000Z"
}
```

### 4.3 Readiness — Healthy (`GET /api/v1/health/ready`)

**Request:**

```bash
curl -i http://localhost:5000/api/v1/health/ready
```

**Response (`200 OK`):**

```json
{
  "success": true,
  "message": "Application is ready",
  "data": {
    "status": "READY",
    "checks": {
      "database": "UP"
    }
  },
  "timestamp": "2026-12-17T12:00:00.000Z"
}
```

### 4.4 Readiness — Unhealthy (`GET /api/v1/health/ready`)

**Response (`503 Service Unavailable`):**

```json
{
  "success": false,
  "message": "Application is not ready",
  "code": "SERVICE_UNAVAILABLE",
  "timestamp": "2026-12-17T12:00:00.000Z"
}
```

---

## 5. HTTP Status Code Semantics

- **`200 OK`**: The endpoint succeeded. For `/ready`, MongoDB is connected (`readyState === 1`), the database handle is available, and `{ ping: 1 }` returned `{ ok: 1 }` within the deadline.
- **`503 Service Unavailable`**: Returned by `/ready` whenever MongoDB is disconnected (`0`), connecting (`2`), disconnecting (`3`), missing a database handle, returning an unsuccessful/rejected ping, or exceeding the probe deadline. Internal error details, connection strings, and hostnames are never returned.
- **`404 Not Found`**: Returned for unknown subpaths (for example, `GET /api/v1/health/unknown`) via `notFoundMiddleware` (`ROUTE_NOT_FOUND`).

---

## 6. MongoDB Dependency Behavior & Timeout Strategy

The readiness probe (`pingDatabase` in `server/src/config/database.ts`) reuses the existing Mongoose connection without creating new clients or triggering reconnections:

1. **Fast-fail state check:** Verifies `mongoose.connection.readyState === 1` and a non-null `mongoose.connection.db` handle before sending any command.
2. **Ping execution:** Runs `mongoose.connection.db.command({ ping: 1 }, { signal })` with a `2000ms` (`2s`) response deadline.
3. **Driver compatibility:** Built against `mongodb` driver `7.9.1` (`mongoose` `9.13.6`), where `RunCommandOptions.timeoutMS` is deprecated and has no effect; instead, `Db.command` accepts `Abortable` (`signal: AbortSignal`).
4. **Bounded deadline & cleanup:** Uses an `AbortController` paired with `Promise.race` and `clearTimeout` in `finally`. Any late rejection on the ping promise after timeout is handled locally to prevent unhandled promise rejections.
5. **In-flight probe coalescing:** Concurrent `/api/v1/health/ready` calls share a single active `inFlightPing` promise so probe storms cannot accumulate pending database commands.

---

## 7. Known Limitations

- **Single-process readiness coordination:** Readiness and shutdown state are tracked per Node.js process via `lifecycle.service.ts` (`evaluateReadiness` reads `isApplicationShuttingDown()` by default).
- **No secondary dependency checks yet:** Currently only MongoDB readiness is verified; future subsystems (queues, external cloud integrations) are not yet present.
- **Driver abort timing:** If the underlying driver operation ignores `AbortSignal` during certain socket states, `Promise.race` bounds the HTTP response time to `2s`, while `pingDatabase` refuses to stack additional pings until the stalled driver promise settles.
- **Graceful shutdown companion guide:** See [Graceful Shutdown Architecture](GRACEFUL_SHUTDOWN.md) for signal handling, HTTP draining, and `SHUTDOWN_TIMEOUT_MS` details.

---

## 8. Future Kubernetes Integration Example

> **Future Deployment Example Only:** Use the following `livenessProbe` and `readinessProbe` configuration when deploying InfraLens to Kubernetes on port `5000`. Note that `timeoutSeconds: 5` exceeds the application's internal `2s` readiness deadline so Kubernetes does not prematurely terminate the HTTP probe before the `503` payload is returned.

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: infralens-api
spec:
  template:
    spec:
      containers:
        - name: infralens-api
          ports:
            - containerPort: 5000
          livenessProbe:
            httpGet:
              path: /api/v1/health/live
              port: 5000
            initialDelaySeconds: 10
            periodSeconds: 15
            timeoutSeconds: 3
            failureThreshold: 3
          readinessProbe:
            httpGet:
              path: /api/v1/health/ready
              port: 5000
            initialDelaySeconds: 5
            periodSeconds: 10
            timeoutSeconds: 5
            failureThreshold: 3
```
