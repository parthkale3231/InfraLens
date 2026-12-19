# AWS CloudWatch Resource Monitoring

InfraLens integrates optionally with **Amazon CloudWatch** (`@aws-sdk/client-cloudwatch`) using read-only `cloudwatch:GetMetricData` queries over delegated `STS:AssumeRole` credentials.

---

## 1. Feature Toggles, Permissions & Security

- **Disabled by Default:** `AWS_CLOUDWATCH_ENABLED=false` leaves CloudWatch inactive until explicitly enabled.
- **Minimum IAM Permission:** Requires strictly `cloudwatch:GetMetricData` alongside inventory discovery (`ec2:DescribeInstances`, `rds:DescribeDBInstances`, `s3:ListAllMyBuckets`). When `AWS_CLOUDWATCH_ENABLED=false`, `cloudwatch:GetMetricData` is omitted from the STS `AssumeRole` session policy.
- **Regional Execution:** CloudWatch queries run against each imported resource's actual authorized AWS region (verified against `AWS_INTEGRATION_ALLOWED_REGIONS`).
- **Strictly Read-Only:** Never creates alarms, enables detailed monitoring, enables S3 request metrics, or reads S3 objects/RDS table data.

---

## 2. Supported Namespaces, Dimensions & Statistics

### Amazon EC2 (`AWS/EC2`, Dimension: `InstanceId`, Period: `300s`, 3-hour window)

- `CPUUtilization` (`Average`, `%`)
- `NetworkIn` / `NetworkOut` (`Sum`, `Bytes`)
- `StatusCheckFailed` (`Maximum`, `Count`)
- `DiskReadBytes` / `DiskWriteBytes` (`Sum`, `Bytes`; applies to instance-store volumes when supported)
- _Note:_ Guest OS memory utilization requires CloudWatch Agent configuration and is never fabricated.

### Amazon RDS (`AWS/RDS`, Dimension: `DBInstanceIdentifier`, Period: `300s`, 3-hour window)

- `CPUUtilization` (`Average`, `%`)
- `DatabaseConnections` (`Average`, `Count`)
- `FreeStorageSpace` (`Average`, `Bytes`)
- `FreeableMemory` (`Average`, `Bytes`)
- `ReadLatency` / `WriteLatency` (`Average`, converted cleanly from `Seconds` to `ms`)

### Amazon S3 (`AWS/S3`, Dimensions: `BucketName` + `StorageType`, Period: `86400s`, 7-day window)

- `BucketSizeBytes` (`Average`, `Bytes`, `StorageType: "StandardStorage"` — explicitly labeled as partial storage-class coverage so storage tiers are never double-counted)
- `NumberOfObjects` (`Average`, `Count`, `StorageType: "AllStorageTypes"`)
- **Daily Delayed Metrics:** CloudWatch publishes S3 daily storage metrics once per day at no extra CloudWatch collection charge. Bucket size and object count measure capacity, **never** operational health (`observedStatus: "UNKNOWN"`, coverage `"CAPACITY_METRICS_ONLY"`).

---

## 3. Health Evaluation & Signal Independence

InfraLens keeps five signals strictly separate:

1. Manually recorded `Resource.status`
2. AWS discovery `providerState`
3. CloudWatch `observedStatus` (`HEALTHY`, `WARNING`, `CRITICAL`, `UNKNOWN`, `STALE`)
4. Sync status (`SYNCED`, `STALE`, `DISCONNECTED`)
5. Failure simulation overlay (`SimulationOverlay`)

- **Sustained Thresholds (Configurable):** Default CPU warning `70%` (`AWS_MONITORING_CPU_WARNING_PERCENT`) and critical `90%` (`AWS_MONITORING_CPU_CRITICAL_PERCENT`), evaluated across **2 consecutive 5-minute intervals** so single transient spikes are not misclassified as sustained degradation. `StatusCheckFailed >= 1` evaluates to `CRITICAL`.
- **RDS Free Storage:** Percentage is evaluated **only** when allocated storage capacity is available; otherwise raw free bytes are displayed without manufacturing a percentage.
- **RootLens Supplementary Evidence:** Fresh non-expired CloudWatch snapshots (`expiresAt > now`) appear in RootLens under a dedicated non-causal **CloudWatch Monitoring Evidence** panel without overwriting simulation state or altering historical incident snapshots.

---

## 4. Caching, Request Budgets & Pricing

- **AWS Pricing:** CloudWatch `GetMetricData` incurs **$0.01 per 1,000 metrics requested**.
- **Bounded Snapshot Retention:** Stores one latest snapshot document per imported resource (`CloudMetricSnapshot`, capped at 72 points per series) with configurable TTL (`AWS_METRICS_CACHE_TTL_MINUTES=15`).
- **Manual Refresh & Budget Guard:** `GET` endpoints return cached data strictly; `POST .../refresh` requires explicit confirmation, deduplicates concurrent refreshes, and enforces `AWS_METRICS_MAX_REQUESTS_PER_DAY` (default `50`).
