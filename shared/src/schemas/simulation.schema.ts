import { z } from "zod";
import { incidentSeveritySchema } from "./incident.schema.js";
import { resourceIdSchema } from "./resource.schema.js";

export const SIMULATION_STATUSES = ["ACTIVE", "RECOVERED"] as const;
export const SIMULATION_TYPES = ["RESOURCE_FAILURE"] as const;
export const SIMULATION_OVERLAY_STATES = ["FAILED", "IMPACTED", "UNAFFECTED"] as const;

export const simulationStatusSchema = z.enum(SIMULATION_STATUSES);
export const simulationTypeSchema = z.enum(SIMULATION_TYPES);
export const simulationOverlayStateSchema = z.enum(SIMULATION_OVERLAY_STATES);

export type SimulationStatus = z.infer<typeof simulationStatusSchema>;
export type SimulationType = z.infer<typeof simulationTypeSchema>;
export type SimulationOverlayState = z.infer<typeof simulationOverlayStateSchema>;

const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;

export const simulationIdSchema = z
  .string()
  .trim()
  .regex(OBJECT_ID_PATTERN, "Invalid simulation identifier")
  .transform((id) => id.toLowerCase());

export const createSimulationSchema = z.strictObject({
  resourceId: resourceIdSchema,
  severity: incidentSeveritySchema.default("P1"),
  description: z
    .string()
    .trim()
    .min(10, "Simulation description must be at least 10 characters")
    .max(2000, "Simulation description must not exceed 2000 characters")
    .optional(),
});

export const recoverSimulationSchema = z.strictObject({
  recoveryNote: z
    .string()
    .trim()
    .min(5, "Recovery note must be at least 5 characters")
    .max(1000, "Recovery note must not exceed 1000 characters")
    .optional()
    .default("Simulated failure recovered."),
});

export const simulationQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  status: simulationStatusSchema.optional(),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

export type CreateSimulationInput = z.infer<typeof createSimulationSchema>;
export type RecoverSimulationInput = z.infer<typeof recoverSimulationSchema>;
export type SimulationQueryInput = z.infer<typeof simulationQuerySchema>;
