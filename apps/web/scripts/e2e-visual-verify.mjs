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
  if (pathname === `/api/rooms/${currentRoom.id}/ready` && req.method === "POST") {
    const body = await readJson();
    currentRoom = {
      ...currentRoom,
      seats: currentRoom.seats.map((seat) =>
        seat.userId === demoUser.id ? { ...seat, ready: Boolean(body.ready) } : seat
      )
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
    throw new Error(`TitleScreen check failed: ${JSON.stringify({ titleCheck, errors: cdp.errors })}`);
  }
  await capture("e2e-01-title-desktop.png");

  // 1b. Verify MusicPlayerPill is rendered on TitleScreen and opens 6-song soundtrack popover
  const musicCheck = await cdp.evalJs(`(() => {
    const trigger = document.querySelector('.hex-music-track-trigger');
    trigger?.click();
    return { hasPill: !!trigger };
  })()`);
  await sleep(350);
  const musicPopover = await cdp.evalJs(`(() => {
    const items = [...document.querySelectorAll('.hex-music-popover [role="listitem"]')].map((el) => el.textContent?.trim());
    return { count: items.length, items };
  })()`);
  if (!musicCheck.hasPill || musicPopover.count !== 6) {
    throw new Error(`MusicPlayerPill check failed: ${JSON.stringify({ musicCheck, musicPopover })}`);
  }
  await capture("e2e-18-music-player-popover.png");
  // Close music popover via Escape
  await cdp.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(250);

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

  // 2b. Mobile Lobby (390x844) + Joined Guest Room Ready Button Verification
  await setViewport(390, 844, true);
  await cdp.evalJs(`(() => {
    document.documentElement.style.setProperty('--safe-top', '47px');
    document.documentElement.style.setProperty('--safe-bottom', '34px');
    document.documentElement.style.setProperty('--safe-left', '0px');
    document.documentElement.style.setProperty('--safe-right', '0px');
  })()`);
  await sleep(500);
  const mobileLobbyCheck = await cdp.evalJs(`(() => {
    const topBar = document.querySelector('.hex-top-bar');
    const r = topBar?.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
      topBarHeight: r?.height ?? 0
    };
  })()`);
  if (mobileLobbyCheck.overflow || mobileLobbyCheck.topBarHeight > 58) {
    throw new Error(`Mobile HarborLobby layout check failed: ${JSON.stringify(mobileLobbyCheck)}`);
  }
  await capture("e2e-19-lobby-mobile-390.png");

  // Simulate joining someone else's room (guest u1 not yet ready!)
  currentRoom = {
    ...currentRoom,
    ownerUserId: "u2",
    seats: currentRoom.seats.map((seat) =>
      seat.userId === "u1" ? { ...seat, ready: false } : seat
    )
  };
  await cdp.evalJs(`(document.querySelector('.hex-room-card-cta') || document.querySelector('.hex-harbor-create-cta'))?.click()`);
  await sleep(1100);
  await capture("e2e-20-room-guest-mobile-390.png");

  const guestReadyBefore = await cdp.evalJs(`(() => {
    const readyBtn = document.querySelector('.hex-room-ready-btn');
    if (!readyBtn) return null;
    const r = readyBtn.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    const hitMatches = !!hit && (hit === readyBtn || readyBtn.contains(hit));
    if (hitMatches) readyBtn.click();
    return {
      text: readyBtn.textContent?.trim(),
      left: r.left,
      right: r.right,
      top: r.top,
      bottom: r.bottom,
      height: r.height,
      hitMatches,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 2
    };
  })()`);
  if (
    !guestReadyBefore ||
    !guestReadyBefore.hitMatches ||
    guestReadyBefore.top < 0 ||
    guestReadyBefore.bottom > 844 ||
    guestReadyBefore.left < 0 ||
    guestReadyBefore.right > 390.5 ||
    guestReadyBefore.height < 40 ||
    guestReadyBefore.overflow
  ) {
    throw new Error(`Mobile Guest Room Ready CTA unreachable or clipped: ${JSON.stringify(guestReadyBefore)}`);
  }
  await sleep(450);
  if (!currentRoom.seats.find((s) => s.userId === "u1")?.ready) {
    throw new Error("Clicking mobile Ready button did not mark joined guest seat ready!");
  }

  // Switch to Scenario & Rules tab on mobile and confirm scrollability + sticky Ready button remains visible!
  const configTabCheck = await cdp.evalJs(`(() => {
    const tabs = [...document.querySelectorAll('.hex-room-mobile-tab')];
    tabs[1]?.click();
    return tabs.length;
  })()`);
  await sleep(400);
  const mobileConfigScrollCheck = await cdp.evalJs(`(() => {
    const body = document.querySelector('.hex-room-mobile-body');
    const readyBtn = document.querySelector('.hex-room-ready-btn');
    if (body) body.scrollTop = 180;
    const r = readyBtn?.getBoundingClientRect();
    return {
      tabs: ${configTabCheck},
      pointerEvents: body ? getComputedStyle(body).pointerEvents : null,
      scrolled: (body?.scrollTop ?? 0) > 50,
      readyBottom: r?.bottom ?? 9999,
      readyVisible: !!r && r.top > 0 && r.bottom <= 844
    };
  })()`);
  if (
    mobileConfigScrollCheck.tabs !== 2 ||
    mobileConfigScrollCheck.pointerEvents !== "auto" ||
    !mobileConfigScrollCheck.scrolled ||
    !mobileConfigScrollCheck.readyVisible
  ) {
    throw new Error(`Mobile Room Config tab scroll/sticky check failed: ${JSON.stringify(mobileConfigScrollCheck)}`);
  }
  await capture("e2e-21-room-config-mobile-390.png");

  // Verify ChartTableRoom in 844x390 mobile landscape: single-row top bar, >=155px scrollable body, visible Ready CTA!
  await cdp.evalJs(`document.querySelectorAll('.hex-room-mobile-tab')[0]?.click()`);
  await setViewport(844, 390, true);
  await cdp.evalJs(`(() => {
    document.documentElement.style.setProperty('--safe-top', '0px');
    document.documentElement.style.setProperty('--safe-bottom', '21px');
    document.documentElement.style.setProperty('--safe-left', '44px');
    document.documentElement.style.setProperty('--safe-right', '44px');
  })()`);
  await sleep(600);
  await capture("e2e-23-room-landscape-844x390.png");
  const landscapeRoomCheck = await cdp.evalJs(`(() => {
    const topBar = document.querySelector('.hex-top-bar')?.getBoundingClientRect();
    const body = document.querySelector('.hex-room-mobile-body')?.getBoundingClientRect();
    const ready = document.querySelector('.hex-room-ready-btn')?.getBoundingClientRect();
    return {
      topBarHeight: topBar?.height ?? 999,
      bodyHeight: body?.height ?? 0,
      readyVisible: !!ready && ready.top >= 0 && ready.bottom <= 390.5 && ready.right <= 844.5,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 2
    };
  })()`);
  if (
    landscapeRoomCheck.topBarHeight > 56 ||
    landscapeRoomCheck.bodyHeight < 155 ||
    !landscapeRoomCheck.readyVisible ||
    landscapeRoomCheck.overflow
  ) {
    throw new Error(`Mobile landscape room layout cramped or clipped: ${JSON.stringify(landscapeRoomCheck)}`);
  }

  // Restore host role & desktop viewport for desktop room & match start checks
  currentRoom = { ...currentRoom, ownerUserId: "u1" };
  broadcastWs({ type: "room.state", room: currentRoom });
  await cdp.evalJs(`(() => {
    for (const v of ['--safe-top', '--safe-bottom', '--safe-left', '--safe-right']) {
      document.documentElement.style.removeProperty(v);
    }
  })()`);
  await setViewport(1440, 900, false);
  await sleep(700);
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

  // 8. Mobile Portrait 390x844 check (with simulated iOS notch safe-area insets)
  await setViewport(390, 844, true);
  await cdp.evalJs(`(() => {
    document.documentElement.style.setProperty('--safe-top', '47px');
    document.documentElement.style.setProperty('--safe-bottom', '34px');
    document.documentElement.style.setProperty('--safe-left', '0px');
    document.documentElement.style.setProperty('--safe-right', '0px');
  })()`);
  await sleep(900);
  const mobileOverflow = await cdp.evalJs(`document.documentElement.scrollWidth > window.innerWidth + 2`);
  if (mobileOverflow) {
    throw new Error("Mobile 390x844 portrait layout has horizontal overflow!");
  }
  const mobileHudBounds = await cdp.evalJs(`(() => {
    const dockBtns = [...document.querySelectorAll('.hex-build-dock .hex-dock-btn')].map((b) => {
      const r = b.getBoundingClientRect();
      return { text: (b.textContent || '').trim(), left: r.left, right: r.right, width: r.width };
    });
    const med = document.querySelector('.hex-primary-medallion')?.getBoundingClientRect();
    return {
      dockCount: dockBtns.length,
      clippedDockBtns: dockBtns.filter((b) => b.left < 0 || b.right > 390.5 || b.width < 36),
      medInBounds: !!med && med.left >= 0 && med.right <= 390.5 && med.bottom <= 844
    };
  })()`);
  if (
    mobileHudBounds.dockCount < 7 ||
    mobileHudBounds.clippedDockBtns.length > 0 ||
    !mobileHudBounds.medInBounds
  ) {
    throw new Error(`Mobile 390px HUD buttons clipped or out of bounds: ${JSON.stringify(mobileHudBounds)}`);
  }
  await capture("e2e-08-match-mobile-390.png");

  // 8a-0. Verify Mobile Quick Menu popover opens cleanly in 390px viewport
  await cdp.evalJs(`document.querySelector('.hex-top-right [aria-haspopup="menu"]')?.click()`);
  await sleep(250);
  const mobileQuickMenuRect = await cdp.evalJs(`(() => {
    const pop = document.querySelector('.hex-hud-menu-popover');
    if (!pop) return null;
    const r = pop.getBoundingClientRect();
    return { left: r.left, right: r.right, items: pop.querySelectorAll('[role="menuitem"]').length };
  })()`);
  if (
    !mobileQuickMenuRect ||
    mobileQuickMenuRect.left < 0 ||
    mobileQuickMenuRect.right > 390.5 ||
    mobileQuickMenuRect.items < 4
  ) {
    throw new Error(`Mobile Quick Menu popover invalid: ${JSON.stringify(mobileQuickMenuRect)}`);
  }
  await capture("e2e-22-match-mobile-menu-390.png");
  await cdp.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(200);

  // 8a. Verify MusicPlayerPill popover stays portaled to document.body and clamped inside 390px viewport
  await cdp.evalJs(`document.querySelector('.hex-music-track-trigger')?.click()`);
  await sleep(300);
  const mobilePopoverRect = await cdp.evalJs(`(() => {
    const pop = document.querySelector('.hex-music-popover');
    if (!pop) return null;
    const r = pop.getBoundingClientRect();
    return {
      inBody: pop.parentElement === document.body,
      left: r.left,
      right: r.right,
      width: r.width,
      tracks: pop.querySelectorAll('.hex-track-item').length
    };
  })()`);
  if (
    !mobilePopoverRect ||
    !mobilePopoverRect.inBody ||
    mobilePopoverRect.left < 0 ||
    mobilePopoverRect.right > 390.5 ||
    mobilePopoverRect.tracks !== 6
  ) {
    throw new Error(`Mobile 390px music popover bounds/portal invalid: ${JSON.stringify(mobilePopoverRect)}`);
  }
  await cdp.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(200);

  // 8b. Mobile Landscape 844x390 check (with simulated left/right notch safe-area insets)
  await setViewport(844, 390, true);
  await cdp.evalJs(`(() => {
    document.documentElement.style.setProperty('--safe-top', '0px');
    document.documentElement.style.setProperty('--safe-bottom', '21px');
    document.documentElement.style.setProperty('--safe-left', '44px');
    document.documentElement.style.setProperty('--safe-right', '44px');
  })()`);
  await sleep(900);
  const landscapeOverflow = await cdp.evalJs(`document.documentElement.scrollWidth > window.innerWidth + 2`);
  if (landscapeOverflow) {
    throw new Error("Mobile 844x390 landscape layout has horizontal overflow!");
  }
  const landscapeOverlapCheck = await cdp.evalJs(`(() => {
    const players = document.querySelector('.hex-players-column')?.getBoundingClientRect();
    const ribbons = document.querySelector('.hex-trade-ribbons')?.getBoundingClientRect();
    if (!players || !ribbons) return { ok: true };
    return {
      ok: ribbons.left >= players.right - 1,
      playersRight: players.right,
      ribbonsLeft: ribbons.left
    };
  })()`);
  if (!landscapeOverlapCheck.ok) {
    throw new Error(`Landscape trade ribbon overlaps player cards: ${JSON.stringify(landscapeOverlapCheck)}`);
  }
  await capture("e2e-17-match-landscape-844x390.png");

  // Clear simulated safe-area overrides for desktop checks
  await cdp.evalJs(`(() => {
    for (const v of ['--safe-top', '--safe-bottom', '--safe-left', '--safe-right']) {
      document.documentElement.style.removeProperty(v);
    }
  })()`);

  // 8c. Cycle WebGL quality tiers (low -> medium -> high) in SettingsModal to verify live rebuilds
  await setViewport(1440, 900, false);
  await sleep(500);
  await cdp.evalJs(`(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => /settings|einstellung/i.test(b.getAttribute('aria-label') || b.title || b.textContent || ''));
    btn?.click();
  })()`);
  await sleep(500);
  for (const tierPattern of [/performance|sparsam/i, /balanced|ausgewogen/i, /high|hoch/i]) {
    await cdp.evalJs(`(() => {
      const btn = [...document.querySelectorAll('.hex-segmented-btn')].find((b) => ${tierPattern}.test(b.textContent || ''));
      btn?.click();
    })()`);
    await sleep(350);
  }
  await cdp.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(350);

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

  // =========================================================================
  // 10. Visual & Interactive Verification of All 6 Remaining Special Scenarios
  // =========================================================================
  const switchToScenarioMatch = async (nextState) => {
    matchState = nextState;
    currentRoom = { ...currentRoom, status: "in_match", matchId: nextState.matchId };
    broadcastWs({ type: "room.state", room: currentRoom });
    await sleep(1400);
  };

  const basePlayers4 = [
    { id: "u1", username: "CaptainAda", color: "red", seatIndex: 0 },
    { id: "u2", username: "NavigatorBjorn", color: "blue", seatIndex: 1 },
    { id: "u3", username: "CorsairCleo", color: "orange", seatIndex: 2 },
    { id: "u4", username: "ScribeDario", color: "green", seatIndex: 3 }
  ];

  const completeInitialSetup = (st) => {
    let g = 0;
    while ((st.phase === "setup_forward" || st.phase === "setup_reverse") && g < 80) {
      g += 1;
      const gold = st.pendingGoldSelections[0];
      if (gold) {
        st = applyAction(st, gold.playerId, {
          type: "choose_gold_resource",
          resources: Array.from({ length: gold.count }, () => "ore")
        });
        continue;
      }
      const activeId = st.players[st.currentPlayerIndex].id;
      const snap = createSnapshot(st, activeId);
      if (snap.allowedMoves.initialSettlementVertexIds.length > 0) {
        st = applyAction(st, activeId, {
          type: "place_initial_settlement",
          vertexId: snap.allowedMoves.initialSettlementVertexIds[0]
        });
      } else {
        const opt = snap.allowedMoves.initialRouteOptions[0];
        st = applyAction(st, activeId, {
          type: "place_initial_road",
          edgeId: opt.edgeId,
          routeType: opt.routeType
        });
      }
    }
    return st;
  };

  // 10a. Neue Welt (seafarers.new_world) — Interactive World Builder (scenario_setup)
  let newWorldState = createMatchState({
    matchId: "match-e2e-newworld",
    roomId: "room-e2e-1",
    seed: "e2e-newworld-2025",
    gameConfig: createGameConfig({
      rulesFamily: "seafarers",
      scenarioId: "seafarers.new_world",
      scenarioOptions: { newWorldScenarioSetupEnabled: true },
      startingPlayer: { mode: "manual", seatIndex: 0 }
    }),
    players: basePlayers4
  });
  // Place a few tiles from the real scenario setup tilePool to show active editing in the 3D World Builder
  for (let i = 0; i < 6; i += 1) {
    const nwSetup = createSnapshot(newWorldState, "u1").scenarioSetup;
    const nextTileId = nwSetup?.placeableTileIds.find((id) => {
      const t = newWorldState.board.tiles.find((entry) => entry.id === id);
      return t && (t.terrain === null || t.terrain === undefined);
    });
    const nextPoolEntry = nwSetup?.tilePool.find((entry) => entry.remaining > 0);
    if (!nextTileId || !nextPoolEntry) break;
    newWorldState = applyAction(newWorldState, "u1", {
      type: "scenario_setup_place_tile",
      tileId: nextTileId,
      terrain: nextPoolEntry.terrain
    });
  }
  await switchToScenarioMatch(newWorldState);
  const nwStateCheck = await cdp.evalJs(`({
    hasPalette: !!document.querySelector('.hex-newworld-palette'),
    brushButtons: document.querySelectorAll('.hex-newworld-palette button').length
  })`);
  if (!nwStateCheck.hasPalette || nwStateCheck.brushButtons < 4) {
    throw new Error(`New World scenario_setup palette did not render properly: ${JSON.stringify(nwStateCheck)}`);
  }
  await capture("e2e-11-newworld-editor.png");

  // 10b. Die Pirateninseln (seafarers.pirate_islands) — Warships, Fortress Assault & Captured Fortress
  let pirateState = createMatchState({
    matchId: "match-e2e-pirates",
    roomId: "room-e2e-1",
    seed: "e2e-pirates-2025",
    gameConfig: createGameConfig({
      rulesFamily: "seafarers",
      scenarioId: "seafarers.pirate_islands",
      layoutMode: "official_fixed",
      startingPlayer: { mode: "manual", seatIndex: 0 }
    }),
    players: basePlayers4
  });
  pirateState = completeInitialSetup(pirateState);
  pirateState.phase = "turn_action";
  pirateState.currentPlayerIndex = 0;
  pirateState.turn = 8;
  pirateState.dice = [4, 5];
  pirateState.players[0].resources = { brick: 2, lumber: 3, wool: 3, grain: 2, ore: 2 };
  // Upgrade ships to warships + mark one fortress damaged and one captured to verify 3D garrison & no clipping
  let converted = 0;
  for (const edge of pirateState.board.edges) {
    if (edge.route?.ownerId === "u1" && edge.route.type === "ship" && converted < 2) {
      edge.route.type = "warship";
      converted += 1;
    }
  }
  const fortresses = (pirateState.board.sites || []).filter((s) => s.type === "fortress");
  if (fortresses[0] && fortresses[0].type === "fortress") {
    fortresses[0].pirateLairCount = 1;
  }
  if (fortresses[1] && fortresses[1].type === "fortress") {
    fortresses[1].pirateLairCount = 0;
    fortresses[1].captured = true;
    const fVertex = pirateState.board.vertices.find((v) => v.id === fortresses[1].vertexId);
    if (fVertex) {
      fVertex.building = { ownerId: "u1", color: "red", type: "settlement" };
    }
  }
  await switchToScenarioMatch(pirateState);
  await capture("e2e-12-pirate-islands.png");

  // 10c. Die Nebelinseln (seafarers.fog_islands) — Fog Discovery on Ship Build
  let fogState = createMatchState({
    matchId: "match-e2e-fog",
    roomId: "room-e2e-1",
    seed: "e2e-fog-2025",
    gameConfig: createGameConfig({
      rulesFamily: "seafarers",
      scenarioId: "seafarers.fog_islands",
      layoutMode: "official_fixed",
      startingPlayer: { mode: "manual", seatIndex: 0 }
    }),
    players: basePlayers4
  });
  fogState = completeInitialSetup(fogState);
  fogState.phase = "turn_action";
  fogState.currentPlayerIndex = 0;
  fogState.turn = 6;
  fogState.dice = [3, 6];
  fogState.players[0].resources = { brick: 1, lumber: 4, wool: 4, grain: 1, ore: 1 };
  // Reveal 2 fog tiles cleanly to show mixed fog + newly discovered island terrain
  let revealedCount = 0;
  for (const tile of fogState.board.tiles) {
    if (tile.kind === "fog" && tile.hidden && revealedCount < 2) {
      tile.hidden = false;
      tile.terrain = revealedCount === 0 ? "gold" : "lumber";
      tile.resource = revealedCount === 0 ? "gold" : "lumber";
      tile.token = revealedCount === 0 ? 6 : 9;
      revealedCount += 1;
    }
  }
  await switchToScenarioMatch(fogState);
  await capture("e2e-13-fog-islands.png");

  // 10d. Tuch für Catan (seafarers.cloth_for_catan) — Villages, Cloth Counters & Pirate Steal (Resource vs Cloth >= 2 opponents)
  let clothState = createMatchState({
    matchId: "match-e2e-cloth",
    roomId: "room-e2e-1",
    seed: "e2e-cloth-2025",
    gameConfig: createGameConfig({
      rulesFamily: "seafarers",
      scenarioId: "seafarers.cloth_for_catan",
      layoutMode: "official_fixed",
      startingPlayer: { mode: "manual", seatIndex: 0 }
    }),
    players: basePlayers4
  });
  clothState = completeInitialSetup(clothState);
  clothState.phase = "robber_interrupt";
  clothState.currentPlayerIndex = 0;
  clothState.turn = 7;
  clothState.dice = [4, 3];
  clothState.players[0].clothCount = 3;
  clothState.players[1].clothCount = 2;
  clothState.players[1].resources = { brick: 2, lumber: 1, wool: 0, grain: 0, ore: 0 };
  clothState.players[2].clothCount = 2;
  clothState.players[2].resources = { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 };
  clothState.robberState = {
    pendingDiscardByPlayerId: {},
    mustMoveRobber: true,
    allowPirate: true,
    allowRobber: true
  };
  await switchToScenarioMatch(clothState);
  // Assert Cloth for Catan pirate/robber banner and player cloth counters render cleanly
  const clothCheck = await cdp.evalJs(`(() => {
    const pirateBtn = [...document.querySelectorAll('.hex-toggle-pill')].find((b) => /pirat/i.test(b.textContent || ''));
    pirateBtn?.click();
    return {
      hasBanner: !!document.querySelector('.hex-top-banner'),
      clothChips: document.querySelectorAll('.hex-stat-chip.is-scenario').length,
      playerCards: document.querySelectorAll('.hex-player-card').length
    };
  })()`);
  if (!clothCheck.hasBanner || clothCheck.clothChips < 3 || clothCheck.playerCards !== 4) {
    throw new Error(`Cloth for Catan HUD assertions failed: ${JSON.stringify(clothCheck)}`);
  }
  await sleep(400);
  await capture("e2e-14-cloth-for-catan.png");

  // 10e. Der vergessene Stamm (seafarers.forgotten_tribe) — Harbor Token Placement Banner & Coastal Highlights
  let tribeState = createMatchState({
    matchId: "match-e2e-tribe",
    roomId: "room-e2e-1",
    seed: "e2e-tribe-2025",
    gameConfig: createGameConfig({
      rulesFamily: "seafarers",
      scenarioId: "seafarers.forgotten_tribe",
      layoutMode: "official_fixed",
      startingPlayer: { mode: "manual", seatIndex: 0 }
    }),
    players: basePlayers4
  });
  tribeState = completeInitialSetup(tribeState);
  tribeState.phase = "turn_action";
  tribeState.currentPlayerIndex = 0;
  tribeState.turn = 5;
  tribeState.dice = [2, 6];
  tribeState.players[0].harborTokens = ["ore", "generic"];
  await switchToScenarioMatch(tribeState);
  const tribeButtons = await cdp.evalJs(`document.querySelectorAll('.hex-top-banner button').length`);
  if (tribeButtons < 2) {
    throw new Error(`Expected >= 2 harbor token buttons in Forgotten Tribe banner, found ${tribeButtons}`);
  }
  await capture("e2e-15-forgotten-tribe.png");

  // 10f. 5–6-Spieler-Partie (extended 6-player archipelago + paired_player_action)
  const players6 = [
    { id: "u1", username: "CaptainAda", color: "red", seatIndex: 0 },
    { id: "u2", username: "NavigatorBjorn", color: "blue", seatIndex: 1 },
    { id: "u3", username: "CorsairCleo", color: "orange", seatIndex: 2 },
    { id: "u4", username: "ScribeDario", color: "green", seatIndex: 3 },
    { id: "u5", username: "HelmsmanElin", color: "white", seatIndex: 4 },
    { id: "u6", username: "AdmiralFaro", color: "purple", seatIndex: 5 }
  ];
  let sixPlayerState = createMatchState({
    matchId: "match-e2e-6p",
    roomId: "room-e2e-1",
    seed: "e2e-6p-2025",
    gameConfig: createGameConfig({
      rulesFamily: "seafarers",
      scenarioId: "seafarers.six_islands",
      boardSize: "extended",
      layoutMode: "official_fixed",
      turnRule: "paired_players",
      startingPlayer: { mode: "manual", seatIndex: 0 }
    }),
    players: players6
  });
  sixPlayerState = completeInitialSetup(sixPlayerState);
  sixPlayerState.phase = "paired_player_action";
  sixPlayerState.currentPlayerIndex = 0;
  sixPlayerState.pairedPlayerId = "u1";
  sixPlayerState.turn = 12;
  sixPlayerState.dice = [5, 4];
  sixPlayerState.players[0].resources = { brick: 2, lumber: 2, wool: 2, grain: 2, ore: 2 };
  await switchToScenarioMatch(sixPlayerState);
  const sixCardCount = await cdp.evalJs(`document.querySelectorAll('.hex-player-card').length`);
  if (sixCardCount !== 6) {
    throw new Error(`Expected 6 player medallions in 6-player match, found ${sixCardCount}`);
  }
  await capture("e2e-16-six-player-archipelago.png");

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
