import {
  INCIDENT_STATUSES,
  MAX_INCIDENT_TIMELINE_EVENTS,
  updateIncidentStatusSchema,
  type IncidentStatus,
} from "@infralens/shared";
import * as Dialog from "@radix-ui/react-dialog";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Card, CardContent } from "@/components/ui/Card.tsx";
import { IconButton } from "@/components/ui/IconButton.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { Textarea } from "@/components/ui/Textarea.tsx";
import { getErrorCode, getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { cn } from "@/lib/utils/cn.ts";
import { formatIncidentStatusLabel } from "@/lib/utils/formatters.ts";
import { useTransitionIncidentStatusMutation } from "../hooks/useIncidents.ts";
import type { IncidentDto } from "../types/incident.ts";

const STATUS_STEP_ORDER: readonly IncidentStatus[] = INCIDENT_STATUSES;

export interface IncidentLifecycleBarProps {
  incident: IncidentDto;
}

export function IncidentLifecycleBar({ incident }: IncidentLifecycleBarProps) {
  const transitionMutation = useTransitionIncidentStatusMutation();

  const [actionDialog, setActionDialog] = useState<
    null | "INVESTIGATING" | "MITIGATED" | "RESOLVED" | "REOPEN"
  >(null);
  const [reason, setReason] = useState("");
  const [resolutionSummary, setResolutionSummary] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const openModal = (mode: "INVESTIGATING" | "MITIGATED" | "RESOLVED" | "REOPEN") => {
    setReason("");
    setResolutionSummary("");
    setErrorMessage(null);
    setActionDialog(mode);
  };

  const remainingSlots = MAX_INCIDENT_TIMELINE_EVENTS - incident.timeline.length;
  // Reopening from RESOLVED needs 3 slots (reopen + mitigate + resolve).
  const canReopenByCapacity = remainingSlots >= 3;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!actionDialog) {
      return;
    }

    setErrorMessage(null);
    const trimmedReason = reason.trim();
    const trimmedResolution = resolutionSummary.trim();

    if (actionDialog === "RESOLVED" && trimmedResolution.length < 10) {
      setErrorMessage(
        "Resolution summary must be at least 10 characters when resolving an incident.",
      );
      return;
    }

    if (actionDialog === "REOPEN" && trimmedReason.length === 0) {
      setErrorMessage("A reopen reason is required when reopening a resolved incident.");
      return;
    }

    const nextStatus: IncidentStatus =
      actionDialog === "REOPEN" ? "INVESTIGATING" : actionDialog;

    const candidatePayload = {
      status: nextStatus,
      ...(actionDialog === "REOPEN" ? { reason: trimmedReason } : {}),
      ...(actionDialog === "RESOLVED" ? { resolutionSummary: trimmedResolution } : {}),
    };

    const parsed = updateIncidentStatusSchema.safeParse(candidatePayload);
    if (!parsed.success) {
      setErrorMessage(parsed.error.issues[0]?.message ?? "Invalid transition payload.");
      return;
    }

    try {
      const updated = await transitionMutation.mutateAsync({
        incidentId: incident.id,
        payload: parsed.data,
      });

      toast.success(
        `Incident ${updated.incidentNumber} transitioned to ${formatIncidentStatusLabel(updated.status)}.`,
        { id: "incident-lifecycle" },
      );
      setActionDialog(null);
    } catch (error) {
      const code = getErrorCode(error);
      setErrorMessage(getFriendlyErrorMessage(error));
      if (code === "CONCURRENT_STATUS_TRANSITION") {
        toast.warning(getFriendlyErrorMessage(error));
      }
    }
  };

  const currentIdx = STATUS_STEP_ORDER.indexOf(incident.status);

  return (
    <>
      <Card>
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="text-[14px] font-semibold text-foreground">
                Incident Lifecycle
              </h2>
              <p className="text-[12px] text-foreground-secondary">
                Strict operational workflow: Open -&gt; Investigating -&gt; Mitigated
                -&gt; Resolved.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={remainingSlots <= 3 ? "warning" : "neutral"}>
                Timeline: {incident.timeline.length}/{MAX_INCIDENT_TIMELINE_EVENTS}
              </Badge>

              {incident.status === "OPEN" ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => openModal("INVESTIGATING")}
                >
                  Start Investigation
                </Button>
              ) : null}

              {incident.status === "INVESTIGATING" ? (
                <Button type="button" size="sm" onClick={() => openModal("MITIGATED")}>
                  <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
                  Mark Mitigated
                </Button>
              ) : null}

              {incident.status === "MITIGATED" ? (
                <Button type="button" size="sm" onClick={() => openModal("RESOLVED")}>
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                  Resolve Incident
                </Button>
              ) : null}

              {incident.status === "RESOLVED" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!canReopenByCapacity}
                  title={
                    canReopenByCapacity
                      ? undefined
                      : "Insufficient remaining timeline capacity to reopen safely"
                  }
                  onClick={() => openModal("REOPEN")}
                >
                  <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                  Reopen Incident
                </Button>
              ) : null}
            </div>
          </div>

          <ol
            aria-label="Incident lifecycle progress"
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          >
            {STATUS_STEP_ORDER.map((step, idx) => {
              const reached = idx <= currentIdx;
              const isCurrent = step === incident.status;
              return (
                <li
                  key={step}
                  className={cn(
                    "flex items-center justify-between rounded-lg border px-3 py-2 text-[12px]",
                    isCurrent
                      ? "border-primary bg-primary-soft/50 font-semibold text-foreground"
                      : reached
                        ? "border-success-border/60 bg-success-soft/25 text-foreground"
                        : "border-border-subtle bg-elevated/35 text-muted",
                  )}
                >
                  <span>{formatIncidentStatusLabel(step)}</span>
                  {idx < STATUS_STEP_ORDER.length - 1 ? (
                    <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 opacity-60" />
                  ) : null}
                </li>
              );
            })}
          </ol>

          {incident.status === "RESOLVED" && !canReopenByCapacity ? (
            <p className="text-[12px] text-warning">
              This incident has {remainingSlots} timeline slot(s) remaining (3 slots are
              required to reopen and guarantee subsequent mitigation and resolution
              events).
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Dialog.Root
        open={Boolean(actionDialog)}
        onOpenChange={(open) => {
          if (!open) {
            setActionDialog(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px]" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-surface p-5 text-foreground shadow-2xl focus:outline-none">
            <div className="flex items-start justify-between gap-4">
              <div>
                <Dialog.Title className="text-[15px] font-semibold">
                  {actionDialog === "INVESTIGATING"
                    ? "Start Investigation"
                    : actionDialog === "MITIGATED"
                      ? "Mark Incident Mitigated"
                      : actionDialog === "RESOLVED"
                        ? "Resolve Incident"
                        : "Reopen Incident"}
                </Dialog.Title>
                <Dialog.Description className="mt-1 text-[12px] text-foreground-secondary">
                  {actionDialog === "RESOLVED"
                    ? "Resolving computes MTTR and records your resolution summary on the incident."
                    : actionDialog === "REOPEN"
                      ? "Reopening returns the incident to INVESTIGATING while preserving the original opened timestamp and timeline."
                      : "Transitions incident state and appends a structured event to the timeline. Use Investigation Notes for free-form commentary."}
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <IconButton
                  aria-label="Close status transition dialog"
                  size="sm"
                  variant="ghost"
                >
                  <X aria-hidden="true" className="h-4 w-4" />
                </IconButton>
              </Dialog.Close>
            </div>

            <form
              onSubmit={(event) => void handleSubmit(event)}
              className="mt-4 space-y-4"
            >
              {actionDialog === "RESOLVED" ? (
                <div>
                  <Label htmlFor="lifecycle-resolution-summary">
                    Resolution Summary (10–2000 characters)
                  </Label>
                  <Textarea
                    id="lifecycle-resolution-summary"
                    rows={4}
                    value={resolutionSummary}
                    onChange={(event) => setResolutionSummary(event.target.value)}
                    placeholder="Document confirmed root cause fix, verification steps, and permanent remediation..."
                    className="mt-1.5"
                    required
                  />
                </div>
              ) : null}

              {actionDialog === "REOPEN" ? (
                <div>
                  <Label htmlFor="lifecycle-reopen-reason">
                    Reopen Reason (required, 1–1000 characters)
                  </Label>
                  <Textarea
                    id="lifecycle-reopen-reason"
                    rows={3}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Explain why this incident needs further investigation..."
                    className="mt-1.5"
                    required
                  />
                </div>
              ) : null}

              {errorMessage ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-soft/50 px-3 py-2 text-[12px] text-danger"
                >
                  <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              ) : null}

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={transitionMutation.isPending}
                  onClick={() => setActionDialog(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" loading={transitionMutation.isPending}>
                  Confirm Transition
                </Button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
