# InfraLens Docker Architecture & Local Container Guide

This guide documents the containerized three-service architecture for InfraLens (`web`, `api`, `mongo`), local environment generation, container lifecycle commands, health checks, persistence, and troubleshooting.

## System Architecture

InfraLens runs as an isolated three-container stack under the Compose project name `infralens-deployment`. Only the Nginx reverse proxy (`web`) publishes a host port (`127.0.0.1:8080` by default); both `api` and `mongo` remain isolated on an internal Docker bridge network (`infralens_net`).

```mermaid
flowchart LR
    Browser["Browser / HTTP Client"] -->|"HTTP :8080 (127.0.0.1)"| Web["web (Nginx 1.30 Alpine, UID 101)"]
    Web -->|"Static SPA + /assets/*"| Dist["/usr/share/nginx/html (React + Vite)"]
    Web -->|"/nginx-health"| WebHealth["200 UP JSON"]
    Web -->|"/api/* (Docker DNS: api:5000)"| Api["api (Node.js 24 Slim, UID 1001)"]
    Api -->|"mongoose (least-privilege user)"| Mongo["mongo (MongoDB 8.0.40, :27017)"]
    Mongo --> Volume[("infralens_mongo_data")]
```

## Container Responsibilities

| Service | Image / Stage                                         | Internal Port | Host Port        | User               | Responsibility                                                                                                                                            |
| ------- | ----------------------------------------------------- | ------------- | ---------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web`   | `Dockerfile` (`web-runtime`, `nginx:1.30-alpine`)     | `8080`        | `127.0.0.1:8080` | `nginx` (101)      | Serves React static assets with immutable asset caching, handles SPA fallback, sets baseline security headers, and reverse-proxies `/api/` to `api:5000`. |
| `api`   | `Dockerfile` (`api-runtime`, `node:24-bookworm-slim`) | `5000`        | None             | `infralens` (1001) | Runs compiled Express TypeScript ESM server (`dist/server.js`) with `@infralens/shared`, cookie JWT auth, CSRF checks, and MongoDB persistence.           |
| `mongo` | `mongo:8.0.40`                                        | `27017`       | None             | `mongodb`          | Stores InfraLens collections in `infralens_mongo_data` with authentication enabled and a database-scoped `readWrite` app user.                            |

## Multi-Stage Dockerfile Design

The root [Dockerfile](../Dockerfile) supports npm workspaces (`shared`, `server`, `client`) while minimizing runtime image size and attack surface:

1. `base` — `node:24-bookworm-slim` with npm update/fund/audit noise disabled.
2. `deps` — Installs all workspace dependencies with `npm ci` (`MONGOMS_DISABLE_POSTINSTALL=1` avoids unnecessary `mongodb-memory-server` binary downloads).
3. `shared-build` — Compiles `@infralens/shared` (`tsc`) first.
4. `server-build` — Compiles `@infralens/server` (`tsc`) into `server/dist`.
5. `client-build` — Builds `@infralens/client` (`tsc -b && vite build`) into `client/dist`.
6. `prod-deps` — Runs `npm ci --omit=dev --workspace=shared --workspace=server --include-workspace-root`, excluding client libraries and all `devDependencies` (`vitest`, `typescript`, `eslint`, `mongodb-memory-server`, `pino-pretty`).
7. `api-runtime` — Non-root `infralens` user (UID 1001), verifies `@infralens/shared` and native `argon2` module resolution at build time, runs exec-form `node dist/server.js` for clean `SIGTERM` handling.
8. `web-runtime` — Non-root `nginx` user (UID 101) serving `client/dist` on port `8080` with `docker/nginx/nginx.conf` and `docker/nginx/default.conf`.

## Prerequisites

### Windows 11 (Docker Desktop)

1. Install **Docker Desktop for Windows** with the **WSL 2 backend** enabled.
2. Ensure the Linux containers engine is selected (`desktop-linux` context).
3. Start Docker Desktop before running any Compose commands and confirm daemon availability:

```powershell
docker --version
docker compose version
docker info --format "{{.ServerVersion}}"
```

### Linux (Ubuntu / Debian)

1. Install Docker Engine and the Docker Compose plugin (`docker-ce`, `docker-ce-cli`, `containerd.io`, `docker-compose-plugin`).
2. Add your operator account to the `docker` group or run Compose commands with appropriate privileges.
3. Verify the daemon and Compose v2 CLI:

```bash
docker --version
docker compose version
docker info --format "{{.ServerVersion}}"
```

## Environment Generation

Generate a private, Git-ignored `.env.docker` file from `.env.docker.example` using the platform setup script. Existing `.env.docker` files are preserved unless `-Force` / `--force` is passed, and secrets are never printed to stdout.

Windows (PowerShell):

```powershell
.\docker\scripts\setup-local-env.ps1
```

Linux / macOS (Bash):

```bash
./docker/scripts/setup-local-env.sh
```

To bind a custom host port (for example, `8082` if `8080` is occupied):

```powershell
.\docker\scripts\setup-local-env.ps1 -Force -WebPort 8082
```

```bash
./docker/scripts/setup-local-env.sh --force --port=8082
```

## Local Lifecycle Commands

### Validate Compose Configuration

```bash
docker compose --env-file .env.docker config --quiet
```

### Build and Start Stack

```bash
docker compose --env-file .env.docker build
docker compose --env-file .env.docker up -d
docker compose --env-file .env.docker ps
```

### Rebuild After Application Changes (e.g., Future AWS Integration Updates)

```bash
docker compose --env-file .env.docker build
docker compose --env-file .env.docker up -d --force-recreate
```

### Stop Stack (Preserving MongoDB Volume)

```bash
docker compose --env-file .env.docker down
```

> **Note:** Avoid `docker compose down -v` unless you intentionally want to wipe the `infralens_mongo_data` database volume.

### Health Verification & Logs

- Frontend: `http://127.0.0.1:8080/`
- Nginx health: `http://127.0.0.1:8080/nginx-health`
- API health: `http://127.0.0.1:8080/api/v1/health`
- API readiness (includes bounded MongoDB ping): `http://127.0.0.1:8080/api/v1/health/ready`

Inspect logs per service without dumping environment files:

```bash
docker compose --env-file .env.docker logs --tail=100 api
docker compose --env-file .env.docker logs --tail=100 web
docker compose --env-file .env.docker logs --tail=100 mongo
```

## MongoDB Initialization & Persistence

- On first startup with an empty `infralens_mongo_data` volume, `mongo` creates the root admin (`MONGO_INITDB_ROOT_USERNAME`) and runs `docker/mongo/01-create-app-user.js`.
- The init script creates `MONGO_APP_USERNAME` with the database-scoped `readWrite` role on `MONGODB_DB_NAME` only.
- The `api` container connects via `MONGODB_URI` using the least-privilege application account, never the root administrator account.
- Data persists across `docker compose restart api mongo` and `docker compose down` / `up -d`.

### Existing Resource Index Migration (Upgrading Pre-AWS Volumes)

When upgrading an existing MongoDB volume created prior to AWS Cloud Integration support, legacy `resources` documents lack a `source` field and retain the legacy unconditional unique index on `{ ownerId, environment, normalizedName }`. Run the non-destructive index migration inside the `api` container before importing AWS resources (inspect with dry-run first, then `--apply`):

```bash
docker compose --env-file .env.docker exec -T api node dist/scripts/migrateResourceIndexes.js
docker compose --env-file .env.docker exec -T api node dist/scripts/migrateResourceIndexes.js --apply
```

This backfills `source: "MANUAL"`, builds the source-scoped partial unique indexes (`resource_manual_unique_name` and `resource_cloud_import_unique_identity`), and drops the legacy unconditional index only after verification. Fresh empty volumes initialize with the new partial unique indexes automatically.

## Container Smoke Tests

Run the automated end-to-end API & SPA smoke suite through Nginx (`http://127.0.0.1:8080`):

```bash
node docker/scripts/smoke-test.mjs --base-url=http://127.0.0.1:8080
```

To verify persistence across container restarts:

```bash
node docker/scripts/smoke-test.mjs --base-url=http://127.0.0.1:8080 --save-state=/tmp/infralens-smoke.json
docker compose --env-file .env.docker restart api mongo
node docker/scripts/smoke-test.mjs --base-url=http://127.0.0.1:8080 --verify-persistence=/tmp/infralens-smoke.json
```

## Troubleshooting

- **Docker daemon unreachable on Windows (`//./pipe/dockerDesktopLinuxEngine` not found):** Start Docker Desktop and wait until the engine status shows running in the system tray before executing Compose commands.
- **Port `8080` already bound:** Update `WEB_PORT` and `CLIENT_URL` in `.env.docker` (or re-run `setup-local-env` with `-WebPort 8082` / `--port=8082`). Never reuse `5000` or `5173` if a local dev server is running on the host.
- **API `403 CSRF_ORIGIN_FORBIDDEN`:** Ensure `CLIENT_URL` in `.env.docker` matches the exact scheme, host, and port in your browser address bar (for example, `http://127.0.0.1:8080` vs `http://localhost:8080`).
- **Session cookie not retained over HTTP:** Confirm `AUTH_COOKIE_SECURE=false` is set for local plain-HTTP Docker testing. Never use `AUTH_COOKIE_SECURE=false` in public HTTPS production.
- **MongoDB auth error after regenerating `.env.docker`:** Because `docker-entrypoint-initdb.d` runs only when the volume is empty, regenerating passwords requires either updating the existing user in MongoDB or recreating the volume cleanly in a non-production environment.
