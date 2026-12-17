import app from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import {
  bindShutdownStateChecker,
  createLifecycleManager,
} from "./services/lifecycle.service.js";

async function startServer(): Promise<void> {
  const lifecycle = createLifecycleManager({
    disconnectDatabase,
    timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    setExitCode: (code: number) => {
      process.exitCode = code;
    },
    onForceExit: (code: number) => {
      process.exitCode = code;
      process.exit(code);
    },
  });

  bindShutdownStateChecker(() => lifecycle.isShuttingDown());
  lifecycle.registerSignalHandlers();

  try {
    await connectDatabase();

    if (lifecycle.isShuttingDown()) {
      await lifecycle.initiateShutdown("STARTUP_INTERRUPTED");
      return;
    }

    const server = app.listen(env.PORT);
    lifecycle.attachServer(server);

    server.on("listening", () => {
      lifecycle.markRunning();
      logger.info(
        {
          port: env.PORT,
          environment: env.NODE_ENV,
        },
        "InfraLens API started successfully",
      );
    });

    server.on("error", async (error: Error) => {
      logger.fatal({ errorName: error.name }, "HTTP server failed to start");

      lifecycle.cleanupSignalHandlers();
      await disconnectDatabase();
      process.exitCode = 1;
    });
  } catch (error) {
    logger.fatal(
      {
        errorName: error instanceof Error ? error.name : "UnknownError",
      },
      "Application startup failed",
    );

    lifecycle.cleanupSignalHandlers();
    await disconnectDatabase().catch(() => undefined);
    process.exitCode = 1;
  }
}

void startServer();
