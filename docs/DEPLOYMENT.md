# InfraLens Production Deployment Guide

This document describes production deployment patterns for InfraLens, including external MongoDB Atlas connectivity (`compose.external.yaml`), HTTPS and authentication cookie hardening, secret management, AWS EC2 deployment architecture, backup/recovery, rollback procedures, and the CI verification pipeline.

> **Important:** Local Docker Compose verification runs over plain HTTP on `127.0.0.1:8080` with an isolated local MongoDB container. Production deployments MUST enforce TLS/HTTPS termination, secure cookies (`AUTH_COOKIE_SECURE=true`), managed database TLS, and restricted network ingress.

## Deployment Modes

1. **Local Self-Contained Stack (`compose.yaml`)**
   Runs `web` (Nginx), `api` (Express), and `mongo` (MongoDB 8.0.40) on an isolated bridge network with named volume persistence. Intended for local evaluation, QA, and CI verification.
2. **External Managed Database Stack (`compose.external.yaml`)**
   Runs only `web` and `api` containers and connects the API directly to MongoDB Atlas (`mongodb+srv://...`) without starting a local MongoDB container.

### External MongoDB Atlas Deployment (`compose.external.yaml`)

1. Provision a MongoDB Atlas cluster with:
   - A dedicated least-privilege database user (`readWrite` on `infralens_prod`).
   - Network IP allowlist (or VPC peering / AWS PrivateLink) permitting only the application host/NAT egress IP.
2. Create a production environment file (never committed to Git) with:
   - `NODE_ENV=production`
   - `CLIENT_URL=https://infralens.example.com`
   - `TRUST_PROXY=1` (or `2` if an external ALB/CloudFront sits in front of the container Nginx proxy)
   - `AUTH_COOKIE_SECURE=true`
   - `JWT_SECRET=<cryptographically-random-64+-hex-chars>`
   - `MONGODB_URI=mongodb+srv://<atlas-user>:<atlas-password>@<cluster-host>/infralens_prod?retryWrites=true&w=majority`
   - `MONGODB_DB_NAME=infralens_prod`
   - `DNS_SERVERS=1.1.1.1,8.8.8.8` (optional if container/VPC DNS lacks SRV record resolution)
3. Validate and launch without local MongoDB:

```bash
docker compose -f compose.external.yaml --env-file .env.docker.atlas config --quiet
docker compose -f compose.external.yaml --env-file .env.docker.atlas up -d --build
```

## Authentication, Proxy Trust, and HTTPS Requirements

- **HTTPS Termination:** Terminate TLS at an upstream load balancer (AWS ALB / CloudFront) or a host-level reverse proxy (`Nginx` + Let's Encrypt/ACM) in front of the `web` container.
- **Secure Cookies (`AUTH_COOKIE_SECURE`):** In production (`NODE_ENV=production`), leave `AUTH_COOKIE_SECURE` unset or explicitly set `AUTH_COOKIE_SECURE=true`. Cookies are issued with `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` so browsers never transmit session JWTs over unencrypted HTTP.
- **Narrow Proxy Trust (`TRUST_PROXY`):** Express sets `trust proxy` from `TRUST_PROXY` (default `false`; `1` in Compose behind Nginx). Unrestricted values such as `true` or wildcards are rejected by environment validation so `express-rate-limit` uses the true client IP appended by the trusted proxy hop.
- **CORS & CSRF Alignment:** `CLIENT_URL` must match the exact public HTTPS origin (`https://infralens.example.com`). Both `cors` and `csrfProtection` (`Origin` / `Referer` + `X-Requested-With: XMLHttpRequest`) enforce strict single-origin policy.
- **HSTS:** When terminating HTTPS at the outer reverse proxy or ALB, attach `Strict-Transport-Security: max-age=31536000; includeSubDomains` on HTTPS responses.

## Secret Management

- Never store `.env.docker`, JWT signing keys, MongoDB credentials, or AWS credentials in Git or Docker build layers (`ARG` / `ENV` in `Dockerfile`).
- In production, inject secrets at container runtime from:
  - **AWS Secrets Manager / SSM Parameter Store** fetched during host bootstrap with `0600` file permissions owned by the deployment user, or
  - **CI/CD secret stores** / host-restricted environment files outside the Git checkout.
- Rotate `JWT_SECRET` during planned maintenance windows (rotating invalidates active JWTs cleanly, requiring users to re-authenticate).

## Future AWS EC2 Production Architecture

```mermaid
flowchart TB
    User["HTTPS Client"] -->|"TLS 443"| EdgeProxy["Host Nginx / ALB (TLS Termination)"]
    EdgeProxy -->|"127.0.0.1:8080"| Web["web Container (Nginx, :8080)"]
    Web -->|"/api/*"| Api["api Container (Node 24, :5000)"]
    Api -->|"IMDSv2 IAM Role"| Aws["AWS Cost Explorer / CloudWatch (when enabled)"]
    Api -->|"TLS + SCRAM-SHA-256"| Atlas[("MongoDB Atlas Cluster")]
```

### Recommended AWS EC2 Blueprint (Ubuntu Linux)

1. **Compute & OS:** Ubuntu 24.04 LTS EC2 instance inside a private or restricted public subnet with Docker Engine and Docker Compose v2 installed.
2. **Security Groups:**
   - Inbound: Allow TCP `443` (and `80` solely for HTTP->HTTPS redirect) from authorized CIDRs or CloudFront/ALB security group only. Restrict SSH (`22`) to bastion/VPN CIDR or replace SSH with AWS Systems Manager Session Manager.
   - Do **not** expose ports `5000` (`api`), `8080` (`web` if behind host Nginx on `127.0.0.1:8080`), or `27017` (`mongo`) to `0.0.0.0/0`.
   - Outbound: Allow HTTPS (`443`) to AWS APIs / container registry and `27017` TLS to MongoDB Atlas (or PrivateLink endpoint).
3. **IAM Workload Identity (No Static AWS Keys):**
   - Attach an EC2 Instance Profile (IAM Role) enforcing **IMDSv2** (`HttpTokens=required`, `HttpPutResponseHopLimit=2` if containers reach IMDS, or retrieve temporary credentials on host / ECS task role).
   - Never mount `~/.aws/credentials` into containers or embed `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` in `.env.docker`.
   - Keep `AWS_INTEGRATION_ENABLED=false`, `AWS_CLOUDWATCH_ENABLED=false`, and `AWS_COST_EXPLORER_ENABLED=false` unless read-only cross-account `assume_role` discovery is intentionally enabled with `AWS_INTEGRATION_MODE=assume_role`, an explicit `AWS_INTEGRATION_ALLOWED_ROLE_ARNS` / `AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS` allowlist, and empty `AWS_PROFILE` (production validation rejects `AWS_PROFILE` and non-`assume_role` modes).
4. **Host Nginx & HTTPS:**
   - Terminate TLS 1.2/1.3 on host Nginx (or ALB) and proxy to `http://127.0.0.1:8080` with `X-Forwarded-Proto https` and `TRUST_PROXY=2` (ALB + container Nginx) or `TRUST_PROXY=1` (if host Nginx replaces or forwards single hop).
5. **Existing MongoDB Resource Index Migration:**
   - If upgrading an existing production MongoDB database from pre-AWS releases, inspect and apply the non-destructive partial unique index migration before enabling AWS discovery imports:

```bash
docker compose -f compose.external.yaml --env-file .env.docker.atlas exec -T api \
  node dist/scripts/migrateResourceIndexes.js
docker compose -f compose.external.yaml --env-file .env.docker.atlas exec -T api \
  node dist/scripts/migrateResourceIndexes.js --apply
```

## Backup, Recovery, and Rollback Strategy

### MongoDB Backup & Recovery

- **MongoDB Atlas (Production):** Enable Continuous Cloud Backup / scheduled snapshots with point-in-time recovery (PITR). Periodically test snapshot restoration into an isolated staging cluster.
- **Local Docker Volume (Non-Production / Self-Hosted):** Back up `infralens_mongo_data` cleanly using `mongodump --archive` against a running container rather than raw filesystem copying while `mongod` is writing:

```bash
docker compose --env-file .env.docker exec -T mongo \
  mongodump --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" \
  --authenticationDatabase admin --db "$MONGODB_DB_NAME" --archive --gzip > infralens-backup.archive.gz
```

### Deployment Rollback Strategy

1. Tag each release build immutably (`infralens-api:<git-sha>`, `infralens-web:<git-sha>`) before deploying.
2. Verify `/api/v1/health/ready` and run `docker/scripts/smoke-test.mjs` against a staging or canary target before switching production traffic.
3. Keep the previous release image tags cached locally on the host. If post-deploy health checks fail:
   - Point `compose` image tags back to `<previous-git-sha>`.
   - Run `docker compose -f compose.external.yaml --env-file .env.docker.atlas up -d --no-build --force-recreate`.
   - Re-verify `/nginx-health` and `/api/v1/health/ready` return HTTP `200`.
4. Avoid backward-incompatible MongoDB schema drops in forward migrations so application rollbacks remain safe.

## CI Docker Pipeline (`.github/workflows/docker.yml`)

The dedicated Docker workflow runs on pushes to `main`, pull requests targeting `main`, and `workflow_dispatch`:

- Uses minimal `contents: read` permissions and job concurrency cancellation.
- Generates ephemeral CI-only credentials via `./docker/scripts/setup-local-env.sh`.
- Validates both `compose.yaml` and `compose.external.yaml` (`docker compose ... config --quiet`).
- Builds `api-runtime` and `web-runtime` via Docker Buildx with GitHub Actions layer caching (`type=gha`).
- Boots the isolated stack, runs all 21 smoke checks in `docker/scripts/smoke-test.mjs`, restarts `api` and `mongo`, verifies record persistence across restarts, collects sanitized logs on failure, and always cleans up workflow containers, volumes, and `.env.docker`.
- Does **not** push images to registries, access real AWS/Atlas environments, or auto-deploy to production.
