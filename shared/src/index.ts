import { z } from "zod";

export const resourceStatusSchema = z.enum(["HEALTHY", "WARNING", "CRITICAL", "UNKNOWN"]);

export type ResourceStatus = z.infer<typeof resourceStatusSchema>;

export * from "./schemas/auth.schema.js";
