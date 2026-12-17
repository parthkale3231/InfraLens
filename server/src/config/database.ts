import mongoose from "mongoose";
import dns from "node:dns";
import { env } from "./env.js";
import { logger } from "./logger.js";

mongoose.connection.on("connected", () => {
  logger.info(
    {
      database: mongoose.connection.name,
      status: mongoose.connection.readyState,
    },
    "MongoDB connected successfully",
  );
});

mongoose.connection.on("disconnected", () => {
  logger.warn("MongoDB disconnected");
});

mongoose.connection.on("error", (error: Error) => {
  const dbError = error as NodeJS.ErrnoException;

  logger.error(
    {
      errorName: dbError.name,
      errorCode: dbError.code,
      syscall: dbError.syscall,
    },
    "MongoDB connection error",
  );
});

export async function connectDatabase(): Promise<void> {
  if (env.DNS_SERVERS?.trim()) {
    const servers = env.DNS_SERVERS.split(",")
      .map((server) => server.trim())
      .filter(Boolean);

    dns.setServers(servers);

    logger.info("Custom DNS configuration enabled");
  }

  await mongoose.connect(env.MONGODB_URI, {
    dbName: env.MONGODB_DB_NAME,
    maxPoolSize: 10,
  });
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();

  logger.info("MongoDB connection closed");
}

export const DEFAULT_DATABASE_PING_TIMEOUT_MS = 2000;

let inFlightPing: Promise<boolean> | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

async function executeDatabasePing(timeoutMs: number): Promise<boolean> {
  const db = mongoose.connection.db;
  if (!db) {
    return false;
  }

  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const pingPromise = Promise.resolve()
    .then(() => db.command({ ping: 1 }, { signal: controller.signal }))
    .then((result) => isRecord(result) && result["ok"] === 1)
    .catch((error: unknown) => {
      if (!controller.signal.aborted) {
        logger.warn(
          {
            errorName: error instanceof Error ? error.name : "UnknownError",
          },
          "MongoDB readiness ping failed",
        );
      }

      return false;
    });

  const timeoutPromise = new Promise<boolean>((resolve) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      logger.warn({ timeoutMs }, "MongoDB readiness ping exceeded response deadline");
      resolve(false);
    }, timeoutMs);
  });

  try {
    return await Promise.race([pingPromise, timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

/**
 * Verifies active MongoDB readiness using a bounded ping command.
 * Concurrent calls share a single in-flight probe to avoid ping accumulation.
 */
export async function pingDatabase(
  timeoutMs = DEFAULT_DATABASE_PING_TIMEOUT_MS,
): Promise<boolean> {
  if (!isDatabaseConnected() || !mongoose.connection.db) {
    return false;
  }

  if (inFlightPing) {
    return inFlightPing;
  }

  const effectiveTimeoutMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_DATABASE_PING_TIMEOUT_MS;

  inFlightPing = executeDatabasePing(effectiveTimeoutMs).finally(() => {
    inFlightPing = null;
  });

  return inFlightPing;
}
