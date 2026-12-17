import app from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";

async function startServer(): Promise<void> {
  try {
    await connectDatabase();

    const server = app.listen(env.PORT);

    server.on("listening", () => {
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

    process.exitCode = 1;
  }
}

void startServer();
