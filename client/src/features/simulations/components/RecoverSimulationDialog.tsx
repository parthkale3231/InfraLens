import { zodResolver } from "@hookform/resolvers/zod";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertCircle, CheckCircle2, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/Button.tsx";
import { IconButton } from "@/components/ui/IconButton.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { Textarea } from "@/components/ui/Textarea.tsx";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { useRecoverSimulationMutation } from "../hooks/useSimulations.ts";
import type { SimulationDto, SimulationRecoveryResult } from "../types/simulation.ts";

const recoverFormSchema = z.object({
  recoveryNote: z
    .string()
    .trim()
    .min(5, "Recovery note must be at least 5 characters")
    .max(1000, "Recovery note must not exceed 1000 characters"),
});

type RecoverFormValues = z.infer<typeof recoverFormSchema>;

export interface RecoverSimulationDialogProps {
  simulation: SimulationDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRecovered?: (result: SimulationRecoveryResult) => void;
}

function RecoverSimulationDialogContent({
  simulation,
  onOpenChange,
  onRecovered,
}: {
  simulation: SimulationDto;
  onOpenChange: (open: boolean) => void;
  onRecovered?: (result: SimulationRecoveryResult) => void;
}) {
  const recoverMutation = useRecoverSimulationMutation();
  const [serverError, setServerError] = useState<string | null>(null);
  const [recoveryResult, setRecoveryResult] = useState<SimulationRecoveryResult | null>(
    null,
  );

  const form = useForm<RecoverFormValues>({
    resolver: zodResolver(recoverFormSchema),
    defaultValues: {
      recoveryNote: "Simulated failure recovered.",
    },
  });

  const handleSubmit = form.handleSubmit(async (values) => {
    setServerError(null);

    try {
      const result = await recoverMutation.mutateAsync({
        simulationId: simulation.id,
        payload: { recoveryNote: values.recoveryNote },
      });

      setRecoveryResult(result);
      toast.success(
        result.timelineNoteAppended
          ? "Simulation recovered and timeline note recorded."
          : "Simulation recovered (incident timeline note limit was already reached).",
        { id: "simulation-recovered" },
      );
      onRecovered?.(result);
    } catch (error) {
      setServerError(getFriendlyErrorMessage(error));
    }
  });

  return (
    <Dialog.Root open onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-surface p-5 text-foreground shadow-2xl focus:outline-none">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="flex items-center gap-2 text-[16px] font-semibold">
                <RotateCcw aria-hidden="true" className="h-4 w-4 text-primary" />
                Recover Failure Simulation
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-[12px] text-foreground-secondary">
                Clear the simulated failure overlay on{" "}
                <strong className="text-foreground">
                  {simulation.targetResourceSnapshot.name}
                </strong>
                . Correlated incident{" "}
                <span className="font-mono">{simulation.incidentNumber}</span> remains
                preserved for post-drill review.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <IconButton aria-label="Close recovery dialog" size="sm" variant="ghost">
                <X aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Dialog.Close>
          </div>

          {recoveryResult ? (
            <div className="mt-4 space-y-4">
              <div className="rounded-lg border border-success-border bg-success-soft/50 p-3.5 text-[12px]">
                <div className="flex items-start gap-2 text-success">
                  <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-semibold">Simulation overlay cleared</p>
                    <p className="mt-1 text-foreground-secondary">
                      {recoveryResult.note}
                    </p>
                    {!recoveryResult.timelineNoteAppended ? (
                      <p className="mt-1 text-warning">
                        Incident timeline capacity was already full, so the extra note was
                        skipped without blocking recovery.
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button asChild variant="outline" size="sm">
                  <Link
                    to={`/incidents/${recoveryResult.simulation.incidentId}`}
                    onClick={() => onOpenChange(false)}
                  >
                    Continue incident investigation
                  </Link>
                </Button>
                <Button type="button" size="sm" onClick={() => onOpenChange(false)}>
                  Done
                </Button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={(event) => void handleSubmit(event)}
              className="mt-4 space-y-4"
            >
              <div>
                <Label htmlFor="sim-recovery-note">Recovery Note</Label>
                <Textarea
                  id="sim-recovery-note"
                  rows={3}
                  className="mt-1.5"
                  {...form.register("recoveryNote")}
                />
                {form.formState.errors.recoveryNote ? (
                  <p className="mt-1 text-[11px] text-danger">
                    {form.formState.errors.recoveryNote.message}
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

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={recoverMutation.isPending}
                  onClick={() => onOpenChange(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={recoverMutation.isPending}
                >
                  <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                  Confirm Recovery
                </Button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function RecoverSimulationDialog({
  simulation,
  open,
  onOpenChange,
  onRecovered,
}: RecoverSimulationDialogProps) {
  if (!open || !simulation) {
    return null;
  }

  return (
    <RecoverSimulationDialogContent
      key={simulation.id}
      simulation={simulation}
      onOpenChange={onOpenChange}
      onRecovered={onRecovered}
    />
  );
}
