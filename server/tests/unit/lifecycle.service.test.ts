import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createLifecycleManager,
  type HttpServerLike,
  type ProcessSignalSource,
} from "../../src/services/lifecycle.service.js";

function createSignalEmitter(): ProcessSignalSource & EventEmitter {
  return new EventEmitter() as ProcessSignalSource & EventEmitter;
}

function createMockServer(options?: {
  listening?: boolean;
  closeError?: Error;
  hangClose?: boolean;
}): HttpServerLike & {
  closeMock: ReturnType<typeof vi.fn>;
  closeIdleMock: ReturnType<typeof vi.fn>;
  closeAllMock: ReturnType<typeof vi.fn>;
} {
  const closeIdleMock = vi.fn();
  const closeAllMock = vi.fn();
  const closeMock = vi.fn((callback?: (err?: Error) => void) => {
    if (options?.hangClose) {
      return;
    }

    callback?.(options?.closeError);
  });

  return {
    listening: options?.listening ?? true,
    close: closeMock,
    closeIdleConnections: closeIdleMock,
    closeAllConnections: closeAllMock,
    closeMock,
    closeIdleMock,
    closeAllMock,
  };
}

describe("lifecycle.service", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("initiates shutdown on SIGTERM, updates readiness, drains HTTP before DB, and cleans up listeners", async () => {
    const signalEmitter = createSignalEmitter();
    const order: string[] = [];
    const server = createMockServer();
    server.closeMock.mockImplementation((cb?: (err?: Error) => void) => {
      order.push("http.close");
      cb?.();
    });
    const disconnectDatabase = vi.fn(async () => {
      order.push("db.disconnect");
    });
    const setExitCode = vi.fn();

    const lifecycle = createLifecycleManager({
      disconnectDatabase,
      signalSource: signalEmitter,
      setExitCode,
    });

    lifecycle.attachServer(server);
    lifecycle.markRunning();
    expect(lifecycle.getState()).toBe("RUNNING");
    expect(lifecycle.isShuttingDown()).toBe(false);

    lifecycle.registerSignalHandlers();
    expect(signalEmitter.listenerCount("SIGTERM")).toBe(1);
    expect(signalEmitter.listenerCount("SIGINT")).toBe(1);

    signalEmitter.emit("SIGTERM");
    expect(lifecycle.isShuttingDown()).toBe(true);
    expect(lifecycle.getState()).toBe("SHUTTING_DOWN");

    await lifecycle.initiateShutdown("SIGTERM");

    expect(order).toEqual(["http.close", "db.disconnect"]);
    expect(server.closeIdleMock).toHaveBeenCalledTimes(1);
    expect(server.closeAllMock).not.toHaveBeenCalled();
    expect(disconnectDatabase).toHaveBeenCalledTimes(1);
    expect(setExitCode).toHaveBeenCalledWith(0);
    expect(lifecycle.getState()).toBe("STOPPED");
    expect(signalEmitter.listenerCount("SIGTERM")).toBe(0);
    expect(signalEmitter.listenerCount("SIGINT")).toBe(0);
  });

  it("initiates shutdown on SIGINT and prevents duplicate handler registration", async () => {
    const signalEmitter = createSignalEmitter();
    const disconnectDatabase = vi.fn(async () => undefined);

    const lifecycle = createLifecycleManager({
      disconnectDatabase,
      signalSource: signalEmitter,
    });

    lifecycle.registerSignalHandlers();
    lifecycle.registerSignalHandlers();

    expect(signalEmitter.listenerCount("SIGTERM")).toBe(1);
    expect(signalEmitter.listenerCount("SIGINT")).toBe(1);

    signalEmitter.emit("SIGINT");
    await lifecycle.initiateShutdown("SIGINT");

    expect(disconnectDatabase).toHaveBeenCalledTimes(1);
    expect(lifecycle.getState()).toBe("STOPPED");
  });

  it("keeps repeated shutdown calls idempotent and reuses the same promise", async () => {
    let resolveDb: (() => void) | undefined;
    const disconnectDatabase = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDb = resolve;
        }),
    );
    const server = createMockServer();

    const lifecycle = createLifecycleManager({ disconnectDatabase });
    lifecycle.attachServer(server);

    const first = lifecycle.initiateShutdown("SIGTERM");
    const second = lifecycle.initiateShutdown("SIGINT");

    expect(first).toBe(second);

    await vi.waitFor(() => {
      expect(disconnectDatabase).toHaveBeenCalledTimes(1);
    });
    resolveDb?.();
    await Promise.all([first, second]);

    expect(server.closeMock).toHaveBeenCalledTimes(1);
    expect(disconnectDatabase).toHaveBeenCalledTimes(1);
  });

  it("still disconnects MongoDB and sets non-zero exit code if HTTP server close fails", async () => {
    const server = createMockServer({
      closeError: new Error("HTTP close failure"),
    });
    const disconnectDatabase = vi.fn(async () => undefined);
    const setExitCode = vi.fn();

    const lifecycle = createLifecycleManager({
      disconnectDatabase,
      setExitCode,
    });
    lifecycle.attachServer(server);

    await lifecycle.initiateShutdown("SIGTERM");

    expect(disconnectDatabase).toHaveBeenCalledTimes(1);
    expect(setExitCode).toHaveBeenCalledWith(1);
    expect(lifecycle.getState()).toBe("STOPPED");
  });

  it("handles MongoDB disconnection failure safely and sets non-zero exit code", async () => {
    const server = createMockServer();
    const disconnectDatabase = vi.fn().mockRejectedValue(new Error("Disconnect failure"));
    const setExitCode = vi.fn();

    const lifecycle = createLifecycleManager({
      disconnectDatabase,
      setExitCode,
    });
    lifecycle.attachServer(server);

    await lifecycle.initiateShutdown("SIGTERM");

    expect(setExitCode).toHaveBeenCalledWith(1);
    expect(lifecycle.getState()).toBe("STOPPED");
  });

  it("forces connection closure and invokes onForceExit when shutdown timeout expires", async () => {
    vi.useFakeTimers();

    const server = createMockServer({ hangClose: true });
    const disconnectDatabase = vi.fn(async () => undefined);
    const setExitCode = vi.fn();
    const onForceExit = vi.fn();

    const lifecycle = createLifecycleManager({
      disconnectDatabase,
      timeoutMs: 2500,
      setExitCode,
      onForceExit,
    });
    lifecycle.attachServer(server);

    const shutdownPromise = lifecycle.initiateShutdown("SIGTERM");

    await vi.advanceTimersByTimeAsync(2500);
    await shutdownPromise;

    expect(server.closeAllMock).toHaveBeenCalledTimes(1);
    expect(setExitCode).toHaveBeenCalledWith(1);
    expect(onForceExit).toHaveBeenCalledWith(1);
    expect(lifecycle.getState()).toBe("STOPPED");
  });

  it("clears the shutdown timeout timer after a fast clean shutdown", async () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

    const server = createMockServer();
    const disconnectDatabase = vi.fn(async () => undefined);

    const lifecycle = createLifecycleManager({
      disconnectDatabase,
      timeoutMs: 5000,
    });
    lifecycle.attachServer(server);

    await lifecycle.initiateShutdown("SIGTERM");

    expect(clearTimeoutSpy).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
