import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const CLIENT_DIST = path.join(REPO_ROOT, "client", "dist");
const SERVER_APP_PATH = path.join(REPO_ROOT, "server", "dist", "app.js");
const SERVER_DB_PATH = path.join(REPO_ROOT, "server", "dist", "config", "database.js");

function parseCliArgs(argv) {
  let screenshotsDir = process.env.INFRALENS_E2E_SCREENSHOTS?.trim() || null;
  let skipBuild = false;

  for (const arg of argv) {
    if (arg === "--skip-build") {
      skipBuild = true;
    } else if (arg.startsWith("--screenshots-dir=")) {
      screenshotsDir = arg.slice("--screenshots-dir=".length).trim() || null;
    }
  }

  return { screenshotsDir, skipBuild };
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_BIN,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    process.env.LOCALAPPDATA
      ? path.join(
          process.env.LOCALAPPDATA,
          "Google",
          "Chrome",
          "Application",
          "chrome.exe",
        )
      : null,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    "Chrome/Chromium binary not found. Set CHROME_BIN to your browser executable path.",
  );
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".json": "application/json; charset=utf-8",
};

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on("error", reject);
  });
}

function createStaticAndProxyServer(apiPort) {
  return http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];

    if (urlPath.startsWith("/api")) {
      const proxyReq = http.request(
        {
          hostname: "127.0.0.1",
          port: apiPort,
          path: req.url,
          method: req.method,
          headers: {
            ...req.headers,
            host: `127.0.0.1:${apiPort}`,
          },
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
          proxyRes.pipe(res);
        },
      );
      proxyReq.on("error", (err) => {
        res.statusCode = 502;
        res.end(`Proxy error: ${err.message}`);
      });
      req.pipe(proxyReq);
      return;
    }

    const relative = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
    let filePath = path.join(CLIENT_DIST, relative);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(CLIENT_DIST, "index.html");
    }

    const ext = path.extname(filePath).toLowerCase();
    res.setHeader("Content-Type", MIME_TYPES[ext] || "application/octet-stream");
    fs.createReadStream(filePath).pipe(res);
  });
}

class CdpClient {
  constructor(wsUrl, screenshotsDir) {
    this.wsUrl = wsUrl;
    this.screenshotsDir = screenshotsDir;
    this.idCounter = 1;
    this.pending = new Map();
    this.pageErrors = [];
    this.consoleErrors = [];
    this.failed5xx = [];
    this.capturedCount = 0;
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve());
      this.ws.addEventListener("error", (err) => reject(err));
    });

    this.ws.addEventListener("message", (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) {
          reject(new Error(`${msg.error.message} (${msg.error.code})`));
        } else {
          resolve(msg.result);
        }
      } else if (msg.method) {
        this.handleEvent(msg.method, msg.params);
      }
    });

    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.send("Network.enable");
    await this.send("DOM.enable");
  }

  handleEvent(method, params) {
    if (method === "Runtime.exceptionThrown") {
      this.pageErrors.push(
        params.exceptionDetails?.exception?.description ||
          params.exceptionDetails?.text ||
          "Unknown Runtime exception",
      );
    }
    if (method === "Runtime.consoleAPICalled" && params.type === "error") {
      const text = (params.args || [])
        .map((a) => a.value ?? a.description ?? "")
        .join(" ");
      this.consoleErrors.push(text);
    }
    if (method === "Network.responseReceived") {
      const status = params.response?.status;
      const url = params.response?.url || "";
      if (status >= 500 && url.includes("/api/")) {
        this.failed5xx.push(`${status} ${url}`);
      }
    }
  }

  send(method, params = {}) {
    const id = this.idCounter++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ||
          result.exceptionDetails.text ||
          "Evaluation exception",
      );
    }
    return result.result?.value;
  }

  async navigate(url) {
    await this.send("Page.navigate", { url });
    await delay(450);
  }

  async setViewport(width, height) {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 768,
    });
    await delay(220);
  }

  async waitForSuccessToastsToClear(timeoutMs = 5500) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const count = await this.eval(
        `document.querySelectorAll('[data-sonner-toast][data-type="success"]').length`,
      );
      if (count === 0) {
        return;
      }
      await delay(120);
    }
  }

  async screenshot(filename, { waitForToasts = true } = {}) {
    if (!this.screenshotsDir) {
      return;
    }
    if (waitForToasts) {
      // Wait for transient success toasts to auto-dismiss naturally without suppressing notifications.
      await this.waitForSuccessToastsToClear();
    }
    await delay(300);
    const { data } = await this.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
    });
    const outPath = path.join(this.screenshotsDir, filename);
    fs.writeFileSync(outPath, Buffer.from(data, "base64"));
    this.capturedCount += 1;
    console.log(`  [screenshot ${this.capturedCount}] ${filename}`);
  }

  async waitFor(predicateJs, label, timeoutMs = 12000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const ok = await this.eval(`Boolean((${predicateJs}))`);
      if (ok) {
        return true;
      }
      await delay(120);
    }
    const bodyText = await this.eval(`document.body.innerText.slice(0, 700)`);
    throw new Error(`Timed out waiting for [${label}]. Page snippet:\n${bodyText}`);
  }

  async waitForText(text, timeoutMs = 12000) {
    return this.waitFor(
      `document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`,
      `text: ${text}`,
      timeoutMs,
    );
  }

  async setInputValue(selector, value) {
    const ok = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    if (!ok) {
      throw new Error(`Input not found: ${selector}`);
    }
  }

  async setSelectValue(selector, value) {
    const ok = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    if (!ok) {
      throw new Error(`Select not found: ${selector}`);
    }
  }

  async selectFromPopover(triggerSelector, optionText) {
    await this.eval(
      `document.querySelector(${JSON.stringify(triggerSelector)})?.click()`,
    );
    await this.waitFor(
      `document.querySelector('[role="listbox"]')?.innerText?.includes(${JSON.stringify(optionText)})`,
      `listbox option: ${optionText}`,
    );
    await this.eval(`(() => {
      const items = [...document.querySelectorAll('[role="listbox"] [role="option"]')];
      const match = items.find((el) => el.innerText.includes(${JSON.stringify(optionText)}));
      match?.click();
    })()`);
    await delay(150);
  }

  async clickButtonByText(text, exact = false) {
    const ok = await this.eval(`(() => {
      const buttons = [...document.querySelectorAll('button, a')];
      const match = buttons.find((b) => {
        const t = b.innerText.trim();
        return ${exact ? "t === " + JSON.stringify(text) : "t.includes(" + JSON.stringify(text) + ")"};
      });
      if (!match) return false;
      match.click();
      return true;
    })()`);
    if (!ok) {
      throw new Error(`Button/Link not found with text: ${text}`);
    }
    await delay(150);
  }

  async assertNoHorizontalOverflow(label) {
    const dims = await this.eval(
      `({ scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth })`,
    );
    if (dims.scrollW > dims.innerW + 2) {
      throw new Error(`Horizontal overflow at ${label}: ${JSON.stringify(dims)}`);
    }
  }
}

async function main() {
  const { screenshotsDir, skipBuild } = parseCliArgs(process.argv.slice(2));

  if (!skipBuild) {
    console.log("Building @infralens/shared, server, and client before E2E run...");
    const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
    const buildRes = spawnSync(npmCmd, ["run", "build"], {
      cwd: REPO_ROOT,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    if (buildRes.status !== 0) {
      throw new Error(`Monorepo build failed with status ${buildRes.status}`);
    }
  }

  if (screenshotsDir) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
    console.log(`Screenshots enabled: ${screenshotsDir}`);
  }

  const chromePath = findChromeExecutable();
  const { MongoMemoryServer } = await import(
    pathToFileURL(
      path.join(REPO_ROOT, "node_modules", "mongodb-memory-server", "index.js"),
    ).href
  );

  const mongod = await MongoMemoryServer.create({
    instance: { launchTimeout: 30000 },
  });
  const apiPort = await getFreePort();
  const uiPort = await getFreePort();
  const debugPort = await getFreePort();
  const uiOrigin = `http://127.0.0.1:${uiPort}`;

  process.env.NODE_ENV = "test";
  process.env.PORT = String(apiPort);
  process.env.CLIENT_URL = uiOrigin;
  process.env.MONGODB_URI = mongod.getUri();
  process.env.MONGODB_DB_NAME = "infralens_e2e_test";
  process.env.JWT_SECRET = "e2e-ephemeral-test-secret-with-more-than-32-chars";
  process.env.LOG_LEVEL = "warn";

  const { connectDatabase, disconnectDatabase } = await import(
    pathToFileURL(SERVER_DB_PATH).href
  );
  const { default: app } = await import(pathToFileURL(SERVER_APP_PATH).href);

  await connectDatabase({
    uri: process.env.MONGODB_URI,
    dbName: process.env.MONGODB_DB_NAME,
  });

  const apiServer = http.createServer(app);
  await new Promise((resolve) => apiServer.listen(apiPort, "127.0.0.1", resolve));

  const uiServer = createStaticAndProxyServer(apiPort);
  await new Promise((resolve) => uiServer.listen(uiPort, "127.0.0.1", resolve));

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "infralens-e2e-chrome-"));
  const chromeArgs = [
    "--headless=new",
    "--disable-gpu",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    "--window-size=1440,900",
    "--no-first-run",
    "--no-default-browser-check",
    ...(process.platform === "linux" ? ["--no-sandbox"] : []),
    "about:blank",
  ];
  const chromeProc = spawn(chromePath, chromeArgs, { stdio: "ignore" });

  let cdp = null;
  try {
    let pageTarget = null;
    for (let i = 0; i < 45; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        const targets = await res.json();
        pageTarget = targets.find((t) => t.type === "page");
        if (pageTarget) break;
      } catch {
        // retry until DevTools opens
      }
      await delay(200);
    }
    if (!pageTarget) {
      throw new Error("Chrome DevTools page target did not appear");
    }

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl, screenshotsDir);
    await cdp.connect();
    await cdp.setViewport(1440, 900);

    // =========================================================================
    // STEP A: Auth views, dark/light check, Account A registration & onboarding
    // =========================================================================
    console.log("Step A: Verifying login/register views and registering Account A...");
    await cdp.navigate(`${uiOrigin}/login`);
    await cdp.waitForText("Sign in");
    await cdp.screenshot("01-login-dark.png");

    await cdp.navigate(`${uiOrigin}/register`);
    await cdp.waitForText("Create account");
    await cdp.eval(`document.querySelector('[data-testid="theme-toggle"]')?.click()`);
    await delay(250);
    await cdp.screenshot("02-register-light.png");
    await cdp.eval(`document.querySelector('[data-testid="theme-toggle"]')?.click()`);
    await delay(200);

    await cdp.setInputValue('input[name="name"]', "Alex Rivera");
    await cdp.setInputValue('input[name="email"]', "alex.demo@example.com");
    await cdp.setInputValue('input[name="password"]', "InfraLens@2026!");
    await cdp.setInputValue('input[name="confirmPassword"]', "InfraLens@2026!");
    await cdp.clickButtonByText("Create account", false);

    await cdp.waitForText("Operations Overview");
    await cdp.waitForText("Welcome to your InfraLens workspace");
    await cdp.waitForText("Add First Resource");
    await cdp.assertNoHorizontalOverflow("overview-empty-1440");

    // =========================================================================
    // STEP B: Create 6 healthy PRODUCTION resources through the UI drawer
    // =========================================================================
    console.log("Step B: Creating 6 healthy PRODUCTION resources...");
    await cdp.clickButtonByText("Add First Resource", true);
    await cdp.waitForText("Add Infrastructure Resource");

    async function fillAndSubmitResource(spec, screenshotName, alreadyOpen = false) {
      if (!alreadyOpen) {
        await cdp.clickButtonByText("Add Resource", false);
        await cdp.waitForText("Add Infrastructure Resource");
      }
      await cdp.setInputValue("#resource-name", spec.name);
      await cdp.setSelectValue("#resource-provider", spec.provider);
      await cdp.setSelectValue("#resource-type", spec.type);
      await cdp.setSelectValue("#resource-environment", spec.environment);
      await cdp.setSelectValue("#resource-status", spec.status);
      await cdp.setInputValue("#resource-region", spec.region);
      await cdp.setInputValue("#resource-cost", spec.cost);
      if (spec.tag) {
        await cdp.setInputValue("#resource-tag-input", spec.tag);
        await cdp.clickButtonByText("Add Tag", true);
      }
      if (screenshotName) {
        await cdp.screenshot(screenshotName);
      }
      await cdp.clickButtonByText("Create Resource", true);
      await cdp.waitForText(spec.name);
      await delay(150);
    }

    await fillAndSubmitResource(
      {
        name: "edge-gateway",
        provider: "AWS",
        type: "API_SERVICE",
        environment: "PRODUCTION",
        status: "HEALTHY",
        region: "us-east-1",
        cost: "180.00",
        tag: "tier-1",
      },
      "06-resource-create.png",
      true,
    );
    await fillAndSubmitResource({
      name: "checkout-service",
      provider: "AWS",
      type: "KUBERNETES",
      environment: "PRODUCTION",
      status: "HEALTHY",
      region: "us-east-1",
      cost: "320.00",
      tag: "checkout",
    });
    await fillAndSubmitResource({
      name: "payments-service",
      provider: "AWS",
      type: "DOCKER_CONTAINER",
      environment: "PRODUCTION",
      status: "HEALTHY",
      region: "us-east-1",
      cost: "240.00",
      tag: "payments",
    });
    await fillAndSubmitResource({
      name: "orders-db-primary",
      provider: "AWS",
      type: "RDS",
      environment: "PRODUCTION",
      status: "HEALTHY",
      region: "us-east-1",
      cost: "650.00",
      tag: "database",
    });
    await fillAndSubmitResource({
      name: "catalog-service",
      provider: "AWS",
      type: "API_SERVICE",
      environment: "PRODUCTION",
      status: "HEALTHY",
      region: "us-east-1",
      cost: "160.00",
      tag: "catalog",
    });
    await fillAndSubmitResource({
      name: "session-redis",
      provider: "AWS",
      type: "REDIS",
      environment: "PRODUCTION",
      status: "HEALTHY",
      region: "us-east-1",
      cost: "190.00",
      tag: "cache",
    });

    await cdp.assertNoHorizontalOverflow("resources-inventory-1440");
    await cdp.screenshot("05-resources-inventory.png");

    await cdp.clickButtonByText("orders-db-primary", false);
    await cdp.waitForText("Resource Attributes");
    await cdp.waitForText("Blast Radius Preview");
    await cdp.screenshot("07-resource-details.png");

    // Verify PATCH description save -> refetch -> explicit clear ("") -> refetch persistence
    const dbDetailUrl = await cdp.eval(`window.location.href`);
    await cdp.clickButtonByText("Edit", true);
    await cdp.waitForText("Edit orders-db-primary");
    await cdp.setInputValue(
      "#resource-description",
      "Primary Postgres order database instance",
    );
    await cdp.clickButtonByText("Save Changes", true);
    await cdp.waitFor(
      `!document.querySelector('[role="dialog"]')`,
      "close edit dialog 1",
    );

    await cdp.navigate(dbDetailUrl);
    await cdp.waitForText("Resource Attributes");
    await cdp.clickButtonByText("Edit", true);
    await cdp.waitForText("Edit orders-db-primary");
    const savedDescAfterRefetch = await cdp.eval(
      `document.querySelector('#resource-description')?.value ?? null`,
    );
    if (savedDescAfterRefetch !== "Primary Postgres order database instance") {
      throw new Error(
        `Expected refetched description to match saved text, got ${JSON.stringify(savedDescAfterRefetch)}`,
      );
    }

    // Clear the description explicitly and confirm reload/refetch returns empty ""
    await cdp.setInputValue("#resource-description", "");
    await cdp.clickButtonByText("Save Changes", true);
    await cdp.waitFor(
      `!document.querySelector('[role="dialog"]')`,
      "close edit dialog 2",
    );

    await cdp.navigate(dbDetailUrl);
    await cdp.waitForText("Resource Attributes");
    await cdp.clickButtonByText("Edit", true);
    await cdp.waitForText("Edit orders-db-primary");
    const clearedDescAfterRefetch = await cdp.eval(
      `document.querySelector('#resource-description')?.value ?? null`,
    );
    if (clearedDescAfterRefetch !== "") {
      throw new Error(
        `Expected cleared description after refetch to be "", got ${JSON.stringify(clearedDescAfterRefetch)}`,
      );
    }
    await cdp.clickButtonByText("Cancel", true);
    await cdp.waitFor(
      `!document.querySelector('[role="dialog"]')`,
      "close edit dialog 3",
    );

    // =========================================================================
    // STEP C: Wire 5 directed dependencies & verify Blast Radius in Topology
    // =========================================================================
    console.log("Step C: Wiring directed dependency graph and checking blast radius...");
    await cdp.clickButtonByText("Topology", true);
    await cdp.waitForText("Service Topology");
    await cdp.waitForText("edge-gateway");

    async function addDependencyViaUi(sourceName, targetName) {
      await cdp.clickButtonByText("Add Dependency", false);
      await cdp.waitForText("Add Dependency Edge");
      await cdp.selectFromPopover("#dep-source-resource", sourceName);
      await cdp.selectFromPopover("#dep-target-resource", targetName);
      await cdp.clickButtonByText("Create Dependency", true);
      await cdp.waitFor(`!document.querySelector('[role="dialog"]')`, "close dep dialog");
      await delay(220);
    }

    await addDependencyViaUi("edge-gateway", "checkout-service");
    await addDependencyViaUi("edge-gateway", "catalog-service");
    await addDependencyViaUi("checkout-service", "payments-service");
    await addDependencyViaUi("payments-service", "orders-db-primary");
    await addDependencyViaUi("catalog-service", "session-redis");

    await cdp.clickButtonByText("Auto Layout", true);
    await delay(300);
    await cdp.clickButtonByText("Fit View", true);
    await delay(400);
    await cdp.assertNoHorizontalOverflow("topology-complete-1440");
    await cdp.screenshot("08-topology-complete.png");

    const dbJumpVal = await cdp.eval(`(() => {
      const opt = [...document.querySelectorAll('select[aria-label="Jump to resource on topology canvas"] option')]
        .find((o) => o.textContent.includes('orders-db-primary'));
      return opt?.value || '';
    })()`);
    if (!dbJumpVal) {
      throw new Error("Could not find orders-db-primary in topology jump select");
    }
    await cdp.setSelectValue(
      'select[aria-label="Jump to resource on topology canvas"]',
      dbJumpVal,
    );
    await cdp.waitForText("Node & Blast Radius Inspector");
    await cdp.waitForText("payments-service");
    await cdp.clickButtonByText("Highlight Impact", false);
    await cdp.waitForText("Highlighting Impact");
    await cdp.clickButtonByText("Fit Impact", true);
    await delay(400);
    await cdp.screenshot("09-topology-blast-radius.png");

    // Verify RootLens recorded-health baseline before failure simulation (all HEALTHY)
    console.log("Step D1: Checking recorded-health RootLens baseline...");
    await cdp.navigate(`${uiOrigin}/root-cause`);
    await cdp.waitForText("RootLens Analysis");
    await cdp.selectFromPopover("#rca-resource-selector", "payments-service");
    await cdp.waitForText("No Unhealthy Dependencies");
    await cdp.screenshot("13-rootlens-recorded-analysis.png");

    // =========================================================================
    // STEP D2-E: Start Failure Simulation -> Simulated RootLens -> Recover
    // =========================================================================
    console.log("Step D2: Starting failure simulation on orders-db-primary...");
    await cdp.clickButtonByText("Simulations", true);
    await cdp.waitForText("No active failure simulation");
    await cdp.clickButtonByText("Start Failure Simulation", false);
    await cdp.waitForText("Run a non-destructive failure overlay");
    await cdp.selectFromPopover("#sim-target-resource", "orders-db-primary");
    await cdp.waitForText("Predicted Blast Radius Preview");
    await cdp.waitForText("3 hops");
    await delay(250);
    await cdp.screenshot("14-simulation-preview.png");

    await cdp.clickButtonByText("Start Simulation", true);
    await cdp.waitForText("Simulation Overlay Active");
    await cdp.waitForText("Live Simulation Overlay");
    await delay(250);
    await cdp.screenshot("15-simulation-active.png");

    // Verify recorded health stays HEALTHY on /resources during active simulation
    await cdp.clickButtonByText("Resources", true);
    await cdp.waitFor(
      `document.querySelectorAll('table tbody [data-status="FAILED"]').length === 1 && document.querySelectorAll('table tbody [data-status="HEALTHY"]').length === 6`,
      "simulation overlay alongside 6 healthy recorded resources",
    );

    // Launch Simulated RootLens (defaults to nearest IMPACTED service: payments-service)
    console.log(
      "Step E1: Running Simulated RootLens against impacted payments-service...",
    );
    await cdp.clickButtonByText("Simulations", true);
    await cdp.waitForText("Live Simulation Overlay");
    await cdp.clickButtonByText("Simulated RootLens", false);
    await cdp.waitFor(
      `Boolean(document.querySelector('[data-testid="rca-primary-candidate"]'))`,
      "primary RootLens candidate card",
    );

    const simRcaCheck = await cdp.eval(`(() => {
      const selectorText = document.querySelector('#rca-sim-resource-selector')?.innerText?.trim() ?? '';
      const investigatingText = document.querySelector('[data-testid="rca-investigating-target"]')?.innerText?.trim() ?? '';
      const candidatesSection = document.querySelector('section[aria-label="Ranked root cause candidates"]');
      const primaryCard = candidatesSection?.querySelector('[data-testid="rca-primary-candidate"]');
      const primaryText = primaryCard?.innerText ?? '';
      const pathHops = [...(primaryCard?.querySelectorAll('[data-testid="rca-shortest-path"] a') ?? [])]
        .map((a) => a.innerText.trim());
      const evidenceText = primaryCard?.querySelector('[data-testid="rca-candidate-evidence"]')?.innerText?.trim() ?? '';
      return {
        selectorText,
        investigatingText,
        hasPrimaryCard: Boolean(primaryCard),
        primaryText,
        pathHops,
        evidenceText,
      };
    })()`);

    if (!simRcaCheck.selectorText.includes("payments-service")) {
      throw new Error(
        `Expected RootLens resource selector to target payments-service, got: ${simRcaCheck.selectorText}`,
      );
    }
    if (!simRcaCheck.investigatingText.includes("payments-service")) {
      throw new Error(
        `Expected RootLens investigating target to be payments-service, got: ${simRcaCheck.investigatingText}`,
      );
    }
    if (
      !simRcaCheck.hasPrimaryCard ||
      !simRcaCheck.primaryText.includes("orders-db-primary")
    ) {
      throw new Error(
        `Expected Primary Suspect card to specifically identify orders-db-primary: ${simRcaCheck.primaryText}`,
      );
    }
    if (!simRcaCheck.primaryText.includes("Simulated Failure State")) {
      throw new Error(
        `Expected Primary Suspect card to display Simulated Failure State badge: ${simRcaCheck.primaryText}`,
      );
    }
    if (!simRcaCheck.primaryText.includes("Direct Dependency (1 hop)")) {
      throw new Error(
        `Expected Primary Suspect card to indicate Direct Dependency (1 hop): ${simRcaCheck.primaryText}`,
      );
    }
    if (
      simRcaCheck.pathHops.length !== 2 ||
      simRcaCheck.pathHops[0] !== "payments-service" ||
      simRcaCheck.pathHops[1] !== "orders-db-primary"
    ) {
      throw new Error(
        `Expected shortest path ["payments-service", "orders-db-primary"], got ${JSON.stringify(simRcaCheck.pathHops)}`,
      );
    }
    if (
      !simRcaCheck.evidenceText ||
      !simRcaCheck.evidenceText.includes("orders-db-primary")
    ) {
      throw new Error(
        `Expected candidate evidence referencing simulated failure of orders-db-primary, got: ${simRcaCheck.evidenceText}`,
      );
    }

    await cdp.screenshot("16-rootlens-simulated-database-candidate.png");

    // Compare against recorded health analysis (should still report No Unhealthy Dependencies)
    await cdp.clickButtonByText("Compare against recorded health analysis", false);
    await cdp.waitFor(
      `document.querySelector('[data-testid="rca-analysis-summary"]')?.innerText?.includes("Recorded Resource Health") && Boolean(document.querySelector('[data-testid="rca-empty-candidates"]'))`,
      "recorded-health RootLens comparison with zero unhealthy candidates",
    );

    const recordedRcaCheck = await cdp.eval(`(() => {
      const summaryText = document.querySelector('[data-testid="rca-analysis-summary"]')?.innerText ?? '';
      const investigatingText = document.querySelector('[data-testid="rca-investigating-target"]')?.innerText ?? '';
      const emptyCardText = document.querySelector('[data-testid="rca-empty-candidates"]')?.innerText ?? '';
      const candidateCardCount = document.querySelectorAll('section[aria-label="Ranked root cause candidates"] [data-testid^="rca-"]').length;
      return { summaryText, investigatingText, emptyCardText, candidateCardCount };
    })()`);

    if (
      !recordedRcaCheck.summaryText.includes("Recorded Resource Health") ||
      recordedRcaCheck.summaryText.includes("Simulated Infrastructure Overlay")
    ) {
      throw new Error(
        `Expected recorded-health comparison summary without simulation overlay, got: ${recordedRcaCheck.summaryText}`,
      );
    }
    if (!recordedRcaCheck.investigatingText.includes("payments-service")) {
      throw new Error(
        `Expected recorded-health analysis to inspect payments-service, got: ${recordedRcaCheck.investigatingText}`,
      );
    }
    if (
      recordedRcaCheck.candidateCardCount !== 0 ||
      !recordedRcaCheck.emptyCardText.includes("No Unhealthy Dependencies")
    ) {
      throw new Error(
        `Expected zero candidate cards and No Unhealthy Dependencies, got count=${recordedRcaCheck.candidateCardCount}, text=${recordedRcaCheck.emptyCardText}`,
      );
    }

    // Recover simulation and confirm clean restoration
    console.log("Step E2: Recovering active simulation...");
    await cdp.clickButtonByText("Simulations", true);
    await cdp.waitForText("Live Simulation Overlay");
    await cdp.clickButtonByText("Recover", true);
    await cdp.waitForText("Recover Failure Simulation");
    await cdp.clickButtonByText("Confirm Recovery", true);
    await cdp.waitForText("Simulation overlay cleared");
    await cdp.clickButtonByText("Done", true);
    await cdp.waitForText("No active failure simulation");
    await cdp.waitForText("RECOVERED", 1000).catch(() => cdp.waitForText("Recovered"));
    await cdp.screenshot("17-simulation-recovered.png");

    // =========================================================================
    // Manual Incident Workflow + Dashboard Analytics Dark/Light
    // =========================================================================
    console.log("Step M: Creating manual incident and walking lifecycle...");
    await cdp.clickButtonByText("Incidents", true);
    await cdp.waitForText("Incident Management");
    await cdp.clickButtonByText("Report Incident", false);
    await cdp.waitForText("Report Manual Incident");
    await cdp.selectFromPopover("#inc-origin-resource", "payments-service");
    await cdp.setInputValue("#inc-title", "Payment database connection pool exhausted");
    await cdp.setSelectValue("#inc-severity", "P1");
    await cdp.setInputValue(
      "#inc-description",
      "Checkout services experience elevated 502 latency when acquiring database connections from primary pool.",
    );
    await cdp.clickButtonByText("Create Incident", true);
    await cdp.waitForText("Payment database connection pool exhausted");
    await cdp.waitForText("Impact at Incident Creation");
    await cdp.screenshot("11-incident-details.png");

    await cdp.clickButtonByText("Start Investigation", true);
    await cdp.waitForText("Confirm Transition");
    await cdp.clickButtonByText("Confirm Transition", true);
    await cdp.waitForText("Mark Mitigated");

    await cdp.setInputValue(
      "#investigation-note-input",
      "Confirmed connection wait queue spiked after payment retry burst.",
    );
    await cdp.clickButtonByText("Add Note", true);
    await cdp.waitForText("Confirmed connection wait queue spiked");

    await cdp.clickButtonByText("Mark Mitigated", true);
    await cdp.clickButtonByText("Confirm Transition", true);
    await cdp.waitForText("Resolve Incident");

    await cdp.clickButtonByText("Resolve Incident", true);
    await cdp.setInputValue(
      "#lifecycle-resolution-summary",
      "Increased connection pool ceiling and drained stalled payment workers.",
    );
    await cdp.clickButtonByText("Confirm Transition", true);
    await cdp.waitForText("Resolution Summary");

    await cdp.clickButtonByText("Reopen Incident", true);
    await cdp.setInputValue(
      "#lifecycle-reopen-reason",
      "Holding reopen window while observing peak traffic stabilization.",
    );
    await cdp.clickButtonByText("Confirm Transition", true);
    await cdp.waitForText("Reopened 1x");
    await cdp.screenshot("12-incident-timeline.png");

    await cdp.clickButtonByText("Incidents", true);
    await cdp.waitForText("Payment database connection pool exhausted");
    await cdp.assertNoHorizontalOverflow("incidents-list-1440");
    await cdp.screenshot("10-incident-list.png");

    // Overview Dashboard dark & light + responsive breakpoints check
    console.log(
      "Step O: Checking Overview Dashboard in dark/light and desktop breakpoints...",
    );
    await cdp.clickButtonByText("Overview", true);
    await cdp.waitForText("Operations Overview");
    await cdp.waitForText("Estimated Monthly Cost");
    await cdp.waitForText("Payment database connection pool exhausted");
    await cdp.clickButtonByText("Environment", true);
    await cdp.waitForText("Inventory by Environment");
    await cdp.clickButtonByText("Provider", true);
    await cdp.waitForText("Inventory by Provider");
    await delay(300);
    await cdp.screenshot("03-dashboard-dark.png");

    await cdp.eval(`document.querySelector('[data-testid="theme-toggle"]')?.click()`);
    await delay(300);
    await cdp.screenshot("04-dashboard-light.png");
    await cdp.eval(`document.querySelector('[data-testid="theme-toggle"]')?.click()`);
    await delay(200);

    for (const [w, h] of [
      [1920, 1080],
      [1366, 768],
      [1024, 768],
      [768, 1024],
    ]) {
      await cdp.setViewport(w, h);
      await cdp.assertNoHorizontalOverflow(`overview-${w}x${h}`);
    }

    // =========================================================================
    // Mobile Responsive Verification & Screenshots (375px & 320px)
    // =========================================================================
    console.log("Step R: Running mobile responsive verification (375px & 320px)...");
    await cdp.setViewport(375, 812);
    await cdp.navigate(`${uiOrigin}/overview`);
    await cdp.waitForText("Operations Overview");
    await cdp.assertNoHorizontalOverflow("mobile-overview-375");
    await cdp.screenshot("18-mobile-dashboard.png");

    await cdp.navigate(`${uiOrigin}/resources`);
    await cdp.waitForText("edge-gateway");
    await cdp.assertNoHorizontalOverflow("mobile-resources-375");
    await cdp.screenshot("19-mobile-resources.png");

    await cdp.navigate(`${uiOrigin}/topology`);
    await cdp.waitForText("Service Topology");
    await cdp.waitForText("orders-db-primary");
    await cdp.assertNoHorizontalOverflow("mobile-topology-375");
    await cdp.screenshot("20-mobile-topology.png");

    await cdp.navigate(`${uiOrigin}/incidents`);
    await cdp.waitForText("Payment database connection pool exhausted");
    await cdp.assertNoHorizontalOverflow("mobile-incidents-375");
    await cdp.screenshot("21-mobile-incidents.png");

    await cdp.navigate(`${uiOrigin}/simulations`);
    await cdp.waitForText("Failure Simulations");
    await cdp.assertNoHorizontalOverflow("mobile-simulations-375");
    await cdp.screenshot("22-mobile-simulation.png");

    await cdp.setViewport(320, 720);
    for (const route of ["/overview", "/resources", "/incidents"]) {
      await cdp.navigate(`${uiOrigin}${route}`);
      await delay(250);
      await cdp.assertNoHorizontalOverflow(`mobile-320-${route}`);
    }

    // =========================================================================
    // STEP F: Multi-Account Isolation & Session Persistence
    // =========================================================================
    console.log("Step F: Verifying Account B isolation and Account A persistence...");
    await cdp.setViewport(1440, 900);
    await cdp.navigate(`${uiOrigin}/settings`);
    await cdp.waitForText("Console Settings");
    await cdp.clickButtonByText("Sign out", false);
    await cdp.waitFor(
      `document.querySelector('input[name="email"]')`,
      "login email input after sign out",
    );

    await cdp.navigate(`${uiOrigin}/register`);
    await cdp.waitForText("Create account");
    await cdp.setInputValue('input[name="name"]', "Jordan Patel");
    await cdp.setInputValue('input[name="email"]', "jordan.isolated@example.com");
    await cdp.setInputValue('input[name="password"]', "InfraLens@2026!");
    await cdp.setInputValue('input[name="confirmPassword"]', "InfraLens@2026!");
    await cdp.clickButtonByText("Create account", false);
    await cdp.waitForText("Operations Overview");

    await cdp.navigate(`${uiOrigin}/resources`);
    await cdp.waitForText("No infrastructure resources yet");
    await cdp.navigate(`${uiOrigin}/incidents`);
    await cdp.waitForText("No incidents recorded yet");
    await cdp.navigate(`${uiOrigin}/simulations`);
    await cdp.waitForText("No simulation history recorded");

    // Sign out of Account B and log back into Account A
    await cdp.navigate(`${uiOrigin}/settings`);
    await cdp.waitForText("Console Settings");
    await cdp.clickButtonByText("Sign out", false);
    await cdp.waitFor(
      `document.querySelector('input[name="email"]')`,
      "login email input after sign out",
    );

    await cdp.setInputValue('input[name="email"]', "alex.demo@example.com");
    await cdp.setInputValue('input[name="password"]', "InfraLens@2026!");
    await cdp.clickButtonByText("Sign in", true);
    await cdp.waitForText("Operations Overview");
    await cdp.waitForText("Payment database connection pool exhausted");

    await cdp.navigate(`${uiOrigin}/resources`);
    await cdp.waitForText("edge-gateway");
    await cdp.waitForText("orders-db-primary");
    await cdp.waitForText("session-redis");

    if (
      cdp.pageErrors.length > 0 ||
      cdp.consoleErrors.length > 0 ||
      cdp.failed5xx.length > 0
    ) {
      throw new Error(
        `Runtime errors detected:\npageErrors=${JSON.stringify(cdp.pageErrors)}\nconsoleErrors=${JSON.stringify(cdp.consoleErrors)}\n5xx=${JSON.stringify(cdp.failed5xx)}`,
      );
    }

    console.log(
      `E2E Golden Scenario & Isolation Suite PASSED (${cdp.capturedCount} screenshots, 0 console/page/5xx errors).`,
    );
  } finally {
    if (cdp?.ws) {
      try {
        await cdp.send("Browser.close");
      } catch {
        // ignore close failure
      }
      try {
        cdp.ws.close();
      } catch {
        // ignore
      }
    }
    try {
      chromeProc.kill();
    } catch {
      // ignore
    }
    await new Promise((resolve) => uiServer.close(resolve));
    await new Promise((resolve) => apiServer.close(resolve));
    await disconnectDatabase();
    await mongod.stop();

    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
        break;
      } catch {
        await delay(300);
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
