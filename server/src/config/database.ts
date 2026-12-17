import mongoose from "mongoose";
import dns from "node:dns";
import { isApplicationShuttingDown } from "../services/lifecycle.service.js";
import { env } from "./env.js";
import { logger } from "./logger.js";

export interface ConnectDatabaseOptions {
  uri?: string;
  dbName?: string;
}

export const DEFAULT_DATABASE_PING_TIMEOUT_MS = 2000;

let listenersRegistered = false;
let intentionalDisconnect = false;
let inFlightConnect: Promise<void> | null = null;
let inFlightDisconnect: Promise<void> | null = null;
let inFlightPing: Promise<boolean> | null = null;
let activeDriverPing: Promise<boolean> | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function registerDatabaseEventListeners(): void {
  if (listenersRegistered) {
    return;
  }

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
    if (intentionalDisconnect) {
      logger.info("MongoDB disconnected intentionally");
      return;
    }

    logger.warn("MongoDB disconnected unexpectedly");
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

  listenersRegistered = true;
}

registerDatabaseEventListeners();

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

export async function connectDatabase(
  options: ConnectDatabaseOptions = {},
): Promise<void> {
  registerDatabaseEventListeners();

  if (isApplicationShuttingDown()) {
    throw new Error("Cannot connect to MongoDB during application shutdown");
  }

  if (isDatabaseConnected()) {
    return;
  }

  if (inFlightConnect) {
    return inFlightConnect;
  }

  const targetUri = options.uri ?? env.MONGODB_URI;
  const targetDbName = options.dbName ?? env.MONGODB_DB_NAME;

  intentionalDisconnect = false;

  if (env.DNS_SERVERS?.trim()) {
    const servers = env.DNS_SERVERS.split(",")
      .map((server) => server.trim())
      .filter(Boolean);

    dns.setServers(servers);

    logger.info("Custom DNS configuration enabled");
  }

  inFlightConnect = mongoose
    .connect(targetUri, {
      dbName: targetDbName,
      maxPoolSize: 10,
    })
    .then(() => undefined)
    .finally(() => {
      inFlightConnect = null;
    });

  return inFlightConnect;
}

export async function disconnectDatabase(): Promise<void> {
  if (inFlightDisconnect) {
    return inFlightDisconnect;
  }

  const state = mongoose.connection.readyState;
  if (state === 0 || state === 99) {
    return;
  }

  intentionalDisconnect = true;

  inFlightDisconnect = mongoose
    .disconnect()
    .then(() => {
      logger.info("MongoDB connection closed");
    })
    .finally(() => {
      inFlightDisconnect = null;
    });

  return inFlightDisconnect;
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

  const trackedDriverPing = pingPromise.finally(() => {
    if (activeDriverPing === trackedDriverPing) {
      activeDriverPing = null;
    }
  });
  activeDriverPing = trackedDriverPing;

  const timeoutPromise = new Promise<boolean>((resolve) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      logger.warn({ timeoutMs }, "MongoDB readiness ping exceeded response deadline");
      resolve(false);
    }, timeoutMs);
  });

  try {
    return await Promise.race([trackedDriverPing, timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

/**
 * Verifies active MongoDB readiness using a bounded ping command.
 * Concurrent calls share a single in-flight probe, and stalled timed-out
 * driver pings block additional ping stacking until settled.
 */
export async function pingDatabase(
  timeoutMs = DEFAULT_DATABASE_PING_TIMEOUT_MS,
): Promise<boolean> {
  if (isApplicationShuttingDown() || !isDatabaseConnected() || !mongoose.connection.db) {
    return false;
  }

  if (inFlightPing) {
    return inFlightPing;
  }

  if (activeDriverPing) {
    return false;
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
