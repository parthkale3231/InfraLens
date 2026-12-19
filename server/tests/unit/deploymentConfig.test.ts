import { afterEach, describe, expect, it, vi } from "vitest";

const ORIGINAL_ENV = { ...process.env };

async function loadEnvAndCookieModules(overrides: Record<string, string | undefined>) {
  vi.resetModules();

  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, ORIGINAL_ENV);
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  const envMod = await import("../../src/config/env.js");
  const cookieMod = await import("../../src/utils/cookie.js");
  return { env: envMod.env, cookieMod };
}

describe("Deployment environment & cookie configuration", () => {
  afterEach(() => {
    vi.resetModules();
    for (const key of Object.keys(process.env)) {
      if (!(key in ORIGINAL_ENV)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, ORIGINAL_ENV);
  });

  it("defaults TRUST_PROXY to false and accepts narrow hop counts or presets", async () => {
    const defaultCfg = await loadEnvAndCookieModules({ TRUST_PROXY: undefined });
    expect(defaultCfg.env.TRUST_PROXY).toBe(false);

    const singleHop = await loadEnvAndCookieModules({ TRUST_PROXY: "1" });
    expect(singleHop.env.TRUST_PROXY).toBe(1);

    const presets = await loadEnvAndCookieModules({
      TRUST_PROXY: "loopback, uniquelocal",
    });
    expect(presets.env.TRUST_PROXY).toBe("loopback,uniquelocal");
  });

  it("rejects unrestricted TRUST_PROXY values", async () => {
    await expect(loadEnvAndCookieModules({ TRUST_PROXY: "true" })).rejects.toThrow(
      "Environment validation failed",
    );
    await expect(loadEnvAndCookieModules({ TRUST_PROXY: "*" })).rejects.toThrow(
      "Environment validation failed",
    );
  });

  it("defaults secure cookies to true in production and honors explicit AUTH_COOKIE_SECURE=false", async () => {
    const prodDefault = await loadEnvAndCookieModules({
      NODE_ENV: "production",
      AUTH_COOKIE_SECURE: undefined,
    });
    const prodDefaultOptions: Record<string, unknown>[] = [];
    prodDefault.cookieMod.setAuthCookie(
      {
        cookie: (_name: string, _val: string, opts: Record<string, unknown>) => {
          prodDefaultOptions.push(opts);
        },
      } as never,
      "jwt-token",
    );
    expect(prodDefaultOptions[0]?.["secure"]).toBe(true);
    expect(prodDefaultOptions[0]?.["httpOnly"]).toBe(true);
    expect(prodDefaultOptions[0]?.["sameSite"]).toBe("lax");

    const prodLocalHttp = await loadEnvAndCookieModules({
      NODE_ENV: "production",
      AUTH_COOKIE_SECURE: "false",
    });
    const prodLocalHttpOptions: Record<string, unknown>[] = [];
    prodLocalHttp.cookieMod.setAuthCookie(
      {
        cookie: (_name: string, _val: string, opts: Record<string, unknown>) => {
          prodLocalHttpOptions.push(opts);
        },
      } as never,
      "jwt-token",
    );
    expect(prodLocalHttpOptions[0]?.["secure"]).toBe(false);
    expect(prodLocalHttpOptions[0]?.["httpOnly"]).toBe(true);
    expect(prodLocalHttpOptions[0]?.["sameSite"]).toBe("lax");
  });
});
