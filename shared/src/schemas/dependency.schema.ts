import { z } from "zod";
import { resourceIdSchema } from "./resource.schema.js";

export const IMPACT_TYPES = ["DIRECT", "INDIRECT"] as const;

export const impactTypeSchema = z.enum(IMPACT_TYPES);

export type ImpactType = z.infer<typeof impactTypeSchema>;

export const createDependencySchema = z.strictObject({
  dependencyId: resourceIdSchema,
});

export type CreateDependencyInput = z.infer<typeof createDependencySchema>;
