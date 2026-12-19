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
  for (const arg of argv) {
    if (arg === "--skip-build") {
      skipBuild = true;
    }
  }
  return { skipBuild };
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
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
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
        this.consoleErrors.push(
          (msg.params.args || []).map((a) => a.value ?? "").join(" "),
        );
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

  async clickButton(text) {
    const ok = await this.eval(`(() => {
      const el = [...document.querySelectorAll('button, a')].find((b) => b.innerText.trim().includes(${JSON.stringify(text)}));
      if (!el) return false;
      el.click();
      return true;
    })()`);
    if (!ok) {
      throw new Error(`Button not found: ${text}`);
    }
    await delay(150);
  }
}

async function main() {
  const { skipBuild } = parseCliArgs(process.argv.slice(2));
  if (!skipBuild) {
    const buildRes = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], {
      cwd: REPO_ROOT,
      stdio: "inherit",
    });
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

  const { connectDatabase, disconnectDatabase } = await import(
    pathToFileURL(SERVER_DB_PATH).href
  );
  const { setCloudProviderAdapterForTesting, resetCloudProviderAdapterForTesting } =
    await import(pathToFileURL(CLOUD_SVC_PATH).href);
  const { default: app } = await import(pathToFileURL(SERVER_APP_PATH).href);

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
            discoveredCount: 0,
            message: "Discovered 0 RDS DB instances.",
          },
          {
            service: "S3",
            region: target.regions[0] ?? "ap-south-1",
            status: "SUCCEEDED",
            discoveredCount: 0,
            message: "Discovered 0 S3 buckets.",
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
        ],
        serviceChecks: [
          {
            service: "EC2",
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
        // Second sync simulates instance termination/removal -> STALE state
        return {
          discovery: { ...discovery, resources: [] },
          matchedResourceIds: new Map(),
          newlyDiscovered: [],
          missingResourceIds: [existing[0].id],
        };
      }
      const matched = new Map();
      if (existing[0]) {
        matched.set(existing[0].id, {
          ...discovery.resources[0],
          providerState: "stopped",
        });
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

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();

    await cdp.send("Page.navigate", { url: `${uiOrigin}/register` });
    await cdp.waitFor('document.querySelector(\'input[name="name"]\')', "register form");
    await cdp.setInputValue('input[name="name"]', "Cloud Tester");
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
    await cdp.clickButton("Import Selected (1)");
    await cdp.waitForText("Imported resources: 1");

    // First sync updates providerState without losing resource
    await cdp.clickButton("Sync Now");
    await cdp.waitForText("Updated 1");

    // Second sync transitions missing instance to STALE and checks warning banner in ResourcesPage
    await cdp.clickButton("Sync Now");
    await cdp.waitForText("Stale 1");

    await cdp.clickButton("View Imported Resources");
    await cdp.waitForText("aws-checkout-ec2");
    await cdp.waitForText("AWS Import");
    await cdp.waitForText("Unset estimate");
    await cdp.waitForText("Stale Cloud Resources Detected");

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
      "MOCKED AWS BROWSER E2E PASSED (0 errors, full lifecycle + stale UI warning verified).",
    );
  } finally {
    resetCloudProviderAdapterForTesting();
    try {
      await cdp?.send("Browser.close");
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
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

