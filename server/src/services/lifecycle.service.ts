import { logger } from "../config/logger.js";

export type ApplicationLifecycleState =
  "STARTING" | "RUNNING" | "SHUTTING_DOWN" | "STOPPED";

export interface HttpServerLike {
  readonly listening: boolean;
  close(callback?: (err?: Error) => void): unknown;
  closeIdleConnections?: () => void;
  closeAllConnections?: () => void;
}

export interface ProcessSignalSource {
  on(signal: "SIGTERM" | "SIGINT", listener: () => void): unknown;
  off(signal: "SIGTERM" | "SIGINT", listener: () => void): unknown;
}

export interface LifecycleManagerDependencies {
  disconnectDatabase: () => Promise<void>;
  timeoutMs?: number;
  signalSource?: ProcessSignalSource;
  setExitCode?: (code: number) => void;
  onForceExit?: (code: number) => void;
}

export interface LifecycleManager {
  getState(): ApplicationLifecycleState;
  isShuttingDown(): boolean;
  markRunning(): void;
  attachServer(server: HttpServerLike | null): void;
  registerSignalHandlers(): void;
  cleanupSignalHandlers(): void;
  initiateShutdown(reason: string): Promise<void>;
  resetForTests(): void;
}

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;
const FORCED_DB_CLEANUP_TIMEOUT_MS = 500;

async function drainHttpServer(server: HttpServerLike): Promise<void> {
  if (!server.listening) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    let idleInterval: ReturnType<typeof setInterval> | undefined;

    if (typeof server.closeIdleConnections === "function") {
      idleInterval = setInterval(() => {
        server.closeIdleConnections?.();
      }, 50);
      idleInterval.unref?.();
    }

    server.close((error?: Error) => {
      if (idleInterval !== undefined) {
        clearInterval(idleInterval);
      }

      if (error) {
        reject(error);
        return;
      }

      resolve();
    });

    server.closeIdleConnections?.();
  });
}

/**
 * Creates an isolated lifecycle coordinator for startup state, signal handling,
 * bounded HTTP draining, and MongoDB disconnection.
 */
export function createLifecycleManager(
  dependencies: LifecycleManagerDependencies,
): LifecycleManager {
  let state: ApplicationLifecycleState = "STARTING";
  let httpServer: HttpServerLike | null = null;
  let shutdownPromise: Promise<void> | null = null;
  let signalHandlersRegistered = false;

  const signalSource = dependencies.signalSource ?? process;
  const timeoutMs =
    dependencies.timeoutMs !== undefined &&
    Number.isInteger(dependencies.timeoutMs) &&
    dependencies.timeoutMs > 0
      ? dependencies.timeoutMs
      : DEFAULT_SHUTDOWN_TIMEOUT_MS;

  const onSigTerm = (): void => {
    void initiateShutdown("SIGTERM");
  };

  const onSigInt = (): void => {
    void initiateShutdown("SIGINT");
  };

  function cleanupSignalHandlers(): void {
    if (!signalHandlersRegistered) {
      return;
    }

    signalSource.off("SIGTERM", onSigTerm);
    signalSource.off("SIGINT", onSigInt);
    signalHandlersRegistered = false;
  }

  function registerSignalHandlers(): void {
    if (signalHandlersRegistered) {
      return;
    }

    signalSource.on("SIGTERM", onSigTerm);
    signalSource.on("SIGINT", onSigInt);
    signalHandlersRegistered = true;
  }

  async function runShutdownSequence(reason: string): Promise<void> {
    let hasError = false;
    let dbDisconnected = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    logger.info({ reason, timeoutMs }, "Graceful shutdown initiated");

    const shutdownWork = (async (): Promise<"COMPLETED"> => {
      if (httpServer) {
        try {
          await drainHttpServer(httpServer);
          logger.info("HTTP server drained and closed");
        } catch (error: unknown) {
          hasError = true;
          logger.error(
            {
              errorName: error instanceof Error ? error.name : "UnknownError",
            },
            "Failed to drain HTTP server cleanly",
          );
        }
      }

      try {
        await dependencies.disconnectDatabase();
        dbDisconnected = true;
      } catch (error: unknown) {
        hasError = true;
        logger.error(
          {
            errorName: error instanceof Error ? error.name : "UnknownError",
          },
          "Failed to disconnect MongoDB during shutdown",
        );
      }

      return "COMPLETED";
    })();

    // Ensure any late rejection after timeout cannot become an unhandled rejection.
    shutdownWork.catch(() => undefined);

    const timeoutPromise = new Promise<"TIMED_OUT">((resolve) => {
      timeoutId = setTimeout(() => {
        resolve("TIMED_OUT");
      }, timeoutMs);
    });

    try {
      const outcome = await Promise.race([shutdownWork, timeoutPromise]);

      if (outcome === "TIMED_OUT") {
        logger.error(
          { reason, timeoutMs },
          "Graceful shutdown exceeded deadline; forcing connection closure",
        );

        httpServer?.closeAllConnections?.();

        if (!dbDisconnected) {
          await Promise.race([
            dependencies.disconnectDatabase().catch(() => undefined),
            new Promise<void>((resolve) => {
              const cleanupTimer = setTimeout(resolve, FORCED_DB_CLEANUP_TIMEOUT_MS);
              cleanupTimer.unref?.();
            }),
          ]);
        }

        state = "STOPPED";
        cleanupSignalHandlers();
        dependencies.setExitCode?.(1);
        dependencies.onForceExit?.(1);
        return;
      }

      state = "STOPPED";
      cleanupSignalHandlers();

      if (hasError) {
        dependencies.setExitCode?.(1);
        logger.warn({ reason }, "Shutdown completed with errors");
      } else {
        dependencies.setExitCode?.(0);
        logger.info({ reason }, "Graceful shutdown completed");
      }
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    }
  }

  function initiateShutdown(reason: string): Promise<void> {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    state = "SHUTTING_DOWN";
    shutdownPromise = runShutdownSequence(reason);
    return shutdownPromise;
  }

  return {
    getState(): ApplicationLifecycleState {
      return state;
    },

    isShuttingDown(): boolean {
      return state === "SHUTTING_DOWN" || state === "STOPPED";
    },

    markRunning(): void {
      if (state === "STARTING") {
        state = "RUNNING";
      }
    },

    attachServer(server: HttpServerLike | null): void {
      httpServer = server;
    },

    registerSignalHandlers,
    cleanupSignalHandlers,
    initiateShutdown,

    resetForTests(): void {
      cleanupSignalHandlers();
      state = "STARTING";
      httpServer = null;
      shutdownPromise = null;
    },
  };
}

let activeShutdownChecker: () => boolean = () => false;

/**
 * Allows the server bootstrap or test suite to bind the active shutdown state
 * without introducing circular imports between health and server modules.
 */
export function bindShutdownStateChecker(checker: () => boolean): void {
  activeShutdownChecker = checker;
}

export function isApplicationShuttingDown(): boolean {
  return activeShutdownChecker();
}
