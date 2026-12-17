import dotenv from "dotenv";
import { describe, expect, it, vi } from "vitest";
import { isDatabaseConnected } from "../../src/config/database.js";
import { env } from "../../src/config/env.js";

describe("Test environment isolation", () => {
  it("uses controlled local test configuration without connecting to MongoDB", () => {
    expect(env.NODE_ENV).toBe("test");
    expect(env.MONGODB_DB_NAME).toBe("infralens_test");
    expect(env.MONGODB_URI).toBe("mongodb://127.0.0.1:27017/infralens_test");
    expect(env.LOG_LEVEL).toBe("fatal");
    expect(isDatabaseConnected()).toBe(false);
  });

  it("does not invoke dotenv.config while running in test mode", async () => {
    vi.resetModules();
    const configSpy = vi.spyOn(dotenv, "config");

    await import("../../src/config/env.js");

    expect(configSpy).not.toHaveBeenCalled();
  });
});
