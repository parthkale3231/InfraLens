import { z } from "zod";
import { resourceIdSchema } from "./resource.schema.js";

export const INCIDENT_SEVERITIES = ["P1", "P2", "P3", "P4"] as const;
export const INCIDENT_STATUSES = [
  "OPEN",
  "INVESTIGATING",
  "MITIGATED",
  "RESOLVED",
] as const;
export const INCIDENT_SOURCES = ["MANUAL", "SIMULATION"] as const;
export const INCIDENT_TIMELINE_EVENT_TYPES = [
  "INCIDENT_CREATED",
  "INVESTIGATION_STARTED",
  "NOTE_ADDED",
  "INCIDENT_MITIGATED",
  "INCIDENT_RESOLVED",
  "INCIDENT_REOPENED",
] as const;

export const MAX_INCIDENT_SNAPSHOT_AFFECTED_RESOURCES = 500;
export const MAX_INCIDENT_TIMELINE_EVENTS = 200;

export const incidentSeveritySchema = z.enum(INCIDENT_SEVERITIES);
export const incidentStatusSchema = z.enum(INCIDENT_STATUSES);
export const incidentSourceSchema = z.enum(INCIDENT_SOURCES);
export const incidentTimelineEventTypeSchema = z.enum(INCIDENT_TIMELINE_EVENT_TYPES);

export type IncidentSeverity = z.infer<typeof incidentSeveritySchema>;
export type IncidentStatus = z.infer<typeof incidentStatusSchema>;
export type IncidentSource = z.infer<typeof incidentSourceSchema>;
export type IncidentTimelineEventType = z.infer<typeof incidentTimelineEventTypeSchema>;

const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;

export const incidentIdSchema = z
  .string()
  .trim()
  .regex(OBJECT_ID_PATTERN, "Invalid incident identifier")
  .transform((id) => id.toLowerCase());

export const createIncidentSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .min(5, "Incident title must be at least 5 characters")
    .max(150, "Incident title must not exceed 150 characters"),
  description: z
    .string()
    .trim()
    .min(10, "Incident description must be at least 10 characters")
    .max(2000, "Incident description must not exceed 2000 characters"),
  severity: incidentSeveritySchema,
  originResourceId: resourceIdSchema,
});

export const updateIncidentStatusSchema = z
  .strictObject({
    status: incidentStatusSchema,
    resolutionSummary: z
      .string()
      .trim()
      .min(10, "Resolution summary must be at least 10 characters")
      .max(2000, "Resolution summary must not exceed 2000 characters")
      .optional(),
    reason: z
      .string()
      .trim()
      .min(1, "Reopen reason is required")
      .max(1000, "Reopen reason must not exceed 1000 characters")
      .optional(),
  })
  .superRefine((payload, ctx) => {
    if (payload.status !== "RESOLVED" && payload.resolutionSummary !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["resolutionSummary"],
        message: "Resolution summary can only be provided when resolving an incident",
      });
    }

    if (payload.status !== "INVESTIGATING" && payload.reason !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Reopen reason can only be provided when transitioning to INVESTIGATING",
      });
    }
  });

export const createIncidentNoteSchema = z.strictObject({
  message: z
    .string()
    .trim()
    .min(1, "Investigation note is required")
    .max(1000, "Investigation note must not exceed 1000 characters"),
});

export const incidentQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  search: z
    .string()
    .trim()
    .max(100, "Search query must not exceed 100 characters")
    .transform((value) => (value.length > 0 ? value : undefined))
    .optional(),
  severity: incidentSeveritySchema.optional(),
  status: incidentStatusSchema.optional(),
  source: incidentSourceSchema.optional(),
  originResourceId: resourceIdSchema.optional(),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

export const incidentStatsQuerySchema = z.strictObject({
  source: incidentSourceSchema.optional(),
});

export type CreateIncidentInput = z.infer<typeof createIncidentSchema>;
export type UpdateIncidentStatusInput = z.infer<typeof updateIncidentStatusSchema>;
export type CreateIncidentNoteInput = z.infer<typeof createIncidentNoteSchema>;
export type IncidentQueryInput = z.infer<typeof incidentQuerySchema>;
export type IncidentStatsQueryInput = z.infer<typeof incidentStatsQuerySchema>;
