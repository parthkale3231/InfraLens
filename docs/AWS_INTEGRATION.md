# AWS Cloud Integration (Optional Read-Only Mode)

InfraLens supports an optional, read-only Amazon Web Services (AWS) integration built on AWS SDK for JavaScript v3 (`@aws-sdk/client-sts`, `@aws-sdk/client-ec2`, `@aws-sdk/client-rds`, `@aws-sdk/client-s3`, plus optional `@aws-sdk/client-cost-explorer` and `@aws-sdk/client-cloudwatch`). Core InfraLens workflows—manual inventory, dependency mapping, incident management, RootLens, and non-destructive failure simulations—function normally when AWS integration is disabled.

See also:

- [AWS Cost Explorer Expenditure Analytics](AWS_COST_ANALYTICS.md)
- [AWS CloudWatch Resource Monitoring](AWS_MONITORING.md)

---

## 1. Security & Architecture Principles

- **Disabled by Default:** `AWS_INTEGRATION_ENABLED=false` disables AWS AssumeRole, discovery, import, and sync operations safely (`503 AWS_INTEGRATION_DISABLED`).
- **No Long-Lived User Credentials:** InfraLens never requests or persists AWS Access Key IDs, Secret Access Keys, permanent session tokens, or AWS SDK client instances.
- **Delegated Cross-Account IAM Role Assumption (`assume_role`):** Deployed multi-user and production environments strictly require `AWS_INTEGRATION_MODE=assume_role` (direct default-chain discovery is disabled, and startup validation fails closed if unsafe flags or `AWS_PROFILE` are configured in `production`). The backend obtains its own STS source identity through the standard AWS credential provider chain (or optional `AWS_PROFILE` in local non-production development) solely to invoke `STS:AssumeRole`.
- **Confused-Deputy & External ID Enforcement:** Each connection generates a globally unique, immutable cryptographic `ExternalId` (`infralens-<40-hex-chars>`) using Node `crypto.randomBytes`. During role verification, InfraLens verifies that the target IAM role:
  1. Accepts `STS:AssumeRole` with the exact connection-specific `ExternalId` and passes `STS:GetCallerIdentity` account verification.
  2. Rejects `STS:AssumeRole` with `AccessDenied` when `ExternalId` is omitted.
  3. Rejects `STS:AssumeRole` with `AccessDenied` when an incorrect `ExternalId` is supplied.
     Any credentials returned from negative attempts are immediately discarded without use or persistence, and network/throttling errors are never treated as authorization rejection.
- **Restrictive Session Policy & Least Privilege:** `STS:AssumeRole` attaches an inline session policy restricting the temporary credentials strictly to `ec2:DescribeInstances`, `rds:DescribeDBInstances`, and `s3:ListAllMyBuckets` (without session tags, so `sts:TagSession` is not required). Only commercial `arn:aws:iam::` role ARNs matching configured server allowlists (`AWS_INTEGRATION_ALLOWED_ROLE_ARNS` / `AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS`) are accepted.
- **Provider Abstraction:** `server/src/integrations/cloudProvider.ts` defines a provider-independent `CloudProviderAdapter` interface (`testConnection`, `discoverResources`, `normalizeResource`, `synchronizeResources`). Future GCP and Azure adapters can implement the same contract without changing the Resource model or UI workflow.

---

## 2. Backend Environment Variables

| Variable                               | Default                | Purpose                                                                        |
| -------------------------------------- | ---------------------- | ------------------------------------------------------------------------------ |
| `AWS_INTEGRATION_ENABLED`              | `false`                | Master switch enabling AWS integration endpoints                               |
| `AWS_INTEGRATION_MODE`                 | `assume_role`          | Required delegation mode (`assume_role` enforced at startup when enabled)      |
| `AWS_PROFILE`                          | empty                  | Optional local non-production AWS CLI profile used only for backend source STS |
| `AWS_INTEGRATION_ALLOWED_ROLE_ARNS`    | empty                  | Comma-separated allowlist of permitted customer IAM Role ARNs                  |
| `AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS`  | empty                  | Comma-separated allowlist of permitted 12-digit AWS account IDs                |
| `AWS_INTEGRATION_DEFAULT_REGION`       | `ap-south-1`           | Default STS/regional endpoint for control operations                           |
| `AWS_INTEGRATION_ALLOWED_REGIONS`      | `ap-south-1,us-east-1` | Comma-separated allowlist of permitted discovery regions                       |
| `AWS_INTEGRATION_SOURCE_PRINCIPAL_ARN` | placeholder string     | Principal ARN shown in UI IAM trust-policy templates                           |
| `AWS_REQUEST_TIMEOUT_MS`               | `8000`                 | Per-SDK command abort timeout (1000–30000ms)                                   |
| `DISCOVERY_PREVIEW_TTL_MINUTES`        | `15`                   | Expiration lifetime of server-signed discovery previews                        |

Never store real AWS account IDs, role ARNs, or temporary session tokens in Git or `.env.example`.

---

## 3. IAM Setup Templates (Placeholders Only)

1. **Backend Source Identity Permission (`sts:AssumeRole`):** The InfraLens backend IAM role/user only needs `sts:AssumeRole` targeting the allowlisted discovery role ARNs.
2. **Discovery Role Trust Policy:** Trusts the InfraLens backend principal and requires the connection-specific `sts:ExternalId`.
3. **Discovery Role Read-Only Permissions Policy:** Grants strictly `ec2:DescribeInstances`, `rds:DescribeDBInstances`, and `s3:ListAllMyBuckets` (also enforced via inline STS session policy).

### Trust Policy on Target Read-Only Role

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowInfraLensReadOnlyAssumeRole",
      "Effect": "Allow",
      "Principal": {
        "AWS": "arn:aws:iam::<BACKEND_ACCOUNT_ID>:role/<INFRALENS_SOURCE_ROLE>"
      },
      "Action": "sts:AssumeRole",
      "Condition": {
        "StringEquals": {
          "sts:ExternalId": "infralens-<GENERATED_EXTERNAL_ID>"
        }
      }
    }
  ]
}
```

### Read-Only Discovery Permissions Policy

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "InfraLensReadOnlyDiscovery",
      "Effect": "Allow",
      "Action": [
        "ec2:DescribeInstances",
        "rds:DescribeDBInstances",
        "s3:ListAllMyBuckets"
      ],
      "Resource": "*"
    }
  ]
}
```

InfraLens never requests write/delete permissions, EC2 start/stop, S3 object reads (`s3:GetObject`), or database secret access.

---

## 4. Supported Discovery, Normalization & Sync Rules

- **EC2 (`DescribeInstances`):** Paginated with `NextToken`; excludes `terminated` instances; captures instance ID, optional `Name` tag, instance type, provider state, region, availability zone, and launch time.
- **RDS (`DescribeDBInstances`):** Paginated with `Marker`; captures DB identifier, ARN, engine, instance class, provider state, region, AZ, and Multi-AZ boolean flag.
- **S3 (`ListBuckets`):** Paginated using `ContinuationToken`, `MaxBuckets`, and `BucketRegion` regional filtering against matching regional S3 endpoints; captures bucket name, ARN (when returned), creation date, and bucket region under global cloud uniqueness scope.
- **Health & Cost Honesty:** Newly imported AWS resources always initialize with recorded health `UNKNOWN` (because `running`/`available` does not prove application-layer health) and `costEstimateSet: false` with `"0.00"` (`Unset estimate` in the UI). Users may set manual estimated costs and recorded health independently.
- **Authoritative Server-Bound Preview:** `POST /api/v1/cloud/connections/:id/discover` persists an expiring `DiscoveryPreview` document (`previewToken`, TTL via MongoDB TTL index). `POST /import` validates every selected `discoveryKey` against that preview—preventing client-supplied fake metadata—and lets users choose the target environment (`DEVELOPMENT`, `TESTING`, `STAGING`, `PRODUCTION`).
- **Non-Destructive Sync (`POST .../sync`):** Refreshes `providerState`, ARN, `lastSyncedAt`, and allowlisted metadata while preserving user descriptions, manual cost estimates, recorded health, dependencies, incidents, and simulations. Resources missing after a **complete** multi-region discovery are marked `STALE`—never auto-deleted. Partial service/region failures preserve existing state cleanly without marking resources stale.
- **Disconnecting & Revoking Access:** `POST .../disconnect` clears `roleArn`, sets connection status `DISCONNECTED`, marks imported resources `DISCONNECTED` without deleting inventory or historical incident/simulation data. Deleting a resource inside InfraLens never modifies or deletes the underlying AWS resource.

---

## 5. REST API Endpoints (`/api/v1/cloud`)

| Method  | Path                                       | Purpose                                                         |
| ------- | ------------------------------------------ | --------------------------------------------------------------- |
| `GET`   | `/api/v1/cloud/connections`                | List owner connections + public integration config              |
| `POST`  | `/api/v1/cloud/connections`                | Create pending connection + generate unique `externalId`        |
| `GET`   | `/api/v1/cloud/connections/:id`            | Fetch connection + IAM trust/permission policy templates        |
| `PATCH` | `/api/v1/cloud/connections/:id`            | Update display name, regions, or Role ARN                       |
| `POST`  | `/api/v1/cloud/connections/:id/verify`     | Run `STS:AssumeRole`, `GetCallerIdentity`, and read-only checks |
| `POST`  | `/api/v1/cloud/connections/:id/discover`   | Discover assets + create short-lived `DiscoveryPreview`         |
| `POST`  | `/api/v1/cloud/connections/:id/import`     | Idempotently import verified resources from preview token       |
| `POST`  | `/api/v1/cloud/connections/:id/sync`       | Re-discover and sync provider metadata / `STALE` flags          |
| `POST`  | `/api/v1/cloud/connections/:id/disconnect` | Clear Role ARN cleanly and mark synced items `DISCONNECTED`     |

Actionable error codes: `AWS_INTEGRATION_DISABLED`, `AWS_INTEGRATION_MODE_UNSAFE`, `AWS_ROLE_NOT_ALLOWED`, `AWS_EXTERNAL_ID_NOT_ENFORCED`, `AWS_ACCESS_DENIED`, `AWS_ACCOUNT_MISMATCH`, `AWS_THROTTLED`, `AWS_CONFIGURATION_ERROR`, `AWS_CONNECTION_FAILED`, `AWS_DISCOVERY_PARTIAL`, `CLOUD_CONNECTION_NOT_FOUND`, `CLOUD_CONNECTION_NOT_VERIFIED`, `DUPLICATE_CLOUD_CONNECTION`, `DISCOVERY_PREVIEW_EXPIRED`, `DISCOVERY_PREVIEW_STALE`, `CLOUD_SYNC_IN_PROGRESS`.

---

## 6. MongoDB Index Migration (Existing Deployments)

Existing pre-AWS deployments store manual `resources` documents without a `source` field under an unconditional `{ ownerId: 1, environment: 1, normalizedName: 1 }` unique index (`ownerId_1_environment_1_normalizedName_1`).

InfraLens separates manual uniqueness (`resource_manual_unique_name` with `partialFilterExpression: { source: "MANUAL" }`) from cloud-imported uniqueness (`resource_cloud_import_unique_identity` with `partialFilterExpression: { source: "CLOUD_IMPORT" }`) and never automatically drops production indexes at startup.

To inspect or apply the non-destructive migration against a target database:

```bash
# Dry-run inspection (zero writes or DDL operations)
npm run migrate:resources -w server

# Backfill legacy manual docs (source: "MANUAL"), create partial unique indexes, and then drop the legacy index
npm run migrate:resources -w server -- --apply
```

---

## 7. Known Limitations & Testing Boundary

- Dependency edges remain manually modeled (`ec2 -> rds`) rather than auto-inferred from VPC/region colocation.
- **Cost Accounting Separation:** Manual per-resource estimates (`Resource.monthlyCostUsd`, defaulting to `Unset estimate` when `costEstimateSet: false`) remain strictly separate from optional account-level AWS Cost Explorer analytics (`CloudCostSnapshot`).
- **Health Signal Separation:** Manually recorded health (`Resource.status`), AWS discovery `providerState` (e.g., green `Present` on S3), CloudWatch `observedStatus` (e.g., `Health Unverified` + `Capacity Metrics Available` on S3), sync status (`SYNCED`/`STALE`), and simulated failure overlays (`SimulationOverlay`) are stored and surfaced independently.
- **Verification Boundary (Live vs. Mocked):** Delegated STS `AssumeRole` + `ExternalId` trust verification, S3 bucket discovery/import, Cost Explorer queries, and CloudWatch queries have been manually exercised against a developer AWS sandbox account outside CI, while all automated CI/Vitest suites (`server/tests/unit/awsIntegration.test.ts`, `server/tests/integration/cloud.test.ts`, `server/tests/integration/resource.indexMigration.test.ts`, `client/src/features/integrations/CloudIntegrationsPage.test.tsx`) and `e2e/runAwsMockE2E.mjs` run exclusively against deterministic mocked AWS SDK v3 clients and isolated local `MongoMemoryServer` instances without live AWS API calls.
