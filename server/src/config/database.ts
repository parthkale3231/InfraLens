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

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}
