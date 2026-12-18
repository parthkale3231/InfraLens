import { zodResolver } from "@hookform/resolvers/zod";
import {
  createIncidentSchema,
  INCIDENT_SEVERITIES,
  type IncidentSeverity,
} from "@infralens/shared";
import { AlertCircle, Flame } from "lucide-react";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import { ResourceSelector } from "@/components/common/ResourceSelector.tsx";
import { ResponsiveDrawer } from "@/components/common/ResponsiveDrawer.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Input } from "@/components/ui/Input.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { Select } from "@/components/ui/Select.tsx";
import { Spinner } from "@/components/ui/Spinner.tsx";
import { Textarea } from "@/components/ui/Textarea.tsx";
import { useFailureImpactQuery } from "@/features/resources/hooks/useResources.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { formatIncidentSeverityLabel } from "@/lib/utils/formatters.ts";
import { useCreateIncidentMutation } from "../hooks/useIncidents.ts";

const incidentFormSchema = createIncidentSchema;
type IncidentFormValues = z.infer<typeof incidentFormSchema>;

export interface ReportIncidentDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultOriginResourceId?: string;
}

function ReportIncidentDrawerContent({
  onOpenChange,
  defaultOriginResourceId = "",
}: Omit<ReportIncidentDrawerProps, "open">) {
  const navigate = useNavigate();
  const createMutation = useCreateIncidentMutation();
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<IncidentFormValues>({
    resolver: zodResolver(incidentFormSchema),
    defaultValues: {
      title: "",
      description: "",
      severity: "P2",
      originResourceId: defaultOriginResourceId,
    },
  });

  const originResourceId = useWatch({
    control: form.control,
    name: "originResourceId",
  });

  const impactPreviewQuery = useFailureImpactQuery(
    originResourceId || undefined,
    Boolean(originResourceId),
  );

  const handleSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    try {
      const incident = await createMutation.mutateAsync(values);
      toast.success(
        `Opened ${incident.incidentNumber} with immutable snapshot (${incident.impactSnapshot.totalAffected} impacted).`,
        { id: "incident-created" },
      );
      onOpenChange(false);
      navigate(`/incidents/${incident.id}`);
    } catch (error) {
      setServerError(getFriendlyErrorMessage(error));
    }
  });

  return (
    <ResponsiveDrawer
      open
      onOpenChange={onOpenChange}
      title="Report Manual Incident"
      description="Create an operational incident anchored to an inventory resource. An immutable blast-radius snapshot is captured at creation."
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={createMutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="report-incident-form"
            size="sm"
            loading={createMutation.isPending}
          >
            <Flame aria-hidden="true" className="h-3.5 w-3.5" />
            Create Incident
          </Button>
        </div>
      }
    >
      <form
        id="report-incident-form"
        onSubmit={(event) => void handleSubmit(event)}
        className="space-y-4"
      >
        <div>
          <Label htmlFor="inc-origin-resource">Origin Resource</Label>
          <div className="mt-1.5">
            <ResourceSelector
              id="inc-origin-resource"
              value={originResourceId}
              onChange={(resourceId) =>
                form.setValue("originResourceId", resourceId, {
                  shouldValidate: true,
                  shouldDirty: true,
                })
              }
              placeholder="Select failing or affected origin resource..."
            />
          </div>
          {form.formState.errors.originResourceId ? (
            <p className="mt-1 text-[11px] text-danger">
              {form.formState.errors.originResourceId.message}
            </p>
          ) : null}
        </div>

        {originResourceId ? (
          <div className="rounded-lg border border-border-subtle bg-elevated/50 p-3 text-[12px]">
            <p className="font-semibold text-foreground">
              Impact Snapshot Preview (Captured on Create)
            </p>
            {impactPreviewQuery.isLoading ? (
              <div className="mt-1.5 flex items-center gap-2 text-foreground-secondary">
                <Spinner size="sm" />
                <span>Evaluating dependent resources...</span>
              </div>
            ) : impactPreviewQuery.data ? (
              <p className="mt-1 text-foreground-secondary tabular-nums">
                {impactPreviewQuery.data.summary.totalAffected} dependent resource(s) (
                {impactPreviewQuery.data.summary.directlyAffected} direct,{" "}
                {impactPreviewQuery.data.summary.indirectlyAffected} indirect, depth{" "}
                {impactPreviewQuery.data.summary.maximumDepth}).
              </p>
            ) : null}
          </div>
        ) : null}

        <div>
          <Label htmlFor="inc-title">Incident Title</Label>
          <Input
            id="inc-title"
            placeholder="e.g. Primary orders database connection saturation"
            className="mt-1.5"
            {...form.register("title")}
          />
          {form.formState.errors.title ? (
            <p className="mt-1 text-[11px] text-danger">
              {form.formState.errors.title.message}
            </p>
          ) : null}
        </div>

        <div>
          <Label htmlFor="inc-severity">Severity</Label>
          <Select id="inc-severity" className="mt-1.5" {...form.register("severity")}>
            {INCIDENT_SEVERITIES.map((severity: IncidentSeverity) => (
              <option key={severity} value={severity}>
                {formatIncidentSeverityLabel(severity)}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <Label htmlFor="inc-description">Symptom Description</Label>
          <Textarea
            id="inc-description"
            rows={4}
            placeholder="Describe observed symptoms, error rates, or customer impact (10-2000 characters)..."
            className="mt-1.5"
            {...form.register("description")}
          />
          {form.formState.errors.description ? (
            <p className="mt-1 text-[11px] text-danger">
              {form.formState.errors.description.message}
            </p>
          ) : null}
        </div>

        {serverError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-soft/50 px-3 py-2 text-[12px] text-danger"
          >
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{serverError}</span>
          </div>
        ) : null}
      </form>
    </ResponsiveDrawer>
  );
}

export function ReportIncidentDrawer({
  open,
  onOpenChange,
  defaultOriginResourceId = "",
}: ReportIncidentDrawerProps) {
  if (!open) {
    return null;
  }

  return (
    <ReportIncidentDrawerContent
      key={defaultOriginResourceId || "new-incident"}
      onOpenChange={onOpenChange}
      defaultOriginResourceId={defaultOriginResourceId}
    />
  );
}
