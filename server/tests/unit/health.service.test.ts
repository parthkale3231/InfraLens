import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_DATABASE_PING_TIMEOUT_MS } from "../../src/config/database.js";
import { evaluateReadiness } from "../../src/services/health.service.js";

interface MockDbHandle {
  command: (
    command: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ) => Promise<Record<string, unknown>>;
}

function mockMongooseConnection(readyState: number, db: MockDbHandle | undefined): void {
  Object.defineProperty(mongoose.connection, "readyState", {
    configurable: true,
    get: () => readyState,
  });

  Object.defineProperty(mongoose.connection, "db", {
    configurable: true,
    get: () => db,
  });
}

function restoreMongooseConnection(): void {
  Reflect.deleteProperty(mongoose.connection, "readyState");
  Reflect.deleteProperty(mongoose.connection, "db");
}

describe("health.service evaluateReadiness", () => {
  afterEach(() => {
    restoreMongooseConnection();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("returns READY when MongoDB is connected and ping succeeds", async () => {
    const command = vi.fn().mockResolvedValue({ ok: 1 });
    mockMongooseConnection(1, { command });

    const result = await evaluateReadiness();

    expect(command).toHaveBeenCalledTimes(1);
    expect(command).toHaveBeenCalledWith(
      { ping: 1 },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(result).toEqual({
      ready: true,
      status: "READY",
      checks: {
        database: "UP",
      },
    });
  });

  it("returns NOT_READY when MongoDB is disconnected", async () => {
    const command = vi.fn().mockResolvedValue({ ok: 1 });
    mockMongooseConnection(0, { command });

    const result = await evaluateReadiness();

    expect(command).not.toHaveBeenCalled();
    expect(result).toEqual({
      ready: false,
      status: "NOT_READY",
      checks: {
        database: "DOWN",
      },
    });
  });

  it("returns NOT_READY when MongoDB is connecting", async () => {
    const command = vi.fn().mockResolvedValue({ ok: 1 });
    mockMongooseConnection(2, { command });

    const result = await evaluateReadiness();

    expect(command).not.toHaveBeenCalled();
    expect(result).toEqual({
      ready: false,
      status: "NOT_READY",
      checks: {
        database: "DOWN",
      },
    });
  });

  it("returns NOT_READY when MongoDB is disconnecting", async () => {
    const command = vi.fn().mockResolvedValue({ ok: 1 });
    mockMongooseConnection(3, { command });

    const result = await evaluateReadiness();

    expect(command).not.toHaveBeenCalled();
    expect(result).toEqual({
      ready: false,
      status: "NOT_READY",
      checks: {
        database: "DOWN",
      },
    });
  });

  it("returns NOT_READY when database handle is undefined", async () => {
    mockMongooseConnection(1, undefined);

    const result = await evaluateReadiness();

    expect(result).toEqual({
      ready: false,
      status: "NOT_READY",
      checks: {
        database: "DOWN",
      },
    });
  });

  it("returns NOT_READY when MongoDB ping rejects", async () => {
    const command = vi.fn().mockRejectedValue(new Error("Socket closed"));
    mockMongooseConnection(1, { command });

    const result = await evaluateReadiness();

    expect(command).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      ready: false,
      status: "NOT_READY",
      checks: {
        database: "DOWN",
      },
    });
  });

  it("returns NOT_READY when MongoDB ping returns an unsuccessful result", async () => {
    const command = vi.fn().mockResolvedValue({ ok: 0 });
    mockMongooseConnection(1, { command });

    const result = await evaluateReadiness();

    expect(command).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      ready: false,
      status: "NOT_READY",
      checks: {
        database: "DOWN",
      },
    });
  });

  it("returns NOT_READY when ping exceeds response deadline and aborts cleanly", async () => {
    vi.useFakeTimers();

    let capturedSignal: AbortSignal | undefined;
    let rejectPendingPing: ((reason?: unknown) => void) | undefined;

    const command = vi.fn(
      (_cmd: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
        capturedSignal = options?.signal;
        return new Promise<Record<string, unknown>>((_resolve, reject) => {
          rejectPendingPing = reject;
        });
      },
    );
    mockMongooseConnection(1, { command });

    const readinessPromise = evaluateReadiness();

    await vi.advanceTimersByTimeAsync(DEFAULT_DATABASE_PING_TIMEOUT_MS);
    const result = await readinessPromise;

    expect(capturedSignal?.aborted).toBe(true);
    expect(result).toEqual({
      ready: false,
      status: "NOT_READY",
      checks: {
        database: "DOWN",
      },
    });

    // Simulate late driver rejection after deadline to ensure no unhandled rejection occurs.
    rejectPendingPing?.(new Error("Aborted late"));
    await Promise.resolve();
  });

  it("recovers cleanly on subsequent probes after a failed probe", async () => {
    const command = vi
      .fn()
      .mockRejectedValueOnce(new Error("Temporary network blip"))
      .mockResolvedValueOnce({ ok: 1 });
    mockMongooseConnection(1, { command });

    const first = await evaluateReadiness();
    const second = await evaluateReadiness();

    expect(command).toHaveBeenCalledTimes(2);
    expect(first.ready).toBe(false);
    expect(second).toEqual({
      ready: true,
      status: "READY",
      checks: {
        database: "UP",
      },
    });
  });

  it("shares a single in-flight probe across concurrent readiness requests", async () => {
    let resolvePing: ((value: Record<string, unknown>) => void) | undefined;
    const command = vi.fn(
      () =>
        new Promise<Record<string, unknown>>((resolve) => {
          resolvePing = resolve;
        }),
    );
    mockMongooseConnection(1, { command });

    const pendingResults = Promise.all([
      evaluateReadiness(),
      evaluateReadiness(),
      evaluateReadiness(),
      evaluateReadiness(),
      evaluateReadiness(),
    ]);

    await Promise.resolve();
    expect(command).toHaveBeenCalledTimes(1);

    resolvePing?.({ ok: 1 });
    const results = await pendingResults;

    expect(command).toHaveBeenCalledTimes(1);
    for (const result of results) {
      expect(result).toEqual({
        ready: true,
        status: "READY",
        checks: {
          database: "UP",
        },
      });
    }
  });

  it("returns NOT_READY immediately when application shutdown state is active", async () => {
    const command = vi.fn().mockResolvedValue({ ok: 1 });
    mockMongooseConnection(1, { command });

    const result = await evaluateReadiness({ isShuttingDown: () => true });

    expect(command).not.toHaveBeenCalled();
    expect(result).toEqual({
      ready: false,
      status: "NOT_READY",
      checks: {
        database: "DOWN",
      },
    });
  });
});
