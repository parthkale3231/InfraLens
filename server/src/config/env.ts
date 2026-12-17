import dotenv from "dotenv";
import { z } from "zod";

if (process.env.NODE_ENV !== "test" && process.env.VITEST !== "true") {
  dotenv.config();
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  PORT: z.coerce.number().int().min(1).max(65535).default(5000),

  CLIENT_URL: z.url().default("http://localhost:5173"),

  MONGODB_URI: z
    .string()
    .trim()
    .regex(/^mongodb(\+srv)?:\/\/.+/, "Invalid MongoDB connection string"),

  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  MONGODB_DB_NAME: z.string().trim().min(1, "Database name is required"),

  DNS_SERVERS: z.string().optional(),

  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(10000),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error("Invalid environment configuration");

  for (const issue of parsedEnv.error.issues) {
    console.error(`${issue.path.join(".")} - ${issue.message}`);
  }

  throw new Error("Environment validation failed");
}

export const env = parsedEnv.data;

export type Env = z.infer<typeof envSchema>;
