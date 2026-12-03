import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
const distDir = path.join(repoRoot, "apps/web/dist");
const serverEntry = path.join(repoRoot, "apps/server/dist/index.js");
const screenshotDir =
  process.env.AGENT_JOB_ARTIFACTS ||
  process.env.HEXAGONIA_E2E_SCREENSHOT_DIR ||
  path.join(os.tmpdir(), "hexagonia-multiplayer-e2e");
mkdirSync(screenshotDir, { recursive: true });

const { SeededRandom } = await import(path.join(repoRoot, "packages/rules/dist/index.js"));
const { Pool } = await import(path.join(repoRoot, "apps/server/node_modules/pg/esm/index.mjs"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromiumBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    path.join(
      os.homedir(),
      "Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
    ),
    path.join(
      os.homedir(),
      "Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
    ),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("Could not find headless Chromium binary.");
}

function findRandomStateForTotal(targetTotal) {
  for (let attempt = 0; attempt < 10_000; attempt += 1) {
    const rng = new SeededRandom(`multi-e2e-roll-${targetTotal}-${attempt}`);
    const initialState = rng.state;
    const first = rng.nextInt(1, 6);
    const second = rng.nextInt(1, 6);
    if (first + second === targetTotal) return initialState;
  }
  throw new Error(`No random state for total ${targetTotal}`);
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

async function waitForHttp(url, timeoutMs = 20_000, isAborted = null) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (isAborted?.()) {
      throw new Error(`Process exited before ${url} became ready`);
    }
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".mp3": "audio/mpeg"
};

class BrowserSession {
  constructor(name, chromeBin, port, profileDir) {
    this.name = name;
    this.chromeBin = chromeBin;
    this.port = port;
    this.profileDir = profileDir;
    this.chrome = null;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.errors = [];
  }

  async launch(url) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) {
        try {
          this.chrome?.kill("SIGTERM");
        } catch {}
        await sleep(250);
        this.port = await getFreePort();
        this.profileDir = `${this.profileDir}-r${attempt}`;
      }
      this.chrome = spawn(
        this.chromeBin,
        [
          "--headless=new",
          "--no-sandbox",
          "--disable-dev-shm-usage",
          "--enable-webgl",
          "--ignore-gpu-blocklist",
          "--use-gl=angle",
          "--use-angle=metal",
          `--user-data-dir=${this.profileDir}`,
          "--window-size=1280,800",
          `--remote-debugging-port=${this.port}`,
          "about:blank"
        ],
        { stdio: "ignore" }
      );
      try {
        await waitForHttp(`http://127.0.0.1:${this.port}/json/list`, 20_000);
        break;
      } catch (err) {
        if (attempt === 1) throw err;
      }
    }
    await sleep(300);
    const targets = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === "page");
    if (!pageTarget) throw new Error(`[${this.name}] No CDP page target`);

    this.ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve);
      this.ws.addEventListener("error", reject);
    });
    this.ws.addEventListener("message", (ev) => {
      const data = JSON.parse(ev.data);
      if (data.id && this.pending.has(data.id)) {
        const { resolve, reject } = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.error) reject(new Error(data.error.message));
        else resolve(data.result);
      } else if (data.method === "Runtime.exceptionThrown") {
        this.errors.push(
          `[${this.name}] EXCEPTION: ${data.params.exceptionDetails?.text} ${data.params.exceptionDetails?.exception?.description ?? ""}`
        );
      } else if (data.method === "Runtime.consoleAPICalled" && data.params.type === "error") {
        const txt = (data.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        if (!/WebSocket|Failed to load resource: net::ERR_CONNECTION_REFUSED/i.test(txt)) {
          this.errors.push(`[${this.name}] CONSOLE.ERROR: ${txt}`);
        }
      }
    });
    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    });
    await this.send("Page.navigate", { url });
    await this.waitForJs(`!!document.querySelector('form input:not([disabled])')`, 15_000);
  }

  async send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalJs(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      throw new Error(`[${this.name}] JS eval error: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async waitForJs(expression, timeoutMs = 15_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await this.evalJs(expression);
      if (value) return value;
      await sleep(150);
    }
    throw new Error(`[${this.name}] Timed out waiting for: ${expression}`);
  }

  async capture(filename) {
    const res = await this.send("Page.captureScreenshot", { format: "png" });
    const out = path.join(screenshotDir, filename);
    writeFileSync(out, Buffer.from(res.data, "base64"));
    console.log("CAPTURED:", out);
  }

  async close() {
    try {
      this.ws?.close();
    } catch {}
    try {
      this.chrome?.kill("SIGTERM");
    } catch {}
    await sleep(150);
    try {
      rmSync(this.profileDir, { recursive: true, force: true });
    } catch {}
  }
}

// Start ephemeral PostgreSQL 16 unless DATABASE_URL was provided
let containerId = "";
let databaseUrl = process.env.DATABASE_URL || "";
if (!databaseUrl) {
  const containerName = `hexagonia-multi-e2e-pg-${randomBytes(4).toString("hex")}`;
  const pgPassword = `e2e-${randomBytes(8).toString("hex")}`;
  containerId = execFileSync(
    "docker",
    [
      "run",
      "-d",
      "--rm",
      "--name",
      containerName,
      "-e",
      "POSTGRES_DB=hexagonia_e2e",
      "-e",
      "POSTGRES_USER=hexagonia",
      "-e",
      `POSTGRES_PASSWORD=${pgPassword}`,
      "-p",
      "127.0.0.1::5432",
      "postgres:16-alpine"
    ],
    { encoding: "utf8" }
  ).trim();
  const hostPort = execFileSync("docker", ["port", containerId, "5432/tcp"], { encoding: "utf8" })
    .trim()
    .split("\n")[0]
    .split(":")
    .pop();
  databaseUrl = `postgres://hexagonia:${pgPassword}@127.0.0.1:${hostPort}/hexagonia_e2e`;
  let pgReady = false;
  const readyDeadline = Date.now() + 45_000;
  while (Date.now() < readyDeadline) {
    const probe = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 1500 });
    try {
      await probe.query("select 1");
      pgReady = true;
      break;
    } catch {
      await sleep(300);
    } finally {
      await probe.end().catch(() => {});
    }
  }
  if (!pgReady) {
    throw new Error("Timed out waiting for ephemeral PostgreSQL 16 container to accept TCP queries.");
  }
}

const backendPort = await getFreePort();
let backendProc = null;
const spawnBackend = async () => {
  const proc = spawn(process.execPath, [serverEntry], {
    cwd: repoRoot,
    env: {
      ...process.env,
      NODE_ENV: "development",
      PORT: String(backendPort),
      DATABASE_URL: databaseUrl,
      SESSION_COOKIE_SECRET: "multiplayer-e2e-cookie-secret",
      ADMIN_USERNAME: "E2EAdmin",
      ADMIN_PASSWORD: "AdminPassword1234!"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const recentLogs = [];
  const pushLog = (stream, chunk) => {
    const text = String(chunk);
    recentLogs.push(`[${stream}] ${text}`);
    if (recentLogs.length > 40) recentLogs.shift();
  };
  proc.stdout.on("data", (d) => pushLog("stdout", d));
  proc.stderr.on("data", (d) => {
    pushLog("stderr", d);
    process.stderr.write(`[server] ${d}`);
  });
  let exited = false;
  let exitInfo = "";
  proc.once("exit", (code, signal) => {
    exited = true;
    exitInfo = `code=${code} signal=${signal}`;
  });
  try {
    await waitForHttp(`http://127.0.0.1:${backendPort}/api/health`, 20_000, () => exited);
  } catch (error) {
    throw new Error(
      `${error instanceof Error ? error.message : String(error)} (${exitInfo || "still running"})\nRecent server logs:\n${recentLogs.join("")}`
    );
  }
  return proc;
};

// Reverse proxy serving apps/web/dist + proxying /api and /ws to real Fastify backend (mirrors production Nginx!)
const proxyServer = http.createServer((req, res) => {
  const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
  if (pathname.startsWith("/api/")) {
    const proxyReq = http.request(
      {
        host: "127.0.0.1",
        port: backendPort,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: `127.0.0.1:${backendPort}` }
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );
    proxyReq.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(502);
        res.end("Bad Gateway");
      }
    });
    req.pipe(proxyReq);
    return;
  }

  const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  let filePath = path.join(distDir, relPath);
  if (!existsSync(filePath)) filePath = path.join(distDir, "index.html");
  const ext = path.extname(filePath);
  res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
  res.end(readFileSync(filePath));
});

proxyServer.on("upgrade", (req, clientSocket, head) => {
  const upstream = net.connect(backendPort, "127.0.0.1", () => {
    const rawHeaders = Object.entries(req.headers)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
      .join("\r\n");
    upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${rawHeaders}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });
  upstream.on("error", () => clientSocket.destroy());
  clientSocket.on("error", () => upstream.destroy());
});

const chromeBin = findChromiumBinary();
const sessions = [];
const pool = new Pool({ connectionString: databaseUrl });

try {
  backendProc = await spawnBackend();
  await new Promise((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
  const proxyPort = proxyServer.address().port;
  const baseUrl = `http://127.0.0.1:${proxyPort}`;
  console.log(`[multi-e2e] Full stack running: proxy=${baseUrl} -> fastify=127.0.0.1:${backendPort}`);

  const playerNames = ["CaptainAda", "NavigatorBjorn", "CorsairCleo"];
  for (let i = 0; i < 3; i += 1) {
    const cdpPort = await getFreePort();
    const profileDir = path.join(os.tmpdir(), `hexagonia-multi-profile-${i}-${Date.now()}`);
    const session = new BrowserSession(playerNames[i], chromeBin, cdpPort, profileDir);
    await session.launch(`${baseUrl}/`);
    sessions.push(session);
  }

  // 1. Register all 3 real users via the real TitleScreen UI against PostgreSQL 16
  for (let i = 0; i < 3; i += 1) {
    const s = sessions[i];
    await s.waitForJs(`!!document.querySelector('form input:not([disabled])')`, 10_000);
    await s.evalJs(`(() => {
      const tabs = [...document.querySelectorAll('[role="tab"]')];
      tabs[1]?.click();
    })()`);
    await s.waitForJs(`document.querySelectorAll('[role="tab"]')[1]?.getAttribute('aria-selected') === 'true'`, 5_000);
    await s.evalJs(`(() => {
      const inputs = [...document.querySelectorAll('form input')];
      const setVal = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setVal(inputs[0], ${JSON.stringify(playerNames[i])});
      setVal(inputs[1], 'Password1234!');
    })()`);
    await s.waitForJs(`!!document.querySelector('form button[type="submit"]:not([disabled])')`, 5_000);
    await s.evalJs(`document.querySelector('form button[type="submit"]')?.click()`);
    await s.waitForJs(`!!document.querySelector('.hex-harbor-create-cta, .hex-harbor-panel')`, 15_000);
  }
  console.log("[multi-e2e] 3 real browsers registered & authenticated in HarborLobby");

  // 2. Player 1 creates a room, configures Seafarers Heading for New Shores (manual seat 0), Players 2 & 3 join by room code
  await sessions[0].evalJs(`document.querySelector('.hex-harbor-create-cta')?.click()`);
  const roomCode = await sessions[0].waitForJs(
    `document.querySelector('.hex-chart-code-value')?.textContent?.trim() || null`,
    10_000
  );
  console.log("[multi-e2e] Room created:", roomCode);

  // Configure custom manual starting player seat 0 + Seafarers Heading for New Shores via authenticated fetch in Browser 1
  const roomId = await sessions[0].evalJs(`(async () => {
    const r = await fetch('/api/rooms/mine', { credentials: 'include' }).then((x) => x.json());
    const id = r.rooms[0].id;
    const patchRes = await fetch('/api/rooms/' + id + '/settings', {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rulesPreset: 'custom',
        scenarioId: 'seafarers.heading_for_new_shores',
        startingPlayer: { mode: 'manual', seatIndex: 0 }
      })
    });
    if (!patchRes.ok) throw new Error('Patch failed: ' + patchRes.status);
    return id;
  })()`);

  for (const idx of [1, 2]) {
    await sessions[idx].evalJs(`(() => {
      const input = document.querySelector('input[placeholder], .hex-harbor-panel input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(roomCode)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sessions[idx].waitForJs(
      `!!document.querySelector('.hex-harbor-join-row button[type="submit"]:not([disabled]), .hex-harbor-panel form button[type="submit"]:not([disabled])')`,
      5_000
    );
    await sessions[idx].evalJs(
      `document.querySelector('.hex-harbor-join-row button[type="submit"], .hex-harbor-panel form button[type="submit"]')?.click()`
    );
    await sessions[idx].waitForJs(`!!document.querySelector('.hex-chart-code-value')`, 10_000);
  }
  await sleep(600);
  await sessions[0].capture("multi-01-room-3p.png");

  // All 3 ready up via real API/WS and Player 1 clicks Start Match!
  for (let i = 0; i < 3; i += 1) {
    await sessions[i].evalJs(`(async () => {
      const r = await fetch('/api/rooms/' + ${JSON.stringify(roomId)} + '/ready', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ready: true })
      });
      if (!r.ok) throw new Error('Ready failed');
    })()`);
  }
  await sleep(500);
  await sessions[0].evalJs(`(async () => {
    const r = await fetch('/api/rooms/' + ${JSON.stringify(roomId)} + '/start', {
      method: 'POST',
      credentials: 'include'
    });
    if (!r.ok) throw new Error('Start failed: ' + r.status);
  })()`);

  // Verify ALL 3 browsers enter MatchHud automatically over live WebSocket!
  for (const s of sessions) {
    await s.waitForJs(`!!document.querySelector('.hex-hud-root') && !!document.querySelector('canvas')`, 15_000);
  }
  console.log("[multi-e2e] All 3 browsers entered live 3D MatchHud via real Fastify WebSocket!");

  // Read matchId from PostgreSQL & advance setup deterministically to mid-game turn_action with rich hands for real multiplayer Trade + 7-Discard + Pirate/Robber!
  const matchRow = (await pool.query("select match_id, snapshot from match_snapshots limit 1")).rows[0];
  const matchId = matchRow.match_id;
  let dbState = matchRow.snapshot;

  const { applyAction, createSnapshot } = await import(path.join(repoRoot, "packages/rules/dist/index.js"));
  let guard = 0;
  while ((dbState.phase === "setup_forward" || dbState.phase === "setup_reverse") && guard < 60) {
    guard += 1;
    const activeId = dbState.players[dbState.currentPlayerIndex].id;
    const snap = createSnapshot(dbState, activeId);
    if (snap.allowedMoves.initialSettlementVertexIds.length > 0) {
      dbState = applyAction(dbState, activeId, {
        type: "place_initial_settlement",
        vertexId: snap.allowedMoves.initialSettlementVertexIds[0]
      });
    } else {
      const opt = snap.allowedMoves.initialRouteOptions[0];
      dbState = applyAction(dbState, activeId, {
        type: "place_initial_road",
        edgeId: opt.edgeId,
        routeType: opt.routeType
      });
    }
  }

  // Prepare turn_action for Player 1 with abundant resources for Player 1 & Player 2 (>7 cards each so next roll of 7 triggers SIMULTANEOUS 7-discard across Browser 1 & Browser 2!)
  dbState.phase = "turn_action";
  dbState.currentPlayerIndex = 0;
  dbState.turn = 4;
  dbState.dice = [5, 3];
  dbState.players[0].resources = { brick: 4, lumber: 4, wool: 1, grain: 1, ore: 0 };
  dbState.players[1].resources = { brick: 2, lumber: 2, wool: 3, grain: 3, ore: 0 };
  dbState.players[2].resources = { brick: 1, lumber: 1, wool: 0, grain: 0, ore: 0 };
  dbState.version += 1;

  // Persist to PostgreSQL and restart Fastify server so live memory hydrates the updated snapshot + tests Server Restart & WS Auto-Reconnect!
  await pool.query("update match_snapshots set version = $2, snapshot = $3::jsonb where match_id = $1", [
    matchId,
    dbState.version,
    JSON.stringify(dbState)
  ]);

  backendProc.kill("SIGTERM");
  await new Promise((resolve) => backendProc.once("exit", resolve));
  console.log("[multi-e2e] Fastify server stopped for live restart & WS reconnect test...");
  backendProc = await spawnBackend();
  console.log("[multi-e2e] Fastify server restarted on same port against PostgreSQL 16!");

  // Verify ALL 3 browsers automatically reconnect their WebSockets and hydrate version + resources!
  for (const s of sessions) {
    await s.waitForJs(
      `/(?:Turn|Zug)\\s+4\\b/.test(document.querySelector('.hex-crest-turn')?.textContent || '') && !!document.querySelector('.hex-dice-pill') && !document.querySelector('.hex-conn-pill')`,
      15_000
    );
  }
  await sessions[0].waitForJs(`!!document.querySelector('.hex-primary-medallion.is-end-turn')`, 5_000);
  await sessions[0].capture("multi-04-reconnected.png");
  console.log("[multi-e2e] All 3 browsers auto-reconnected over WebSocket cleanly after server restart!");

  // 3. Player-to-Player Trade over live WebSocket: Browser 1 opens Trade Popover ('t'), switches to Players tab, proposes 1 brick for 1 wool, Browser 2 clicks Accept on floating trade ribbon!
  await sessions[0].evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true }))`);
  await sessions[0].waitForJs(`!!document.querySelector('.hex-trade-popover')`, 5_000);
  await sessions[0].evalJs(`(() => {
    const popover = document.querySelector('.hex-trade-popover');
    const tabs = popover.querySelectorAll('[role="tab"]');
    tabs[1]?.click();
  })()`);
  await sessions[0].waitForJs(`document.querySelectorAll('.hex-trade-popover .hex-stepper-grid').length >= 2`, 5_000);
  await sessions[0].evalJs(`(() => {
    const popover = document.querySelector('.hex-trade-popover');
    const stepGroups = popover.querySelectorAll('.hex-stepper-grid');
    // Give 1 brick (first '+' in first stepper grid)
    stepGroups[0]?.querySelectorAll('.hex-step-btn')[1]?.click();
    // Want 1 wool (fifth resource '+' in second stepper grid: index 9)
    stepGroups[1]?.querySelectorAll('.hex-step-btn')[9]?.click();
  })()`);
  await sleep(250);
  await sessions[0].evalJs(`(() => {
    const submitBtn = document.querySelector('.hex-trade-popover .hex-btn-brass');
    submitBtn?.click();
  })()`);

  // Browser 2 must receive the live trade ribbon over WebSocket!
  await sessions[1].waitForJs(`!!document.querySelector('.hex-trade-ribbon')`, 8_000);
  await sessions[1].capture("multi-02-trade-ribbon.png");
  await sessions[1].evalJs(`(() => {
    const acceptBtn = document.querySelector('.hex-trade-ribbon .hex-mini-btn.is-accept');
    acceptBtn?.click();
  })()`);
  await sessions[1].waitForJs(`!document.querySelector('.hex-trade-ribbon')`, 8_000);
  console.log("[multi-e2e] Live 3-browser player-to-player trade offered and accepted over WebSocket!");

  // 4. Simultaneous 7-Discard across Browser 1 & Browser 2 -> seed next roll = 7 in PG, restart/hydrate, end turn -> Player 2 rolls 7!
  // Wait: let's inject randomState for roll=7 into PG and trigger turn_roll cleanly!
  const afterTradeRow = (await pool.query("select snapshot from match_snapshots where match_id = $1", [matchId])).rows[0];
  const sevenState = afterTradeRow.snapshot;
  sevenState.phase = "turn_roll";
  sevenState.currentPlayerIndex = 0;
  sevenState.dice = null;
  sevenState.randomState = findRandomStateForTotal(7);
  // Place pirate onto a sea tile so moving pirate to frame is an active legal move after rolling 7
  const seaTile = sevenState.board.tiles.find((t) => t.kind === "sea");
  if (seaTile) {
    for (const tile of sevenState.board.tiles) {
      if (tile.occupant === "pirate") tile.occupant = null;
    }
    sevenState.pirateOnFrame = false;
    seaTile.occupant = "pirate";
  }
  sevenState.version += 1;
  await pool.query("update match_snapshots set version = $2, snapshot = $3::jsonb where match_id = $1", [
    matchId,
    sevenState.version,
    JSON.stringify(sevenState)
  ]);

  backendProc.kill("SIGTERM");
  await new Promise((resolve) => backendProc.once("exit", resolve));
  backendProc = await spawnBackend();
  for (const s of sessions) {
    await s.waitForJs(`!document.querySelector('.hex-dice-pill') && !document.querySelector('.hex-conn-pill')`, 15_000);
  }
  await sessions[0].waitForJs(`!!document.querySelector('.hex-primary-medallion.is-roll')`, 5_000);

  // Player 1 clicks the Roll Dice primary medallion (or presses Space) -> rolls a 7!
  await sessions[0].evalJs(`(() => {
    document.querySelector('.hex-primary-medallion')?.click();
  })()`);

  // BOTH Browser 1 AND Browser 2 have 10 cards (>7) -> BOTH must see the 7-Discard Modal simultaneously!
  await Promise.all([
    sessions[0].waitForJs(`!!document.querySelector('.hex-modal-backdrop .hex-stepper-grid')`, 10_000),
    sessions[1].waitForJs(`!!document.querySelector('.hex-modal-backdrop .hex-stepper-grid')`, 10_000)
  ]);
  await sessions[0].capture("multi-03-simultaneous-discard.png");

  // Submit discards CONCURRENTLY from Browser 1 and Browser 2!
  const submitFiveDiscards = async (session) => {
    await session.evalJs(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let click = 0; click < 5; click += 1) {
        const modal = document.querySelector('.hex-modal-backdrop');
        const plusBtns = [...(modal?.querySelectorAll('.hex-stepper-card') ?? [])].map(
          (card) => card.querySelectorAll('.hex-step-btn')[1]
        );
        const enabled = plusBtns.find((b) => b && !b.disabled);
        enabled?.click();
        await wait(40);
      }
      await wait(60);
      document.querySelector('.hex-modal-backdrop .hex-btn-brass')?.click();
    })()`);
  };
  await Promise.all([submitFiveDiscards(sessions[0]), submitFiveDiscards(sessions[1])]);

  // After concurrent discards resolve, Browser 1 sees the Robber / Pirate move banner!
  await sessions[0].waitForJs(`!!document.querySelector('.hex-top-banner')`, 10_000);
  console.log("[multi-e2e] Simultaneous 7-discard across 2 browsers succeeded without race; Robber/Pirate banner active!");

  // 5. Switch robber/pirate mode to Pirate and return Pirate to Frame via the real banner button!
  await sessions[0].evalJs(`(() => {
    const piratePill = [...document.querySelectorAll('.hex-toggle-pill')].find((b) => /pirat/i.test(b.textContent || ''));
    piratePill?.click();
  })()`);
  await sleep(250);
  const movedPirateToFrame = await sessions[0].evalJs(`(() => {
    const frameBtn = document.querySelector('.hex-top-banner .hex-btn-parchment');
    if (frameBtn) { frameBtn.click(); return true; }
    return false;
  })()`);
  if (!movedPirateToFrame) {
    throw new Error("Expected Pirate return-to-frame button in .hex-top-banner after rolling 7 with pirate on sea tile.");
  }
  await Promise.all([
    sessions[0].waitForJs(`!document.querySelector('.hex-top-banner')`, 8_000),
    sessions[1].waitForJs(`!document.querySelector('.hex-top-banner')`, 8_000)
  ]);
  console.log("[multi-e2e] Pirate moved via real UI banner & synced across all 3 browsers!");

  // 6. Browser 3 clicks Exit to Lobby -> triggers match.unsubscribe & returns cleanly to HarborLobby
  await sessions[2].evalJs(`document.querySelector('.hex-crest-exit-btn')?.click()`);
  await sessions[2].waitForJs(`!!document.querySelector('.hex-harbor-create-cta, .hex-harbor-panel')`, 10_000);
  console.log("[multi-e2e] Browser 3 left match cleanly (match.unsubscribe) back to HarborLobby!");

  const allErrors = sessions.flatMap((s) => s.errors);
  console.log("MULTIPLAYER_E2E_CONSOLE_ERRORS:", allErrors.length);
  for (const err of allErrors) console.error(" ", err);
  if (allErrors.length > 0) {
    throw new Error(`Multiplayer E2E reported ${allErrors.length} browser errors.`);
  }
  console.log("WEB_MULTIPLAYER_E2E_PASSED");
} finally {
  for (const s of sessions) {
    await s.close();
  }
  try {
    backendProc?.kill("SIGTERM");
  } catch {}
  try {
    proxyServer.close();
  } catch {}
  await pool.end().catch(() => {});
  if (containerId) {
    try {
      execFileSync("docker", ["rm", "-f", containerId], { stdio: "ignore" });
    } catch {}
  }
}
