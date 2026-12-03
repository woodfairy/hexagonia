import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
const distDir = path.join(repoRoot, "apps/web/dist");
const screenshotDir =
  process.env.AGENT_JOB_ARTIFACTS ||
  process.env.HEXAGONIA_E2E_SCREENSHOT_DIR ||
  path.join(os.tmpdir(), "hexagonia-e2e-screenshots");
mkdirSync(screenshotDir, { recursive: true });

const rulesMod = await import(path.join(repoRoot, "packages/rules/dist/index.js"));
const sharedMod = await import(path.join(repoRoot, "packages/shared/dist/index.js"));
const { createMatchState, createSnapshot, applyAction } = rulesMod;
const { createGameConfig, createRoomGameConfig, mergeRoomGameConfig } = sharedMod;

function findChromiumBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    path.join(os.homedir(), "Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
    path.join(os.homedir(), "Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error("Could not find headless Chromium binary for web-e2e verification.");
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

// Minimal RFC-6455 WebSocket frame helpers (text frames only, server <-> browser)
function encodeWsText(text) {
  const payload = Buffer.from(text, "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buffer) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const first = buffer[offset];
    const second = buffer[offset + 1];
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let payloadLen = second & 0x7f;
    let pos = offset + 2;
    if (payloadLen === 126) {
      if (pos + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(pos);
      pos += 2;
    } else if (payloadLen === 127) {
      if (pos + 8 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(pos));
      pos += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + payloadLen > buffer.length) break;
    let payload = buffer.subarray(pos + maskLen, pos + maskLen + payloadLen);
    if (masked) {
      const mask = buffer.subarray(pos, pos + 4);
      const unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i += 1) {
        unmasked[i] = payload[i] ^ mask[i % 4];
      }
      payload = unmasked;
    }
    offset = pos + maskLen + payloadLen;
    if (opcode === 0x1) {
      messages.push(payload.toString("utf8"));
    }
  }
  return { messages, remaining: buffer.subarray(offset) };
}

// Build a rich mid-game Seafarers Wonders of Catan state using REAL @hexagonia/rules!
function createRichSeafarersState() {
  const players = [
    { id: "u1", username: "CaptainAda", color: "red", seatIndex: 0 },
    { id: "u2", username: "NavigatorBjorn", color: "blue", seatIndex: 1 },
    { id: "u3", username: "CorsairCleo", color: "orange", seatIndex: 2 },
    { id: "u4", username: "ScribeDario", color: "green", seatIndex: 3 }
  ];
  let state = createMatchState({
    matchId: "match-e2e-wonders",
    roomId: "room-e2e-1",
    seed: "e2e-wonders-seed-2025",
    gameConfig: createGameConfig({
      rulesFamily: "seafarers",
      scenarioId: "seafarers.wonders_of_catan",
      layoutMode: "official_fixed",
      boardSize: "standard",
      startingPlayer: { mode: "manual", seatIndex: 0 }
    }),
    players
  });

  // Complete official setup cleanly via real applyAction calls
  let guard = 0;
  while ((state.phase === "setup_forward" || state.phase === "setup_reverse") && guard < 60) {
    guard += 1;
    const gold = state.pendingGoldSelections[0];
    if (gold) {
      state = applyAction(state, gold.playerId, {
        type: "choose_gold_resource",
        resources: Array.from({ length: gold.count }, () => "ore")
      });
      continue;
    }
    const activeId = state.players[state.currentPlayerIndex].id;
    const snap = createSnapshot(state, activeId);
    if (snap.allowedMoves.initialSettlementVertexIds.length > 0) {
      state = applyAction(state, activeId, {
        type: "place_initial_settlement",
        vertexId: snap.allowedMoves.initialSettlementVertexIds[0]
      });
    } else {
      const opt = snap.allowedMoves.initialRouteOptions[0];
      state = applyAction(state, activeId, {
        type: "place_initial_road",
        edgeId: opt.edgeId,
        routeType: opt.routeType
      });
    }
  }

  // Advance to a vibrant mid-game turn_action for CaptainAda with rich resources, dev cards, ships, cities, and an incoming trade offer!
  state.phase = "turn_action";
  state.turn = 9;
  state.currentPlayerIndex = 0;
  state.dice = [5, 3];
  state.players[0].resources = { brick: 3, lumber: 3, wool: 2, grain: 3, ore: 3 };
  state.players[0].developmentCards = [
    { id: "dev-k1", type: "knight", boughtOnTurn: 2 },
    { id: "dev-rb1", type: "road_building", boughtOnTurn: 3 },
    { id: "dev-yop1", type: "year_of_plenty", boughtOnTurn: 4 },
    { id: "dev-vp1", type: "victory_point", boughtOnTurn: 5 }
  ];
  state.players[0].playedKnightCount = 3;
  state.players[0].hasLargestArmy = true;
  state.players[1].resources = { brick: 2, lumber: 1, wool: 3, grain: 1, ore: 2 };
  state.players[1].playedKnightCount = 1;
  state.players[2].resources = { brick: 1, lumber: 2, wool: 1, grain: 2, ore: 0 };
  state.players[3].resources = { brick: 0, lumber: 2, wool: 2, grain: 1, ore: 1 };

  // Upgrade one settlement to a city and build a coastal ship if legal
  const snap0 = createSnapshot(state, "u1");
  if (snap0.allowedMoves.cityVertexIds.length > 0) {
    state = applyAction(state, "u1", { type: "build_city", vertexId: snap0.allowedMoves.cityVertexIds[0] });
  }
  const snap1 = createSnapshot(state, "u1");
  if (snap1.allowedMoves.shipEdgeIds.length > 0) {
    state = applyAction(state, "u1", { type: "build_ship", edgeId: snap1.allowedMoves.shipEdgeIds[0] });
  }

  // Give player 0 ample resources again + claim a wonder stage so the Wonders drawer & 3D board look rich!
  state.players[0].resources = { brick: 3, lumber: 3, wool: 2, grain: 2, ore: 3 };
  const wonderSite = (state.board.sites || []).find((s) => s.type === "wonder");
  if (wonderSite && wonderSite.type === "wonder") {
    wonderSite.claimed = true;
    wonderSite.ownerId = "u1";
    wonderSite.color = "red";
    wonderSite.progress = 2;
    state.players[0].wonderProgress = 2;
  }

  // Add an incoming trade offer from NavigatorBjorn so floating trade ribbons render cleanly!
  state.tradeOffers = [
    {
      id: "trade-e2e-1",
      fromPlayerId: "u2",
      toPlayerId: "u1",
      give: { brick: 0, lumber: 0, wool: 2, grain: 0, ore: 0 },
      want: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 1 },
      createdAtTurn: 9,
      declinedByPlayerIds: []
    }
  ];

  // Add a few realistic recent events for the 3-line Event Ticker
  state.eventLog.push(
    { id: "ev-e2e-1", type: "dice_rolled", atTurn: 9, byPlayerId: "u1", payload: { dice: [5, 3], total: 8 } },
    { id: "ev-e2e-2", type: "wonder_level_built", atTurn: 9, byPlayerId: "u1", payload: { vertexId: wonderSite?.vertexId ?? "", wonderId: wonderSite?.wonderId ?? "great_wall", level: 2 } },
    { id: "ev-e2e-3", type: "trade_offered", atTurn: 9, byPlayerId: "u2", payload: { tradeId: "trade-e2e-1", toPlayerId: "u1" } }
  );

  return state;
}

const demoUser = { id: "u1", username: "CaptainAda", role: "admin", locale: "en" };
let loggedIn = false;
let currentRoom = {
  id: "room-e2e-1",
  code: "SEAFAR",
  ownerUserId: "u1",
  status: "open",
  matchId: null,
  createdAt: new Date().toISOString(),
  gameConfig: mergeRoomGameConfig(createRoomGameConfig(), {
    scenarioId: "seafarers.wonders_of_catan"
  }),
  seats: [
    { index: 0, userId: "u1", username: "CaptainAda", color: "red", ready: true },
    { index: 1, userId: "u2", username: "NavigatorBjorn", color: "blue", ready: true },
    { index: 2, userId: "u3", username: "CorsairCleo", color: "orange", ready: true },
    { index: 3, userId: "u4", username: "ScribeDario", color: "green", ready: true }
  ]
};
let matchState = createRichSeafarersState();
const wsSockets = new Set();

function broadcastWs(msg) {
  const frame = encodeWsText(JSON.stringify(msg));
  for (const sock of wsSockets) {
    try {
      sock.write(frame);
    } catch {}
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = url.pathname;

  const readJson = async () => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (!chunks.length) return {};
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  };
  const sendJson = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  };

  if (pathname === "/api/auth/me" && req.method === "GET") {
    if (!loggedIn) return sendJson(401, { errorCode: "auth.unauthorized" });
    return sendJson(200, { user: demoUser });
  }
  if (pathname === "/api/auth/login" && req.method === "POST") {
    loggedIn = true;
    return sendJson(200, { user: demoUser });
  }
  if (pathname === "/api/auth/logout" && req.method === "POST") {
    loggedIn = false;
    return sendJson(200, { ok: true });
  }
  if (pathname === "/api/auth/me" && req.method === "PATCH") {
    const body = await readJson();
    if (body.locale === "de" || body.locale === "en") demoUser.locale = body.locale;
    return sendJson(200, { user: demoUser });
  }
  if (pathname === "/api/rooms/mine" && req.method === "GET") {
    return sendJson(200, { rooms: [currentRoom] });
  }
  if (pathname === "/api/rooms" && req.method === "POST") {
    return sendJson(200, { room: currentRoom });
  }
  if (pathname === `/api/rooms/${currentRoom.id}` && req.method === "GET") {
    return sendJson(200, { room: currentRoom });
  }
  if (pathname === `/api/rooms/${currentRoom.id}/settings` && req.method === "PATCH") {
    const body = await readJson();
    currentRoom = {
      ...currentRoom,
      gameConfig: mergeRoomGameConfig(currentRoom.gameConfig, body)
    };
    broadcastWs({ type: "room.state", room: currentRoom });
    return sendJson(200, { room: currentRoom });
  }
  if (pathname === `/api/rooms/${currentRoom.id}/start` && req.method === "POST") {
    currentRoom = { ...currentRoom, status: "in_match", matchId: matchState.matchId };
    broadcastWs({ type: "room.state", room: currentRoom });
    return sendJson(200, { room: currentRoom, matchId: matchState.matchId });
  }
  if (pathname.startsWith("/api/")) {
    return sendJson(200, { ok: true, users: [demoUser], rooms: [currentRoom], matches: [] });
  }

  // Static files from apps/web/dist
  const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  let filePath = path.join(distDir, relPath);
  if (!existsSync(filePath)) {
    filePath = path.join(distDir, "index.html");
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
  res.end(readFileSync(filePath));
});

server.on("upgrade", (req, socket) => {
  const key = req.headers["sec-websocket-key"];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = createHash("sha1")
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
      "Upgrade: websocket\r\n" +
      "Connection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  wsSockets.add(socket);

  let buf = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    const decoded = decodeWsFrames(buf);
    buf = decoded.remaining;
    for (const raw of decoded.messages) {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        continue;
      }
      if (msg.type === "client.ping") {
        socket.write(encodeWsText(JSON.stringify({ type: "server.pong", at: msg.at })));
      } else if (msg.type === "room.subscribe") {
        socket.write(encodeWsText(JSON.stringify({ type: "room.state", room: currentRoom })));
        socket.write(encodeWsText(JSON.stringify({ type: "presence.state", roomId: currentRoom.id, onlineUserIds: ["u1", "u2", "u3", "u4"] })));
      } else if (msg.type === "match.reconnect") {
        socket.write(encodeWsText(JSON.stringify({ type: "match.snapshot", snapshot: createSnapshot(matchState, "u1") })));
        socket.write(encodeWsText(JSON.stringify({ type: "presence.state", matchId: matchState.matchId, onlineUserIds: ["u1", "u2", "u3", "u4"] })));
      } else if (msg.type === "match.action") {
        try {
          const prevLen = matchState.eventLog.length;
          matchState = applyAction(matchState, "u1", msg.action);
          const newEvents = matchState.eventLog.slice(prevLen);
          broadcastWs({ type: "match.snapshot", snapshot: createSnapshot(matchState, "u1") });
          for (const ev of newEvents) {
            broadcastWs({ type: "match.event", event: ev });
          }
        } catch (err) {
          socket.write(encodeWsText(JSON.stringify({ type: "match.error", errorCode: err?.errorCode || "generic.unknown", actionType: msg.action?.type })));
        }
      }
    }
  });
  socket.on("close", () => wsSockets.delete(socket));
  socket.on("error", () => wsSockets.delete(socket));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch {}
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.errors = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve());
      this.ws.addEventListener("error", (e) => reject(e));
    });
    this.ws.addEventListener("message", (msg) => {
      const data = JSON.parse(msg.data);
      if (data.id && this.pending.has(data.id)) {
        const { resolve, reject } = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.error) reject(new Error(data.error.message));
        else resolve(data.result);
      } else if (data.method === "Runtime.exceptionThrown") {
        this.errors.push(`EXCEPTION: ${data.params.exceptionDetails?.text} ${data.params.exceptionDetails?.exception?.description ?? ""}`);
      } else if (data.method === "Runtime.consoleAPICalled" && data.params.type === "error") {
        const txt = (data.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        this.errors.push(`CONSOLE.ERROR: ${txt}`);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evalJs(expression) {
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(`JS Eval failed: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;
const cdpPort = 9231 + Math.floor(Math.random() * 500);
const profileDir = path.join(os.tmpdir(), `hexagonia-e2e-profile-${Date.now()}`);

let chrome = null;
let cdp = null;

try {
  const chromeBin = findChromiumBinary();
  chrome = spawn(chromeBin, [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--use-gl=angle",
    "--use-angle=metal",
    `--user-data-dir=${profileDir}`,
    "--window-size=1440,900",
    `--remote-debugging-port=${cdpPort}`,
    "about:blank"
  ], { stdio: ["ignore", "pipe", "pipe"] });

  await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 15000);
  await sleep(400);
  const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === "page");
  if (!pageTarget) throw new Error("No CDP page target found");

  cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  const setViewport = async (width, height, mobile = false) => {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: mobile ? 2 : 1,
      mobile
    });
    await sleep(400);
  };

  const capture = async (name) => {
    const res = await cdp.send("Page.captureScreenshot", { format: "png" });
    const out = path.join(screenshotDir, name);
    writeFileSync(out, Buffer.from(res.data, "base64"));
    console.log("CAPTURED:", out);
  };

  // 1. Desktop 1440x900 — Title Screen over live sunlit 3D archipelago
  await setViewport(1440, 900, false);
  await cdp.send("Page.navigate", { url: `${baseUrl}/` });
  await sleep(2000);
  const titleCheck = await cdp.evalJs(`(() => ({
    hasCanvas: !!document.querySelector('canvas'),
    canvasW: document.querySelector('canvas')?.clientWidth ?? 0,
    canvasH: document.querySelector('canvas')?.clientHeight ?? 0,
    hasForm: !!document.querySelector('form')
  }))()`);
  if (!titleCheck.hasCanvas || titleCheck.canvasW < 1400 || !titleCheck.hasForm) {
    throw new Error(`TitleScreen check failed: ${JSON.stringify({ titleCheck, consoleErrors })}`);
  }
  await capture("e2e-01-title-desktop.png");

  // 2. Log in -> Harbor Lobby
  await cdp.evalJs(`(() => {
    const inputs = [...document.querySelectorAll('input')];
    const setVal = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    if (inputs[0]) setVal(inputs[0], 'CaptainAda');
    if (inputs[1]) setVal(inputs[1], 'password1234');
    document.querySelector('form button[type="submit"]')?.click();
  })()`);
  await sleep(1400);
  await capture("e2e-02-lobby-desktop.png");

  // 3. Enter Room -> Chart Table Room Staging with live 3D scenario preview
  const enterLabel = await cdp.evalJs(`(() => {
    const enterBtn = document.querySelector('.hex-room-card-cta') || document.querySelector('.hex-harbor-create-cta');
    enterBtn?.click();
    return enterBtn?.textContent?.trim() ?? null;
  })()`);
  console.log("CLICKED_ENTER_ROOM:", enterLabel);
  await sleep(1800);
  await capture("e2e-03-room-desktop.png");

  // 4. Start Match -> Full-bleed Tactical Match HUD (Desktop 1440x900)
  const startLabel = await cdp.evalJs(`(() => {
    const buttons = [...document.querySelectorAll('button')];
    const startBtn = buttons.find((b) => b.classList.contains('hex-btn-brass') && /start|sail|segel|starten/i.test(b.textContent || '') && !b.disabled);
    startBtn?.click();
    return {
      clicked: startBtn?.textContent?.trim() ?? null,
      allButtons: buttons.map((b) => ({ text: (b.textContent || '').trim().slice(0, 40), disabled: b.disabled, cls: b.className }))
    };
  })()`);
  console.log("CLICKED_START_MATCH:", JSON.stringify(startLabel.clicked));
  await sleep(2200);
  const hudCheck = await cdp.evalJs(`(() => ({
    hasHud: !!document.querySelector('.hex-hud-root'),
    hasHand: !!document.querySelector('.hex-resource-fan, .hex-build-dock, .hex-bottom-center'),
    canvasW: document.querySelector('canvas')?.clientWidth ?? 0,
    canvasH: document.querySelector('canvas')?.clientHeight ?? 0,
    bodySnippet: (document.body.innerText || '').slice(0, 200)
  }))()`);
  if (!hudCheck.hasHud || !hudCheck.hasHand || hudCheck.canvasW < 1400) {
    throw new Error(`MatchHud check failed: ${JSON.stringify({ hudCheck, startLabel })}`);
  }
  await capture("e2e-04-match-hud-desktop.png");

  // 5. Open Scenario Tracker Drawer (Wonders of Catan!)
  await cdp.evalJs(`(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => /scenario|szenario|wonder|wunder/i.test(b.getAttribute('aria-label') || b.title || b.textContent || ''));
    btn?.click();
    return !!btn;
  })()`);
  await sleep(700);
  await capture("e2e-05-match-wonders-drawer.png");

  // 6. Open Trade Popover via 't' shortcut
  await cdp.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true }))`);
  await sleep(700);
  await capture("e2e-06-match-trade-popover.png");

  // Close popover via Escape
  await cdp.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(400);

  // 7. Laptop 1280x720 check
  await setViewport(1280, 720, false);
  await sleep(800);
  await capture("e2e-07-match-laptop-1280.png");

  // 8. Mobile 390x844 check
  await setViewport(390, 844, true);
  await sleep(900);
  const mobileOverflow = await cdp.evalJs(`document.documentElement.scrollWidth > window.innerWidth + 2`);
  if (mobileOverflow) {
    throw new Error("Mobile 390px layout has horizontal overflow!");
  }
  await capture("e2e-08-match-mobile-390.png");

  // 9. Blocking Gold Picker + 30-turn stress broadcast + Victory Screen (Desktop 1440x900)
  await setViewport(1440, 900, false);
  matchState.pendingGoldSelections = [{ playerId: "u1", count: 2, source: "gold_tile" }];
  matchState.version += 1;
  broadcastWs({ type: "match.snapshot", snapshot: createSnapshot(matchState, "u1") });
  await sleep(800);
  await capture("e2e-09-gold-picker.png");

  // Clear gold selection and run 30 rapid snapshot updates (WebGL memory/leak & stability test)
  matchState.pendingGoldSelections = [];
  for (let i = 0; i < 30; i += 1) {
    matchState.version += 1;
    matchState.turn = 10 + i;
    matchState.dice = [((i % 6) + 1), (((i + 2) % 6) + 1)];
    broadcastWs({ type: "match.snapshot", snapshot: createSnapshot(matchState, "u1") });
    await sleep(40);
  }

  // Trigger Victory Overlay
  matchState.phase = "game_over";
  matchState.winnerId = "u1";
  matchState.version += 1;
  broadcastWs({ type: "match.snapshot", snapshot: createSnapshot(matchState, "u1") });
  await sleep(900);
  await capture("e2e-10-victory-desktop.png");

  console.log("E2E_CONSOLE_ERRORS:", cdp.errors.length);
  for (const err of cdp.errors) {
    console.error(" ", err);
  }
  if (cdp.errors.length > 0) {
    throw new Error(`Browser reported ${cdp.errors.length} console/runtime errors during E2E run.`);
  }
  console.log("WEB_E2E_PASSED");
} finally {
  cdp?.close();
  try { chrome?.kill("SIGTERM"); } catch {}
  try { server.close(); } catch {}
  await sleep(250);
  try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
