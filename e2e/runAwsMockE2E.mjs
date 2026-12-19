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
const CLOUD_SVC_PATH = path.join(
  REPO_ROOT,
  "server",
  "dist",
  "services",
  "cloudConnection.service.js",
);
const AWS_FACTORY_PATH = path.join(
  REPO_ROOT,
  "server",
  "dist",
  "integrations",
  "aws",
  "awsClientFactory.js",
);

const ALLOWED_ACCOUNT = "123456789012";
const ALLOWED_ROLE_ARN = `arn:aws:iam::${ALLOWED_ACCOUNT}:role/InfraLensReadOnlyRole`;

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

function parseCliArgs(argv) {
  let skipBuild = false;
  let screenshotsDir = null;
  for (const arg of argv) {
    if (arg === "--skip-build") {
      skipBuild = true;
    } else if (arg.startsWith("--screenshots-dir=")) {
      screenshotsDir = arg.slice("--screenshots-dir=".length).trim() || null;
    }
  }
  return { skipBuild, screenshotsDir };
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
          headers: { ...req.headers, host: `127.0.0.1:${apiPort}` },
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
          reject(new Error(msg.error.message));
        } else {
          resolve(msg.result);
        }
      } else if (msg.method === "Runtime.exceptionThrown") {
        this.pageErrors.push(msg.params.exceptionDetails?.text || "Runtime error");
      } else if (
        msg.method === "Runtime.consoleAPICalled" &&
        msg.params.type === "error"
      ) {
        const text = (msg.params.args || []).map((a) => a.value ?? "").join(" ");
        // Ignore expected simulated permission-error fetch log during negative scenario verification
        if (!text.includes("403")) {
          this.consoleErrors.push(text);
        }
      } else if (msg.method === "Network.responseReceived") {
        const st = msg.params.response?.status;
        if (st >= 500 && (msg.params.response?.url || "").includes("/api/")) {
          this.failed5xx.push(`${st} ${msg.params.response.url}`);
        }
      }
    });
    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.send("Network.enable");
  }

  send(method, params = {}) {
    const id = this.idCounter++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || "Eval failed");
    }
    return res.result?.value;
  }

  async waitFor(predicateJs, label, timeoutMs = 15000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await this.eval(`Boolean((${predicateJs}))`)) {
        return true;
      }
      await delay(120);
    }
    throw new Error(`Timed out waiting for [${label}]`);
  }

  async waitForText(text) {
    return this.waitFor(
      `document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`,
      text,
    );
  }

  async setInputValue(selector, value) {
    await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('Input not found: ' + ${JSON.stringify(selector)});
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  }

  async setSelectValue(selector, value) {
    await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('Select not found: ' + ${JSON.stringify(selector)});
      el.value = ${JSON.stringify(value)};
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  }

  async clickButton(text) {
    const ok = await this.eval(`(() => {
      const candidates = [...document.querySelectorAll('button, a')];
      const el = candidates.find((b) => b.innerText.trim().includes(${JSON.stringify(text)}) && !b.disabled);
      if (!el) return false;
      el.click();
      return true;
    })()`);
    if (!ok) {
      throw new Error(`Button not found or disabled: ${text}`);
    }
    await delay(150);
  }

  async waitForToastsGone() {
    await this.waitFor(
      `document.querySelectorAll('[data-sonner-toast]').length === 0`,
      "toasts cleared",
      10000,
    ).catch(() => undefined);
    await delay(250);
  }

  async setTheme(theme) {
    await this.eval(`(() => {
      localStorage.setItem('infralens.theme', ${JSON.stringify(theme)});
      document.documentElement.classList.remove('dark', 'light');
      document.documentElement.classList.add(${JSON.stringify(theme)});
      document.documentElement.dataset.theme = ${JSON.stringify(theme)};
    })()`);
    await delay(200);
  }

  async setViewport(width, height, mobile = false) {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
    await delay(250);
  }

  async scrollToElementByText(text) {
    await this.eval(`(() => {
      const els = [...document.querySelectorAll('h1, h2, h3, div, p, span')];
      const target = els.find((e) => e.textContent && e.textContent.trim().includes(${JSON.stringify(text)}));
      if (target) target.scrollIntoView({ behavior: 'instant', block: 'center' });
    })()`);
    await delay(200);
  }

  async capture(name) {
    if (!this.screenshotsDir) return;
    await this.waitForToastsGone();
    await delay(250);
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    fs.mkdirSync(this.screenshotsDir, { recursive: true });
    fs.writeFileSync(
      path.join(this.screenshotsDir, `${name}.png`),
      Buffer.from(data, "base64"),
    );
  }
}

async function main() {
  const { skipBuild, screenshotsDir } = parseCliArgs(process.argv.slice(2));
  if (!skipBuild) {
    const buildRes = spawnSync(
      process.platform === "win32" ? "npm.cmd" : "npm",
      ["run", "build"],
      {
        cwd: REPO_ROOT,
        stdio: "inherit",
        shell: process.platform === "win32",
      },
    );
    if (buildRes.error) {
      throw buildRes.error;
    }
    if (buildRes.status !== 0) {
      process.exit(buildRes.status ?? 1);
    }
  }

  const chromePath = findChromeExecutable();
  const { MongoMemoryServer } = await import(
    pathToFileURL(
      path.join(REPO_ROOT, "node_modules", "mongodb-memory-server", "index.js"),
    ).href
  );

  const mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 30000 } });
  const apiPort = await getFreePort();
  const uiPort = await getFreePort();
  const debugPort = await getFreePort();
  const uiOrigin = `http://127.0.0.1:${uiPort}`;

  // Test-only isolated environment (never connects to Atlas or live AWS)
  process.env.NODE_ENV = "test";
  process.env.PORT = String(apiPort);
  process.env.CLIENT_URL = uiOrigin;
  process.env.MONGODB_URI = mongod.getUri();
  process.env.MONGODB_DB_NAME = "infralens_e2e_aws_mock";
  process.env.JWT_SECRET = "e2e-ephemeral-test-secret-with-more-than-32-chars";
  process.env.LOG_LEVEL = "warn";
  process.env.AWS_INTEGRATION_ENABLED = "true";
  process.env.AWS_INTEGRATION_MODE = "assume_role";
  process.env.AWS_INTEGRATION_ALLOWED_ROLE_ARNS = ALLOWED_ROLE_ARN;
  process.env.AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS = ALLOWED_ACCOUNT;
  process.env.AWS_INTEGRATION_ALLOWED_REGIONS = "ap-south-1,us-east-1";
  process.env.AWS_COST_EXPLORER_ENABLED = "false";
  process.env.AWS_CLOUDWATCH_ENABLED = "true";

  const { env } = await import(
    pathToFileURL(path.join(REPO_ROOT, "server", "dist", "config", "env.js")).href
  );
  const { connectDatabase, disconnectDatabase } = await import(
    pathToFileURL(SERVER_DB_PATH).href
  );
  const { setCloudProviderAdapterForTesting, resetCloudProviderAdapterForTesting } =
    await import(pathToFileURL(CLOUD_SVC_PATH).href);
  const { setAwsClientFactoryForTesting, resetAwsClientFactoryForTesting } = await import(
    pathToFileURL(AWS_FACTORY_PATH).href
  );
  const { default: app } = await import(pathToFileURL(SERVER_APP_PATH).href);

  let denyNextCloudWatchCall = false;

  setAwsClientFactoryForTesting({
    createStsClient: (_r, creds) => ({
      send: async () =>
        creds
          ? { Account: ALLOWED_ACCOUNT }
          : {
              Credentials: {
                AccessKeyId: "ASIAIOSFODNN7EXAMPLE",
                SecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
                SessionToken: "mock-e2e-session-token",
              },
            },
    }),
    createEc2Client: () => ({ send: async () => ({ Reservations: [] }) }),
    createRdsClient: () => ({ send: async () => ({ DBInstances: [] }) }),
    createS3Client: () => ({ send: async () => ({ Buckets: [] }) }),
    createCostExplorerClient: () => ({
      send: async () => {
        const now = new Date();
        const y = now.getUTCFullYear();
        const m = String(now.getUTCMonth() + 1).padStart(2, "0");
        const prevM = String(now.getUTCMonth() === 0 ? 12 : now.getUTCMonth()).padStart(
          2,
          "0",
        );
        const prevY = now.getUTCMonth() === 0 ? y - 1 : y;
        return {
          ResultsByTime: [
            {
              TimePeriod: { Start: `${prevY}-${prevM}-01`, End: `${prevY}-${prevM}-02` },
              Estimated: false,
              Groups: [
                {
                  Keys: ["Amazon Relational Database Service"],
                  Metrics: { UnblendedCost: { Amount: "18.50", Unit: "USD" } },
                },
              ],
            },
            {
              TimePeriod: { Start: `${y}-${m}-01`, End: `${y}-${m}-02` },
              Estimated: false,
              Groups: [
                {
                  Keys: ["Amazon EC2"],
                  Metrics: { UnblendedCost: { Amount: "24.20", Unit: "USD" } },
                },
                {
                  Keys: ["Amazon Relational Database Service"],
                  Metrics: { UnblendedCost: { Amount: "19.80", Unit: "USD" } },
                },
                {
                  Keys: ["Amazon Simple Storage Service"],
                  Metrics: { UnblendedCost: { Amount: "4.15", Unit: "USD" } },
                },
              ],
            },
            {
              TimePeriod: { Start: `${y}-${m}-02`, End: `${y}-${m}-03` },
              Estimated: true,
              Groups: [
                {
                  Keys: ["Amazon EC2"],
                  Metrics: { UnblendedCost: { Amount: "28.40", Unit: "USD" } },
                },
                {
                  Keys: ["AWS Cost Explorer"],
                  Metrics: { UnblendedCost: { Amount: "0.02", Unit: "USD" } },
                },
              ],
            },
          ],
        };
      },
    }),
    createCloudWatchClient: () => ({
      send: async (cmd) => {
        if (denyNextCloudWatchCall) {
          const err = new Error("AccessDenied");
          err.name = "AccessDenied";
          err.$metadata = { httpStatusCode: 403 };
          throw err;
        }
        const nowMs = Date.now();
        const t1 = new Date(nowMs - 10 * 60 * 1000);
        const t2 = new Date(nowMs - 5 * 60 * 1000);
        const results = (cmd.input.MetricDataQueries ?? []).map((q) => {
          const m = q.MetricStat?.Metric?.MetricName;
          if (m === "CPUUtilization") {
            const isEc2 = q.MetricStat?.Metric?.Namespace === "AWS/EC2";
            return {
              Id: q.Id,
              Timestamps: [t1, t2],
              Values: isEc2 ? [76.4, 81.2] : [38.0, 41.5],
            };
          }
          if (m === "NetworkIn") {
            return { Id: q.Id, Timestamps: [t1, t2], Values: [420000, 515000] };
          }
          if (m === "NetworkOut") {
            return { Id: q.Id, Timestamps: [t1, t2], Values: [185000, 210000] };
          }
          if (m === "StatusCheckFailed") {
            return { Id: q.Id, Timestamps: [t1, t2], Values: [0, 0] };
          }
          if (m === "DatabaseConnections") {
            return { Id: q.Id, Timestamps: [t1, t2], Values: [18, 22] };
          }
          if (m === "FreeStorageSpace") {
            return {
              Id: q.Id,
              Timestamps: [t1, t2],
              Values: [42949672960, 42949672960],
            };
          }
          if (m === "FreeableMemory") {
            return { Id: q.Id, Timestamps: [t1, t2], Values: [2147483648, 2147483648] };
          }
          if (m === "ReadLatency") {
            return { Id: q.Id, Timestamps: [t1, t2], Values: [0.0022, 0.0025] };
          }
          if (m === "WriteLatency") {
            return { Id: q.Id, Timestamps: [t1, t2], Values: [0.0038, 0.0041] };
          }
          if (m === "BucketSizeBytes") {
            return {
              Id: q.Id,
              Timestamps: [new Date(nowMs - 86400_000), new Date(nowMs)],
              Values: [2684354560, 3221225472],
            };
          }
          if (m === "NumberOfObjects") {
            return {
              Id: q.Id,
              Timestamps: [new Date(nowMs - 86400_000), new Date(nowMs)],
              Values: [1420, 1685],
            };
          }
          return { Id: q.Id, Timestamps: [], Values: [] };
        });
        return { MetricDataResults: results };
      },
    }),
  });

  let syncRunCount = 0;

  setCloudProviderAdapterForTesting({
    provider: "AWS",
    async testConnection(target) {
      return {
        verifiedAccountId: ALLOWED_ACCOUNT,
        verifiedAt: new Date().toISOString(),
        serviceChecks: [
          {
            service: "EC2",
            region: target.regions[0] ?? "ap-south-1",
            status: "SUCCEEDED",
            discoveredCount: 1,
            message: "Discovered 1 EC2 instance.",
          },
          {
            service: "RDS",
            region: target.regions[0] ?? "ap-south-1",
            status: "SUCCEEDED",
            discoveredCount: 1,
            message: "Discovered 1 RDS DB instance.",
          },
          {
            service: "S3",
            region: target.regions[0] ?? "ap-south-1",
            status: "SUCCEEDED",
            discoveredCount: 1,
            message: "Discovered 1 S3 bucket.",
          },
        ],
      };
    },
    async discoverResources() {
      return {
        verifiedAccountId: ALLOWED_ACCOUNT,
        discoveredAt: new Date().toISOString(),
        complete: true,
        partialFailure: false,
        regionsChecked: ["ap-south-1"],
        resources: [
          {
            discoveryKey: `AWS:${ALLOWED_ACCOUNT}:ap-south-1:EC2:i-0mockec2`,
            name: "aws-checkout-ec2",
            provider: "AWS",
            type: "EC2",
            region: "ap-south-1",
            cloudAccountId: ALLOWED_ACCOUNT,
            cloudScope: "ap-south-1",
            externalResourceId: "i-0mockec2",
            providerState: "running",
            status: "UNKNOWN",
            monthlyCostUsd: "0.00",
            costEstimateSet: false,
            tags: [],
            metadata: { awsResourceId: "i-0mockec2", instanceType: "t3.small" },
          },
          {
            discoveryKey: `AWS:${ALLOWED_ACCOUNT}:ap-south-1:RDS:orders-mock-rds`,
            name: "orders-mock-rds",
            provider: "AWS",
            type: "RDS",
            region: "ap-south-1",
            cloudAccountId: ALLOWED_ACCOUNT,
            cloudScope: "ap-south-1",
            externalResourceId: "orders-mock-rds",
            providerState: "available",
            status: "UNKNOWN",
            monthlyCostUsd: "0.00",
            costEstimateSet: false,
            tags: [],
            metadata: { awsResourceId: "orders-mock-rds", engine: "postgres" },
          },
          {
            discoveryKey: `AWS:${ALLOWED_ACCOUNT}:global:S3:infralens-mock-artifacts`,
            name: "infralens-mock-artifacts",
            provider: "AWS",
            type: "S3",
            region: "ap-south-1",
            cloudAccountId: ALLOWED_ACCOUNT,
            cloudScope: "global",
            externalResourceId: "infralens-mock-artifacts",
            providerState: "bucket-present",
            status: "UNKNOWN",
            monthlyCostUsd: "0.00",
            costEstimateSet: false,
            tags: [],
            metadata: {
              awsResourceId: "infralens-mock-artifacts",
              bucketRegion: "ap-south-1",
            },
          },
        ],
        serviceChecks: [
          {
            service: "EC2",
            region: "ap-south-1",
            status: "SUCCEEDED",
            discoveredCount: 1,
            message: "OK",
          },
          {
            service: "RDS",
            region: "ap-south-1",
            status: "SUCCEEDED",
            discoveredCount: 1,
            message: "OK",
          },
          {
            service: "S3",
            region: "ap-south-1",
            status: "SUCCEEDED",
            discoveredCount: 1,
            message: "OK",
          },
        ],
      };
    },
    normalizeResource(raw) {
      return raw;
    },
    async synchronizeResources(_target, existing) {
      syncRunCount += 1;
      const discovery = await this.discoverResources();
      if (syncRunCount >= 2 && existing[0]) {
        return {
          discovery: {
            ...discovery,
            resources: discovery.resources.slice(1),
          },
          matchedResourceIds: new Map(
            existing.slice(1).map((item, i) => [item.id, discovery.resources[i + 1]]),
          ),
          newlyDiscovered: [],
          missingResourceIds: [existing[0].id],
        };
      }
      const matched = new Map();
      for (const item of existing) {
        const found = discovery.resources.find(
          (r) => r.externalResourceId === item.externalResourceId,
        );
        if (found) {
          matched.set(item.id, {
            ...found,
            providerState: found.type === "EC2" ? "stopped" : found.providerState,
          });
        }
      }
      return {
        discovery,
        matchedResourceIds: matched,
        newlyDiscovered: [],
        missingResourceIds: [],
      };
    },
  });

  await connectDatabase({
    uri: process.env.MONGODB_URI,
    dbName: process.env.MONGODB_DB_NAME,
  });
  const apiServer = http.createServer(app);
  await new Promise((r) => apiServer.listen(apiPort, "127.0.0.1", r));
  const uiServer = createStaticAndProxyServer(apiPort);
  await new Promise((r) => uiServer.listen(uiPort, "127.0.0.1", r));

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "infralens-e2e-aws-"));
  const chromeProc = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      "--window-size=1440,900",
      "--no-first-run",
      "--no-default-browser-check",
      ...(process.platform === "linux" ? ["--no-sandbox"] : []),
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let cdp = null;
  try {
    let pageTarget = null;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        pageTarget = (await res.json()).find((t) => t.type === "page");
        if (pageTarget) {
          break;
        }
      } catch {
        // retry
      }
      await delay(200);
    }
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error("Could not connect to headless Chrome DevTools target.");
    }

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl, screenshotsDir);
    await cdp.connect();
    await cdp.setViewport(1440, 900, false);

    // Register user & onboard connection
    await cdp.send("Page.navigate", { url: `${uiOrigin}/register` });
    await cdp.waitFor("document.querySelector('input[name=\"name\"]')", "register form");
    await cdp.setInputValue('input[name="name"]', "Cloud FinOps Tester");
    await cdp.setInputValue('input[name="email"]', "aws.mock.e2e@example.com");
    await cdp.setInputValue('input[name="password"]', "InfraLens@2026!");
    await cdp.setInputValue('input[name="confirmPassword"]', "InfraLens@2026!");
    await cdp.clickButton("Create account");
    await cdp.waitForText("Operations Overview");

    await cdp.clickButton("Cloud Integrations");
    await cdp.waitForText("Amazon Web Services (AWS)");
    await cdp.clickButton("Connect AWS");
    await cdp.setInputValue("#aws-connection-name", "AWS Test Staging");
    await cdp.clickButton("Generate External ID");
    await cdp.waitForText("Server-Generated External ID");
    await cdp.clickButton("Continue to Role ARN");
    await cdp.setInputValue("#aws-role-arn", ALLOWED_ROLE_ARN);
    await cdp.clickButton("Verify Connection");
    await cdp.waitForText("Verified delegated role access");
    await cdp.clickButton("Proceed to Discovery");
    await cdp.clickButton("Discover Resources");
    await cdp.waitForText("aws-checkout-ec2");
    await cdp.clickButton("Import Selected (3)");
    await cdp.waitForText("Imported resources: 3");

    // Disabled billing screen check & screenshot
    await cdp.clickButton("Cost Analytics");
    await cdp.waitForText("AWS Cost Explorer Feature Disabled");
    await cdp.capture("14-billing-disabled");

    // Enable Cost Explorer in test runtime and refresh via confirmation modal
    env.AWS_COST_EXPLORER_ENABLED = true;
    await cdp.send("Page.reload", { ignoreCache: true });
    await cdp.waitForText("No Cached AWS Billing Data Yet");
    await cdp.clickButton("Refresh Costs");
    await cdp.waitForText("Confirm Billable AWS Cost Explorer Refresh");
    await cdp.clickButton("Refresh AWS Costs");
    await cdp.waitForText("$76.57");
    const hasNegZero = await cdp.eval(`document.body.innerText.includes("-$0.00")`);
    if (hasNegZero) {
      throw new Error("Unexpected -$0.00 rendered on Cost Analytics page.");
    }

    await cdp.setTheme("dark");
    await cdp.capture("01-cost-analytics-dark");
    await cdp.scrollToElementByText("Daily Expenditure Trend");
    await cdp.capture("03-daily-cost-trend");
    await cdp.scrollToElementByText("Service-Wise Expenditure");
    await cdp.capture("04-service-cost-breakdown");

    await cdp.setTheme("light");
    await cdp.eval("window.scrollTo(0, 0)");
    await delay(200);
    await cdp.capture("02-cost-analytics-light");

    await cdp.setViewport(390, 844, true);
    await cdp.setTheme("dark");
    const mobileCostOverflow = await cdp.eval(
      `document.documentElement.scrollWidth > window.innerWidth + 2`,
    );
    if (mobileCostOverflow) {
      throw new Error("Horizontal overflow on mobile Cost Analytics view.");
    }
    await cdp.capture("12-mobile-cost-analytics");
    await cdp.setViewport(1440, 900, false);

    // Dashboard unknown health & unset cost + separate cached AWS cost check
    await cdp.clickButton("Overview");
    await cdp.waitForText("Unknown Health");
    await cdp.waitForText("No health observations available");
    await cdp.waitForText("No estimates available");
    await cdp.waitForText("Monitoring Coverage");
    await cdp.capture("10-dashboard-unknown-health");
    await cdp.capture("11-dashboard-unset-costs");

    // Monitoring permission error scenario first
    denyNextCloudWatchCall = true;
    await cdp.clickButton("Monitoring");
    await cdp.waitForText("CloudWatch Monitoring");
    await cdp.clickButton("Refresh Metrics");
    await cdp.waitForText("Confirm AWS CloudWatch Metrics Refresh");
    await cdp.clickButton("Refresh CloudWatch Metrics");
    await cdp.waitForText("AWS denied cloudwatch:GetMetricData");
    await cdp.capture("15-monitoring-permission-error");
    await cdp.clickButton("Cancel");

    // Now succeed CloudWatch metrics retrieval
    denyNextCloudWatchCall = false;
    await cdp.clickButton("Refresh Metrics");
    await cdp.waitForText("Confirm AWS CloudWatch Metrics Refresh");
    await cdp.clickButton("Refresh CloudWatch Metrics");
    await cdp.waitForText("aws-checkout-ec2");
    await cdp.capture("05-monitoring-overview");

    await cdp.scrollToElementByText("aws-checkout-ec2");
    await cdp.capture("06-ec2-monitoring");
    await cdp.scrollToElementByText("orders-mock-rds");
    await cdp.capture("07-rds-monitoring");
    await cdp.scrollToElementByText("infralens-mock-artifacts");
    await cdp.capture("08-s3-storage-monitoring");

    await cdp.setViewport(390, 844, true);
    await cdp.eval("window.scrollTo(0, 0)");
    await cdp.capture("13-mobile-monitoring");
    await cdp.setViewport(1440, 900, false);

    // Resource detail CloudWatch panel
    await cdp.clickButton("aws-checkout-ec2");
    await cdp.waitForText("AWS CloudWatch Monitoring (Cached)");
    await cdp.scrollToElementByText("AWS CloudWatch Monitoring (Cached)");
    await cdp.capture("09-resource-monitoring-details");

    // Sync -> Stale warning check -> Disconnect
    await cdp.clickButton("Cloud Integrations");
    await cdp.waitForText("AWS Test Staging");
    await cdp.clickButton("Sync Now");
    await cdp.waitForText("Updated 1");
    await cdp.clickButton("Sync Now");
    await cdp.waitForText("Stale 1");

    // Register a manual resource so Resources Source filtering (CLOUD_IMPORT vs MANUAL vs All) is verified with mixed inventory
    await cdp.eval(`(async () => {
      const res = await fetch('/api/v1/resources', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          name: 'manual-edge-gateway',
          provider: 'AWS',
          type: 'LOAD_BALANCER',
          environment: 'PRODUCTION',
          region: 'ap-south-1',
          status: 'HEALTHY',
          monthlyCostUsd: '25.00',
        }),
      });
      if (!res.ok) {
        throw new Error('Failed to create manual resource for mixed source E2E check: ' + res.status);
      }
    })()`);

    await cdp.clickButton("View Imported Resources");
    await cdp.waitForText("Stale Cloud Resources Detected");
    await cdp.waitForText("Present");
    await cdp.waitForText("Health Unverified");

    const cloudFilteredHasManual = await cdp.eval(
      `document.body.innerText.includes("manual-edge-gateway")`,
    );
    if (cloudFilteredHasManual) {
      throw new Error(
        "Expected CLOUD_IMPORT source filter to exclude manual-edge-gateway.",
      );
    }

    await cdp.setSelectValue('select[aria-label="Filter by resource source"]', "MANUAL");
    await cdp.waitForText("manual-edge-gateway");
    const manualFilteredHasImported = await cdp.eval(
      `document.body.innerText.includes("aws-checkout-ec2")`,
    );
    if (manualFilteredHasImported) {
      throw new Error("Expected MANUAL source filter to exclude aws-checkout-ec2.");
    }

    await cdp.setSelectValue('select[aria-label="Filter by resource source"]', "");
    await cdp.waitForText("aws-checkout-ec2");
    await cdp.waitForText("manual-edge-gateway");
    const overflow = await cdp.eval(
      `document.documentElement.scrollWidth > window.innerWidth + 2`,
    );
    if (overflow) {
      throw new Error("Unexpected horizontal overflow detected on Resources table.");
    }
    await cdp.eval(
      `document.querySelector('button[aria-label="Inspect health details for infralens-mock-artifacts"]')?.click()`,
    );
    await cdp.waitForText("Capacity Metrics Available");
    await cdp.waitForText("AWS Provider State");
    await cdp.eval(
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
    );

    await cdp.clickButton("Cloud Integrations");
    await cdp.waitForText("AWS Test Staging");
    await cdp.clickButton("Disconnect");
    await cdp.waitForText('Disconnect "AWS Test Staging"?');
    await cdp.clickButton("Disconnect AWS");
    await cdp.waitForText("Disconnected");

    if (cdp.pageErrors.length || cdp.consoleErrors.length || cdp.failed5xx.length) {
      throw new Error(
        JSON.stringify({
          pageErrors: cdp.pageErrors,
          consoleErrors: cdp.consoleErrors,
          failed5xx: cdp.failed5xx,
        }),
      );
    }
    console.log(
      "MOCKED AWS BROWSER E2E PASSED (0 errors, discovery, costs, monitoring, dashboard, stale & disconnect verified).",
    );
  } finally {
    resetAwsClientFactoryForTesting();
    resetCloudProviderAdapterForTesting();
    try {
      await cdp?.send("Browser.close");
    } catch {
      // ignore
    }
    try {
      cdp?.ws?.close();
    } catch {
      // ignore
    }
    try {
      chromeProc.kill();
    } catch {
      // ignore
    }
    await new Promise((r) => uiServer.close(r));
    await new Promise((r) => apiServer.close(r));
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
