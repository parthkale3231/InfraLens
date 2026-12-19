# AWS Cost Explorer Expenditure Analytics

InfraLens integrates optionally with **AWS Cost Explorer** (`@aws-sdk/client-cost-explorer`) using delegated read-only `STS:AssumeRole` sessions.

---

## 1. Security, Feature Toggles & Account Scoping

- **Disabled by Default:** `AWS_COST_EXPLORER_ENABLED=false` ensures Cost Explorer endpoints never execute billable AWS queries unless explicitly enabled. Enabling AWS resource discovery (`AWS_INTEGRATION_ENABLED=true`) does **not** automatically enable Cost Explorer.
- **Dedicated Control Endpoint Region:** Cost Explorer API calls target `AWS_COST_EXPLORER_REGION=us-east-1`. This endpoint exception applies strictly to Cost Explorer and does **not** expand `AWS_INTEGRATION_ALLOWED_REGIONS` for infrastructure discovery or monitoring.
- **Linked-Account Filtering:** Every `ce:GetCostAndUsage` query includes `Filter.Dimensions = { Key: "LINKED_ACCOUNT", Values: [<verifiedAccountId>] }` so AWS Organizations management accounts cannot expose sibling linked accounts.
- **Independent FinOps Accounting:** AWS account expenditure is kept strictly separate from manual inventory `monthlyCostUsd` estimates—the two values are never summed together, and S3/EC2/RDS account totals are never artificially split across resources.

---

## 2. IAM Permissions & STS Session Policy

Both the customer target IAM role policy **and** the dynamic STS `AssumeRole` session policy must allow `ce:GetCostAndUsage`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "InfraLensReadOnlyDiscoveryAndBilling",
      "Effect": "Allow",
      "Action": [
        "ec2:DescribeInstances",
        "rds:DescribeDBInstances",
        "s3:ListAllMyBuckets",
        "ce:GetCostAndUsage"
      ],
      "Resource": "*"
    }
  ]
}
```

When `AWS_COST_EXPLORER_ENABLED=false`, InfraLens omits `ce:GetCostAndUsage` from the STS `AssumeRole` session policy so assumed sessions remain restricted to inventory discovery.

### Activating Cost Explorer in AWS

1. Sign in to the AWS Billing & Cost Management console as an administrator.
2. Open **Cost Explorer** and complete one-time activation if not yet enabled (AWS usually requires up to 24 hours to populate initial historical billing records).
3. Attach `ce:GetCostAndUsage` to the delegated read-only IAM role created for InfraLens.

---

## 3. Cost Calculation & Edge-Case Rules

- **Metric:** Uses `UnblendedCost` with `DAILY` granularity grouped by `SERVICE`, minimizing API request volume by reusing one paginated query across:
  - Current month-to-date expenditure
  - Previous complete month expenditure
  - Previous comparable period expenditure (clamped cleanly for shorter months such as February 28/29 leap years)
  - Daily spending trend and service breakdown
- **UTC Inclusive/Exclusive Boundaries:** `TimePeriod.Start` is inclusive (`YYYY-MM-01` of the previous month) and `TimePeriod.End` is exclusive (tomorrow UTC), avoiding invalid `Start === End` intervals on the 1st of a month and handling year transitions cleanly.
- **Decimal & Currency Safety:** Amounts (including negative AWS credits/refunds and scientific notation) are aggregated in exact scaled `10^-8` `BigInt` integer arithmetic. Rounded negative-zero residuals normalize cleanly to `0.00` (`$0.00`), while legitimate negative credits/refunds keep full precision. Distinct currencies (`USD`, `EUR`, etc.) are never silently summed (`multiCurrencyDetected: true`). Percentage changes are omitted (`null`, rendered as `N/A` with explanatory UTC tooltip) whenever the previous comparable period baseline is zero, negative, or below `$0.01` meaningful currency precision. `billedServicesCount` reflects services with non-zero net charges or credits, while `serviceBreakdown` retains all reported Cost Explorer service groups.

---

## 4. AWS Pricing, Caching & Request Budgets

- **AWS API Pricing:** Programmatic `GetCostAndUsage` calls incur approximately **$0.01 per request** (every paginated `NextPageToken` call counts as a separate request).
- **Manual Refresh Only:** `GET /api/v1/cloud/connections/:id/costs` reads strictly from MongoDB (`CloudCostSnapshot`) and makes **zero** AWS API requests. Window focus and page loads never invoke billable calls.
- **Explicit Confirmation:** `POST /api/v1/cloud/connections/:id/costs/refresh` requires `{ "confirmBillableRequest": true }` and opens an explicit UI confirmation dialog detailing AWS pricing and remaining budget.
- **Request Budgets & Deduplication:** `AWS_COST_MAX_REQUESTS_PER_DAY` (default `10`) enforces a daily UTC limit per connection, counting every page fetched. Concurrent identical refreshes share one in-flight request. On refresh failure (`AccessDenied`, throttling, Cost Explorer unactivated), previous cached snapshots remain readable.
- _Disclaimer:_ Application-level daily request limits reduce accidental API polling; they do not enforce a hard AWS Billing spend cap across external AWS tools.
