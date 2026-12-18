import {
  INCIDENT_STATUSES,
  MAX_INCIDENT_TIMELINE_EVENTS,
  type IncidentStatus,
  type IncidentTimelineEventType,
} from "@infralens/shared";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Flame,
  MessageSquarePlus,
  RotateCcw,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { Textarea } from "@/components/ui/Textarea.tsx";
import { useCurrentUser } from "@/features/auth/hooks/useCurrentUser.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { formatTimelineEventLabel, truncateId } from "@/lib/utils/formatters.ts";
import { useAddInvestigationNoteMutation } from "../hooks/useIncidents.ts";
import type { IncidentTimelineEventDto } from "../types/incident.ts";

const EVENT_ICONS: Readonly<Record<IncidentTimelineEventType, typeof Flame>> = {
  INCIDENT_CREATED: Flame,
  INVESTIGATION_STARTED: Clock,
  NOTE_ADDED: MessageSquarePlus,
  INCIDENT_MITIGATED: Clock,
  INCIDENT_RESOLVED: CheckCircle2,
  INCIDENT_REOPENED: RotateCcw,
};

function getReservedSlotsForStatus(status: IncidentStatus): number {
  const map: Record<IncidentStatus, number> = {
    OPEN: 3,
    INVESTIGATING: 2,
    MITIGATED: 1,
    RESOLVED: 0,
  };
  return INCIDENT_STATUSES.includes(status) ? map[status] : 0;
}

export interface IncidentTimelinePanelProps {
  incidentId: string;
  incidentStatus: IncidentStatus;
  timeline: readonly IncidentTimelineEventDto[];
}

export function IncidentTimelinePanel({
  incidentId,
  incidentStatus,
  timeline,
}: IncidentTimelinePanelProps) {
  const { data: currentUser } = useCurrentUser();
  const noteMutation = useAddInvestigationNoteMutation();

  const [message, setMessage] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);

  const reservedSlots = getReservedSlotsForStatus(incidentStatus);
  const noteCapacityLimit = MAX_INCIDENT_TIMELINE_EVENTS - reservedSlots;
  const noteSlotsAvailable = timeline.length < noteCapacityLimit;

  const handleAddNote = async (event: React.FormEvent) => {
    event.preventDefault();
    setNoteError(null);

    const trimmed = message.trim();
    if (trimmed.length === 0) {
      setNoteError("Investigation note cannot be empty.");
      return;
    }
    if (trimmed.length > 1000) {
      setNoteError("Investigation note must not exceed 1000 characters.");
      return;
    }

    try {
      await noteMutation.mutateAsync({ incidentId, message: trimmed });
      setMessage("");
      toast.success("Investigation note added to timeline.", { id: "incident-note" });
    } catch (error) {
      setNoteError(getFriendlyErrorMessage(error));
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Add Investigation Note</CardTitle>
            <span className="text-[11px] text-foreground-secondary tabular-nums">
              {reservedSlots > 0
                ? `${reservedSlots} lifecycle slot(s) reserved`
                : "No reserved lifecycle slots"}
            </span>
          </div>
        </CardHeader>
        <CardContent>
          {!noteSlotsAvailable ? (
            <div
              role="status"
              className="rounded-lg border border-warning-border bg-warning-soft/45 px-3 py-2.5 text-[12px] text-foreground"
            >
              Timeline note capacity reached ({timeline.length}/
              {MAX_INCIDENT_TIMELINE_EVENTS}
              ). Remaining slots are reserved for lifecycle transitions (mitigation and
              resolution).
            </div>
          ) : (
            <form onSubmit={(event) => void handleAddNote(event)} className="space-y-3">
              <div>
                <Label htmlFor="investigation-note-input" className="sr-only">
                  Investigation note
                </Label>
                <Textarea
                  id="investigation-note-input"
                  rows={3}
                  maxLength={1000}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  placeholder="Record findings, hypotheses, affected queries, or mitigation observations..."
                />
                <div className="mt-1 flex items-center justify-between text-[11px] text-muted">
                  <span>Supports 1–1000 characters</span>
                  <span className="tabular-nums">{message.trim().length}/1000</span>
                </div>
              </div>

              {noteError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-soft/50 px-3 py-2 text-[12px] text-danger"
                >
                  <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{noteError}</span>
                </div>
              ) : null}

              <div className="flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  loading={noteMutation.isPending}
                  disabled={message.trim().length === 0}
                >
                  <MessageSquarePlus aria-hidden="true" className="h-3.5 w-3.5" />
                  Add Note
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Chronological Timeline</CardTitle>
            <Badge variant="neutral">{timeline.length} events</Badge>
          </div>
        </CardHeader>
        <CardContent>
          {timeline.length === 0 ? (
            <p className="text-[13px] text-foreground-secondary">
              No timeline events recorded.
            </p>
          ) : (
            <ol className="space-y-3">
              {timeline.map((item) => {
                const Icon = EVENT_ICONS[item.type] ?? Clock;
                const actorLabel =
                  currentUser && item.actorId === currentUser.id
                    ? currentUser.name
                    : `Operator (${truncateId(item.actorId)})`;

                return (
                  <li
                    key={item.id}
                    className="rounded-lg border border-border-subtle bg-elevated/35 p-3.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md border border-border bg-surface text-foreground-secondary">
                          <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                        </span>
                        <span className="text-[13px] font-semibold text-foreground">
                          {formatTimelineEventLabel(item.type)}
                        </span>
                        {item.previousStatus && item.newStatus ? (
                          <span className="inline-flex items-center gap-1 rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-foreground-secondary">
                            <span>{item.previousStatus}</span>
                            <ArrowRight aria-hidden="true" className="h-3 w-3" />
                            <span className="text-foreground">{item.newStatus}</span>
                          </span>
                        ) : null}
                      </div>

                      <div className="text-right text-[11px] text-foreground-secondary">
                        <RelativeTime value={item.timestamp} mode="datetime" />
                        <p className="mt-0.5">{actorLabel}</p>
                      </div>
                    </div>

                    <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-foreground">
                      {item.message}
                    </p>
                  </li>
                );
              })}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
