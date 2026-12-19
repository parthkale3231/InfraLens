import { AlertTriangle } from "lucide-react";
import { ConfirmDialog } from "@/components/common/ConfirmDialog.tsx";
import type { BudgetStatusDto } from "../types/cloud.ts";

export interface BillableRefreshConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: "COST_EXPLORER" | "CLOUDWATCH";
  connectionName: string;
  budget?: BudgetStatusDto | null;
  loading?: boolean;
  errorMessage?: string | null;
  onConfirm: () => Promise<void>;
}

export function BillableRefreshConfirmDialog({
  open,
  onOpenChange,
  kind,
  connectionName,
  budget,
  loading = false,
  errorMessage = null,
  onConfirm,
}: BillableRefreshConfirmDialogProps) {
  const isCost = kind === "COST_EXPLORER";
  const pricingSummary = isCost
    ? "AWS Cost Explorer API requests (ce:GetCostAndUsage) incur standard AWS billing (~$0.01 per paginated API request)."
    : "AWS CloudWatch GetMetricData API requests (cloudwatch:GetMetricData) incur standard AWS billing (~$0.01 per 1,000 metrics requested).";

  const budgetNote = budget
    ? ` Server application budget today: ${budget.requestsUsed} of ${budget.requestsLimit} requests used (note: application limits do not enforce a hard AWS account spending cap).`
    : "";

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      variant="primary"
      title={
        isCost
          ? `Confirm Billable AWS Cost Explorer Refresh (${connectionName})`
          : `Confirm AWS CloudWatch Metrics Refresh (${connectionName})`
      }
      description={`${pricingSummary}${budgetNote}`}
      confirmLabel={isCost ? "Refresh AWS Costs" : "Refresh CloudWatch Metrics"}
      loading={loading}
      errorMessage={errorMessage}
      onConfirm={onConfirm}
    >
      <div className="flex items-start gap-2 rounded-lg border border-warning-border bg-warning-soft/45 p-3 text-[12px] text-foreground-secondary">
        <AlertTriangle
          aria-hidden="true"
          className="mt-0.5 h-4 w-4 shrink-0 text-warning"
        />
        <span>
          InfraLens caches successful results to avoid unnecessary AWS API charges.
          Proceed only if you intentionally want fresh data from AWS right now.
        </span>
      </div>
    </ConfirmDialog>
  );
}
