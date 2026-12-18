import { zodResolver } from "@hookform/resolvers/zod";
import {
  createSimulationSchema,
  INCIDENT_SEVERITIES,
  type IncidentSeverity,
} from "@infralens/shared";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertCircle, AlertTriangle, X, Zap } from "lucide-react";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import { ResourceSelector } from "@/components/common/ResourceSelector.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { IconButton } from "@/components/ui/IconButton.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { Select } from "@/components/ui/Select.tsx";
import { Spinner } from "@/components/ui/Spinner.tsx";
import { Textarea } from "@/components/ui/Textarea.tsx";
import { useFailureImpactQuery } from "@/features/resources/hooks/useResources.ts";
import { ApiClientError } from "@/lib/api/client.ts";
import { getErrorCode, getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { formatIncidentSeverityLabel } from "@/lib/utils/formatters.ts";
import {
  useActiveSimulationQuery,
  useStartSimulationMutation,
} from "../hooks/useSimulations.ts";

const startSimulationFormSchema = z.object({
  resourceId: createSimulationSchema.shape.resourceId,
  severity: z.enum(INCIDENT_SEVERITIES),
  description: z
    .string()
    .trim()
    .max(2000, "Description must not exceed 2000 characters")
    .optional(),
});

type StartSimulationFormValues = z.infer<typeof startSimulationFormSchema>;

export interface StartSimulationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultResourceId?: string;
  defaultResourceName?: string;
  onStarted?: (simulationId: string) => void;
}

function StartSimulationDialogContent({
  onOpenChange,
  defaultResourceId = "",
  defaultResourceName,
  onStarted,
}: Omit<StartSimulationDialogProps, "open">) {
  const activeQuery = useActiveSimulationQuery();
  const startMutation = useStartSimulationMutation();
  const [serverError, setServerError] = useState<string | null>(null);
  const [reconciledSimulationId, setReconciledSimulationId] = useState<string | null>(
    null,
  );

  const form = useForm<StartSimulationFormValues>({
    resolver: zodResolver(startSimulationFormSchema),
    defaultValues: {
      resourceId: defaultResourceId,
      severity: "P1",
      description: "",
    },
  });

  const selectedResourceId = useWatch({
    control: form.control,
    name: "resourceId",
  });

  const impactQuery = useFailureImpactQuery(
    selectedResourceId || undefined,
    Boolean(selectedResourceId),
  );

  const activeSimulation = activeQuery.data?.simulation ?? null;
  const activeIdToLink = reconciledSimulationId ?? activeSimulation?.id ?? null;

  const handleSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    setReconciledSimulationId(null);

    try {
      const result = await startMutation.mutateAsync({
        resourceId: values.resourceId,
        severity: values.severity,
        ...(values.description ? { description: values.description } : {}),
      });

      toast.success(
        `Simulation started (${result.simulation.incidentNumber}). Recorded resource health remains unchanged.`,
        { id: "simulation-started" },
      );
      onOpenChange(false);
      onStarted?.(result.simulation.id);
    } catch (error) {
      const code = getErrorCode(error);
      const isAmbiguousNetworkError =
        error instanceof ApiClientError &&
        (error.isNetworkError || error.statusCode >= 500);

      if (code === "ACTIVE_SIMULATION_EXISTS" || isAmbiguousNetworkError) {
        const refreshed = await activeQuery.refetch();
        if (refreshed.data?.simulation) {
          setReconciledSimulationId(refreshed.data.simulation.id);
          setServerError(
            isAmbiguousNetworkError
              ? "Connection interrupted during start. An active simulation is now running on your workspace."
              : getFriendlyErrorMessage(error),
          );
          return;
        }
      }

      setServerError(getFriendlyErrorMessage(error));
    }
  });

  return (
    <Dialog.Root open onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-surface p-5 text-foreground shadow-2xl focus:outline-none">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="flex items-center gap-2 text-[16px] font-semibold">
                <Zap aria-hidden="true" className="h-4 w-4 text-warning" />
                Start Failure Simulation
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-[12px] text-foreground-secondary">
                Run a non-destructive failure overlay and correlated{" "}
                <span className="font-mono">SIMULATION</span> incident without changing
                recorded resource health.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <IconButton
                aria-label="Close start simulation dialog"
                size="sm"
                variant="ghost"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Dialog.Close>
          </div>

          {activeSimulation && activeSimulation.status === "ACTIVE" ? (
            <div className="mt-4 rounded-lg border border-warning-border bg-warning-soft/50 p-3.5 text-[12px]">
              <div className="flex items-start gap-2 text-warning">
                <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">An active simulation is already running</p>
                  <p className="mt-1 text-foreground-secondary">
                    Target:{" "}
                    <strong className="text-foreground">
                      {activeSimulation.targetResourceSnapshot.name}
                    </strong>{" "}
                    ({activeSimulation.incidentNumber}). Recover it before starting a new
                    simulation.
                  </p>
                  <Link
                    to={`/simulations/${activeSimulation.id}`}
                    onClick={() => onOpenChange(false)}
                    className="mt-2 inline-flex font-medium text-primary underline underline-offset-2"
                  >
                    Open active simulation
                  </Link>
                </div>
              </div>
            </div>
          ) : (
            <form
              onSubmit={(event) => void handleSubmit(event)}
              className="mt-4 space-y-4"
            >
              <div>
                <Label htmlFor="sim-target-resource">Target Resource</Label>
                <div className="mt-1.5">
                  <ResourceSelector
                    id="sim-target-resource"
                    value={selectedResourceId}
                    selectedLabelFallback={
                      selectedResourceId === defaultResourceId
                        ? defaultResourceName
                        : undefined
                    }
                    onChange={(resourceId) =>
                      form.setValue("resourceId", resourceId, {
                        shouldValidate: true,
                        shouldDirty: true,
                      })
                    }
                  />
                </div>
                {form.formState.errors.resourceId ? (
                  <p className="mt-1 text-[11px] text-danger">
                    {form.formState.errors.resourceId.message}
                  </p>
                ) : null}
              </div>

              {selectedResourceId ? (
                <div className="rounded-lg border border-border-subtle bg-elevated/50 p-3 text-[12px]">
                  <p className="font-semibold text-foreground">
                    Predicted Blast Radius Preview
                  </p>
                  {impactQuery.isLoading ? (
                    <div className="mt-2 flex items-center gap-2 text-foreground-secondary">
                      <Spinner size="sm" />
                      <span>Calculating upstream dependency impact...</span>
                    </div>
                  ) : impactQuery.isError ? (
                    <p className="mt-1 text-foreground-secondary">
                      Could not preview impact:{" "}
                      {getFriendlyErrorMessage(impactQuery.error)}
                    </p>
                  ) : impactQuery.data ? (
                    <div className="mt-2 grid grid-cols-3 gap-2 tabular-nums">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-muted">
                          Total Affected
                        </p>
                        <p className="text-[14px] font-semibold text-foreground">
                          {impactQuery.data.summary.totalAffected}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-muted">
                          Direct / Indirect
                        </p>
                        <p className="text-[14px] font-semibold text-foreground">
                          {impactQuery.data.summary.directlyAffected} /{" "}
                          {impactQuery.data.summary.indirectlyAffected}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-muted">
                          Max Depth
                        </p>
                        <p className="text-[14px] font-semibold text-foreground">
                          {impactQuery.data.summary.maximumDepth} hops
                        </p>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div>
                <Label htmlFor="sim-severity">Incident Severity</Label>
                <Select
                  id="sim-severity"
                  className="mt-1.5"
                  {...form.register("severity")}
                >
                  {INCIDENT_SEVERITIES.map((severity: IncidentSeverity) => (
                    <option key={severity} value={severity}>
                      {formatIncidentSeverityLabel(severity)}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <Label htmlFor="sim-description">Scenario Description (optional)</Label>
                <Textarea
                  id="sim-description"
                  rows={3}
                  className="mt-1.5"
                  placeholder="Optional drill context recorded on the generated simulation incident..."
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
                  className="flex flex-col gap-1.5 rounded-lg border border-danger-border bg-danger-soft/50 px-3 py-2 text-[12px] text-danger"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{serverError}</span>
                  </div>
                  {activeIdToLink ? (
                    <Link
                      to={`/simulations/${activeIdToLink}`}
                      onClick={() => onOpenChange(false)}
                      className="ml-6 font-medium text-primary underline underline-offset-2"
                    >
                      View active simulation
                    </Link>
                  ) : null}
                </div>
              ) : null}

              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={startMutation.isPending}
                  onClick={() => onOpenChange(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={startMutation.isPending}
                >
                  <Zap aria-hidden="true" className="h-3.5 w-3.5" />
                  Start Simulation
                </Button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function StartSimulationDialog({
  open,
  onOpenChange,
  defaultResourceId = "",
  defaultResourceName,
  onStarted,
}: StartSimulationDialogProps) {
  if (!open) {
    return null;
  }

  return (
    <StartSimulationDialogContent
      key={defaultResourceId || "new-simulation"}
      onOpenChange={onOpenChange}
      defaultResourceId={defaultResourceId}
      defaultResourceName={defaultResourceName}
      onStarted={onStarted}
    />
  );
}
