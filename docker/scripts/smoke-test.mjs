import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";

function parseArgs(argv) {
  let baseUrl = process.env.SMOKE_BASE_URL || "http://127.0.0.1:8080";
  let saveStatePath = null;
  let verifyPersistencePath = null;
  let waitTimeoutMs = 60_000;

  for (const arg of argv) {
    if (arg.startsWith("--base-url=")) {
      baseUrl = arg.slice("--base-url=".length).trim();
    } else if (arg.startsWith("--save-state=")) {
      saveStatePath = arg.slice("--save-state=".length).trim() || null;
    } else if (arg.startsWith("--verify-persistence=")) {
      verifyPersistencePath = arg.slice("--verify-persistence=".length).trim() || null;
    } else if (arg.startsWith("--wait-timeout-ms=")) {
      const parsed = Number(arg.slice("--wait-timeout-ms=".length));
      if (Number.isFinite(parsed) && parsed > 0) {
        waitTimeoutMs = parsed;
      }
    }
  }

  return {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    saveStatePath,
    verifyPersistencePath,
    waitTimeoutMs,
  };
}

class CookieClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }

  updateCookies(headers) {
    const setCookies =
      typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
    for (const rawCookie of setCookies) {
      const [pair, ...attrs] = rawCookie.split(";");
      const eqIdx = pair.indexOf("=");
      if (eqIdx <= 0) continue;
      const name = pair.slice(0, eqIdx).trim();
      const value = pair.slice(eqIdx + 1).trim();
      const isCleared =
        value === "" ||
        attrs.some((attr) => attr.trim().toLowerCase().startsWith("max-age=0"));
      if (isCleared) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  cookieHeader() {
    if (this.cookies.size === 0) return "";
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  async request(path, options = {}) {
    const method = options.method || "GET";
    const headers = {
      Accept: options.accept || "application/json",
      ...options.headers,
    };

    const cookie = this.cookieHeader();
    if (cookie && options.sendCookie !== false) {
      headers.Cookie = cookie;
    }

    const isMutating = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
    if (isMutating) {
      if (options.sendOrigin !== false && !headers.Origin) {
        headers.Origin = this.baseUrl;
      }
      if (options.sendCsrfHeader !== false && !headers["X-Requested-With"]) {
        headers["X-Requested-With"] = "XMLHttpRequest";
      }
    }

    let body;
    if (options.body !== undefined) {
      if (!headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }
      body =
        typeof options.body === "string" ? options.body : JSON.stringify(options.body);
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body,
      redirect: "manual",
    });

    if (options.captureCookies !== false) {
      this.updateCookies(response.headers);
    }

    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }

    return {
      status: response.status,
      headers: response.headers,
      text,
      json,
    };
  }
}

async function waitForReady(baseUrl, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "Timeout";
  let consecutiveReady = 0;
  while (Date.now() < deadline) {
    try {
      const nginxRes = await fetch(`${baseUrl}/nginx-health`);
      const apiRes = await fetch(`${baseUrl}/api/v1/health/ready`);
      if (nginxRes.ok && apiRes.ok) {
        const body = await apiRes.json();
        if (body?.success === true && body?.data?.status === "READY") {
          consecutiveReady += 1;
          if (consecutiveReady >= 3) {
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
      }
      consecutiveReady = 0;
      lastError = `nginx=${nginxRes.status} api=${apiRes.status}`;
    } catch (err) {
      consecutiveReady = 0;
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Timed out waiting for stack readiness: ${lastError}`);
}

async function runFullSmokeSuite(baseUrl, saveStatePath, waitTimeoutMs) {
  console.log(`Waiting for InfraLens deployment readiness at ${baseUrl}...`);
  await waitForReady(baseUrl, waitTimeoutMs);

  const clientA = new CookieClient(baseUrl);
  const anonClient = new CookieClient(baseUrl);
  const suffix = crypto.randomBytes(4).toString("hex");
  const userA = {
    name: "Smoke Test Operator",
    email: `smoke.a.${suffix}@example.invalid`,
    password: `SmokePass!${suffix}99`,
  };
  const userB = {
    name: "Isolated Operator",
    email: `smoke.b.${suffix}@example.invalid`,
    password: `SmokePass!${suffix}88`,
  };

  // 1. Frontend returns HTTP 200
  const rootRes = await anonClient.request("/", { accept: "text/html" });
  assert.equal(rootRes.status, 200, "GET / must return HTTP 200");
  assert.match(rootRes.text, /<div id="root"><\/div>/i, "GET / must serve React HTML");
  console.log("[1/21] Frontend root returns HTTP 200.");

  // 2. Nested React routes survive refresh
  const spaRoutes = [
    "/resources",
    "/topology",
    "/incidents",
    "/rootlens",
    "/root-cause",
    "/simulations",
    "/integrations",
    "/monitoring",
    "/costs",
    "/resources/000000000000000000000001",
  ];
  for (const route of spaRoutes) {
    const res = await anonClient.request(route, { accept: "text/html" });
    assert.equal(res.status, 200, `SPA route ${route} must return HTTP 200`);
    assert.match(
      res.text,
      /<div id="root"><\/div>/i,
      `SPA route ${route} must return SPA shell`,
    );
  }
  const nginxHealthRes = await anonClient.request("/nginx-health");
  assert.equal(nginxHealthRes.status, 200);
  assert.equal(nginxHealthRes.json?.status, "UP");
  console.log("[2/21] Nested SPA routes and /nginx-health verified.");

  // 3. Health endpoints return valid JSON
  for (const healthPath of [
    "/api/v1/health",
    "/api/v1/health/live",
    "/api/v1/health/ready",
  ]) {
    const res = await anonClient.request(healthPath);
    assert.equal(res.status, 200, `${healthPath} must return 200`);
    assert.equal(res.json?.success, true, `${healthPath} must return JSON success=true`);
  }
  console.log("[3/21] API health, liveness, and readiness return valid JSON.");

  // 4. Invalid API routes return JSON 404 (not index.html)
  const api404 = await anonClient.request("/api/v1/nonexistent-endpoint");
  assert.equal(api404.status, 404);
  assert.equal(api404.json?.success, false);
  assert.equal(api404.json?.code, "ROUTE_NOT_FOUND");
  console.log("[4/21] Invalid API route returns JSON 404.");

  // 5. Registration succeeds
  const regA = await clientA.request("/api/v1/auth/register", {
    method: "POST",
    body: userA,
  });
  assert.equal(regA.status, 201, `Registration failed: ${regA.text}`);
  assert.equal(regA.json?.data?.user?.email, userA.email);
  assert.ok(clientA.cookies.size > 0, "Registration must set session cookie");
  console.log("[5/21] User registration succeeded with session cookie.");

  // 6. Login succeeds
  const loginA = await clientA.request("/api/v1/auth/login", {
    method: "POST",
    body: { email: userA.email, password: userA.password },
  });
  assert.equal(loginA.status, 200);
  assert.equal(loginA.json?.data?.user?.email, userA.email);
  console.log("[6/21] Valid login succeeded.");

  // 7. Invalid login is rejected
  const badLogin = await anonClient.request("/api/v1/auth/login", {
    method: "POST",
    body: { email: userA.email, password: "WrongPassword123!" },
  });
  assert.equal(badLogin.status, 401);
  assert.equal(badLogin.json?.code, "INVALID_CREDENTIALS");
  console.log("[7/21] Invalid login rejected with 401 INVALID_CREDENTIALS.");

  // 8. Authentication survives page refresh (/api/v1/auth/me with cookie)
  const meRes = await clientA.request("/api/v1/auth/me");
  assert.equal(meRes.status, 200);
  assert.equal(meRes.json?.data?.user?.email, userA.email);
  console.log("[8/21] Session restoration (/auth/me) verified.");

  // 9. Resource creation works
  const createGw = await clientA.request("/api/v1/resources", {
    method: "POST",
    body: {
      name: `edge-gw-${suffix}`,
      provider: "AWS",
      type: "API_SERVICE",
      environment: "PRODUCTION",
      region: "us-east-1",
      status: "HEALTHY",
      monthlyCostUsd: "180.00",
      tags: ["smoke", "edge"],
    },
  });
  assert.equal(createGw.status, 201, `Create gateway failed: ${createGw.text}`);
  const gwId = createGw.json?.data?.resource?.id;
  assert.ok(gwId, "Created gateway resource must return id");

  const createDb = await clientA.request("/api/v1/resources", {
    method: "POST",
    body: {
      name: `orders-db-${suffix}`,
      provider: "AWS",
      type: "RDS",
      environment: "PRODUCTION",
      region: "us-east-1",
      status: "HEALTHY",
      monthlyCostUsd: "650.00",
      tags: ["smoke", "database"],
    },
  });
  assert.equal(createDb.status, 201, `Create db failed: ${createDb.text}`);
  const dbId = createDb.json?.data?.resource?.id;
  assert.ok(dbId, "Created DB resource must return id");
  console.log("[9/21] Resource creation verified.");

  // 10. Resource editing works
  const editDb = await clientA.request(`/api/v1/resources/${dbId}`, {
    method: "PATCH",
    body: { description: "Persisted primary database for smoke verification" },
  });
  assert.equal(editDb.status, 200);
  assert.equal(
    editDb.json?.data?.resource?.description,
    "Persisted primary database for smoke verification",
  );
  console.log("[10/21] Resource editing verified.");

  // 11. Resource filtering works
  const filterRes = await clientA.request(
    `/api/v1/resources?search=orders-db-${suffix}&environment=PRODUCTION&provider=AWS`,
  );
  assert.equal(filterRes.status, 200);
  assert.equal(filterRes.json?.data?.resources?.length, 1);
  assert.equal(filterRes.json?.data?.resources?.[0]?.id, dbId);
  console.log("[11/21] Resource filtering verified.");

  // 12. Dependency creation works
  const depRes = await clientA.request(`/api/v1/resources/${gwId}/dependencies`, {
    method: "POST",
    body: { dependencyId: dbId },
  });
  assert.equal(depRes.status, 201, `Create dependency failed: ${depRes.text}`);
  console.log("[12/21] Dependency creation verified.");

  // 13. Topology loads
  const topoRes = await clientA.request("/api/v1/resources/topology");
  assert.equal(topoRes.status, 200);
  assert.equal(topoRes.json?.data?.nodes?.length, 2);
  assert.equal(topoRes.json?.data?.edges?.length, 1);
  console.log("[13/21] Topology load verified.");

  // 14. Incident creation works
  const incRes = await clientA.request("/api/v1/incidents", {
    method: "POST",
    body: {
      title: `DB latency spike ${suffix}`,
      description:
        "Automated smoke-test incident verifying MongoDB persistence and lifecycle.",
      severity: "P1",
      originResourceId: dbId,
    },
  });
  assert.equal(incRes.status, 201, `Create incident failed: ${incRes.text}`);
  const incidentId = incRes.json?.data?.incident?.id;
  assert.ok(incidentId, "Created incident must return id");
  console.log("[14/21] Incident creation verified.");

  // 15. Incident status transitions work
  const invRes = await clientA.request(`/api/v1/incidents/${incidentId}/status`, {
    method: "PATCH",
    body: { status: "INVESTIGATING" },
  });
  assert.equal(invRes.status, 200);
  assert.equal(invRes.json?.data?.incident?.status, "INVESTIGATING");

  const noteRes = await clientA.request(`/api/v1/incidents/${incidentId}/notes`, {
    method: "POST",
    body: { message: "Smoke test verified connection pool saturation." },
  });
  assert.equal(noteRes.status, 201);

  const mitRes = await clientA.request(`/api/v1/incidents/${incidentId}/status`, {
    method: "PATCH",
    body: { status: "MITIGATED" },
  });
  assert.equal(mitRes.status, 200);

  const resInc = await clientA.request(`/api/v1/incidents/${incidentId}/status`, {
    method: "PATCH",
    body: {
      status: "RESOLVED",
      resolutionSummary: "Resolved in smoke test after validating lifecycle transitions.",
    },
  });
  assert.equal(resInc.status, 200);
  assert.equal(resInc.json?.data?.incident?.status, "RESOLVED");
  console.log("[15/21] Incident status transitions and notes verified.");

  // 16. RootLens analysis works
  const rcaRes = await clientA.request(`/api/v1/resources/${gwId}/root-cause`);
  assert.equal(rcaRes.status, 200);
  assert.equal(rcaRes.json?.success, true);
  const incRcaRes = await clientA.request(`/api/v1/incidents/${incidentId}/root-cause`);
  assert.equal(incRcaRes.status, 200);
  console.log("[16/21] RootLens analysis verified.");

  // 17. Failure simulation works
  const simStart = await clientA.request("/api/v1/simulations", {
    method: "POST",
    body: {
      resourceId: dbId,
      severity: "P1",
      description: "Automated smoke-test failure simulation on primary database.",
    },
  });
  assert.equal(simStart.status, 201, `Simulation start failed: ${simStart.text}`);
  const simId = simStart.json?.data?.simulation?.id;
  assert.ok(simId, "Simulation must return id");

  const simRca = await clientA.request(`/api/v1/simulations/${simId}/root-cause/${gwId}`);
  assert.equal(simRca.status, 200);
  assert.ok(
    simRca.json?.data?.analysis?.candidates?.some((c) => c.resourceId === dbId),
    "Simulated RootLens must identify target DB as candidate",
  );
  console.log("[17/21] Failure simulation and simulated RootLens verified.");

  // 18. Recovery works
  const simRecover = await clientA.request(`/api/v1/simulations/${simId}/recover`, {
    method: "POST",
    body: { recoveryNote: "Recovered during automated smoke test." },
  });
  assert.equal(simRecover.status, 200);
  const simActiveAfter = await clientA.request("/api/v1/simulations/active");
  assert.equal(simActiveAfter.status, 200);
  assert.equal(simActiveAfter.json?.data?.simulation, null);
  console.log("[18/21] Failure simulation recovery verified.");

  // AWS integration disabled-by-default graceful handling
  const cloudListRes = await clientA.request("/api/v1/cloud/connections");
  assert.equal(cloudListRes.status, 200);
  assert.equal(cloudListRes.json?.data?.config?.enabled, false);
  assert.equal(cloudListRes.json?.data?.config?.costExplorerEnabled, false);
  assert.equal(cloudListRes.json?.data?.config?.cloudWatchEnabled, false);
  assert.deepEqual(cloudListRes.json?.data?.connections, []);

  const cloudDisabledCreate = await clientA.request("/api/v1/cloud/connections", {
    method: "POST",
    body: { displayName: "Smoke AWS Disabled", regions: ["ap-south-1"] },
  });
  assert.equal(cloudDisabledCreate.status, 503);
  assert.equal(cloudDisabledCreate.json?.code, "AWS_INTEGRATION_DISABLED");
  console.log(
    "[AWS] Disabled AWS integration endpoints handled gracefully (200 list / 503 AWS_INTEGRATION_DISABLED).",
  );

  // 20 (part 1). Unauthorized & CSRF protections rejected
  const unauthMe = await anonClient.request("/api/v1/auth/me");
  assert.equal(unauthMe.status, 401);
  const unauthResources = await anonClient.request("/api/v1/resources");
  assert.equal(unauthResources.status, 401);
  const missingCsrf = await clientA.request("/api/v1/resources", {
    method: "POST",
    sendCsrfHeader: false,
    body: { name: "blocked" },
  });
  assert.equal(missingCsrf.status, 403);
  assert.equal(missingCsrf.json?.code, "CSRF_HEADER_MISSING");
  const badOrigin = await anonClient.request("/api/v1/auth/login", {
    method: "POST",
    headers: { Origin: "https://evil.example.invalid" },
    body: { email: userA.email, password: userA.password },
  });
  assert.equal(badOrigin.status, 403);
  assert.equal(badOrigin.json?.code, "CSRF_ORIGIN_FORBIDDEN");
  console.log("[20/21] Unauthorized access and CSRF origin/header protections verified.");

  // 19. Logout works (and invalidates session tokenVersion)
  const previousCookie = clientA.cookieHeader();
  const logoutRes = await clientA.request("/api/v1/auth/logout", { method: "POST" });
  assert.equal(logoutRes.status, 200);
  assert.equal(clientA.cookies.size, 0, "Logout must clear session cookie");

  const staleSessionRes = await anonClient.request("/api/v1/auth/me", {
    headers: { Cookie: previousCookie },
  });
  assert.equal(staleSessionRes.status, 401, "Old JWT must be rejected after logout");
  console.log("[19/21] Logout and token revocation verified.");

  // 21. Separate account data isolation works
  const clientB = new CookieClient(baseUrl);
  const regB = await clientB.request("/api/v1/auth/register", {
    method: "POST",
    body: userB,
  });
  assert.equal(regB.status, 201);

  const bResources = await clientB.request("/api/v1/resources");
  assert.equal(bResources.status, 200);
  assert.equal(bResources.json?.data?.resources?.length, 0);

  const bIncidents = await clientB.request("/api/v1/incidents");
  assert.equal(bIncidents.status, 200);
  assert.equal(bIncidents.json?.data?.incidents?.length, 0);

  const bReadA = await clientB.request(`/api/v1/resources/${dbId}`);
  assert.equal(bReadA.status, 404, "Account B must not access Account A resources");
  console.log("[21/21] Cross-account owner data isolation verified.");

  if (saveStatePath) {
    fs.writeFileSync(
      saveStatePath,
      JSON.stringify({
        email: userA.email,
        password: userA.password,
        gwId,
        dbId,
        incidentId,
        dbName: `orders-db-${suffix}`,
      }),
      { mode: 0o600 },
    );
    console.log(`Saved ephemeral smoke-test verification state to ${saveStatePath}.`);
  }

  console.log("ALL 21 CONTAINER SMOKE-TEST CHECKS PASSED.");
}

async function runPersistenceVerification(baseUrl, statePath, waitTimeoutMs) {
  const raw = fs.readFileSync(statePath, "utf8");
  const state = JSON.parse(raw);

  console.log(`Waiting for restarted InfraLens stack at ${baseUrl}...`);
  await waitForReady(baseUrl, waitTimeoutMs);

  const client = new CookieClient(baseUrl);
  const loginRes = await client.request("/api/v1/auth/login", {
    method: "POST",
    body: { email: state.email, password: state.password },
  });
  assert.equal(loginRes.status, 200, "Re-authentication after restart must succeed");

  const dbRes = await client.request(`/api/v1/resources/${state.dbId}`);
  assert.equal(dbRes.status, 200, "Persisted resource must exist after restart");
  assert.equal(dbRes.json?.data?.resource?.name, state.dbName);

  const incRes = await client.request(`/api/v1/incidents/${state.incidentId}`);
  assert.equal(incRes.status, 200, "Persisted incident must exist after restart");
  assert.equal(incRes.json?.data?.incident?.status, "RESOLVED");

  console.log("PERSISTENCE VERIFICATION AFTER CONTAINER RESTART PASSED.");
}

async function main() {
  const { baseUrl, saveStatePath, verifyPersistencePath, waitTimeoutMs } = parseArgs(
    process.argv.slice(2),
  );

  if (verifyPersistencePath) {
    await runPersistenceVerification(baseUrl, verifyPersistencePath, waitTimeoutMs);
    return;
  }

  await runFullSmokeSuite(baseUrl, saveStatePath, waitTimeoutMs);
}

main().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
