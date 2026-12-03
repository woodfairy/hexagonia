import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Socket } from "node:net";
import { after, before, describe, it } from "node:test";
import { Pool } from "pg";
import { CURRENT_MATCH_SCHEMA_VERSION, createMatchState, type GameState } from "@hexagonia/rules";
import {
  PLAYER_COLORS,
  createGameConfig,
  type ClientMessage,
  type MatchSnapshot,
  type RoomDetails,
  type ServerMessage
} from "@hexagonia/shared";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { Database } from "../src/db.js";

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error("DATABASE_URL is required to run PostgreSQL 16 integration tests.");
}

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    NODE_ENV: "test",
    PORT: 0,
    DATABASE_URL: DATABASE_URL!,
    SESSION_COOKIE_SECRET: "integration-test-cookie-secret-hexagonia",
    RECAPTCHA_FAIL_OPEN: false,
    ADMIN_USERNAME: "BootstrapAdmin",
    ADMIN_PASSWORD: "AdminPassword1234!",
    ...overrides
  };
}

function encodeClientFrame(text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  const mask = randomBytes(4);
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([0x81, 0x80 | len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) {
    masked[i] = payload[i]! ^ mask[i % 4]!;
  }
  return Buffer.concat([header, mask, masked]);
}

function encodePongFrame(payload: Buffer): Buffer {
  const mask = randomBytes(4);
  const header = Buffer.from([0x8a, 0x80 | payload.length]);
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i += 1) {
    masked[i] = payload[i]! ^ mask[i % 4]!;
  }
  return Buffer.concat([header, mask, masked]);
}

class TestWsClient {
  readonly messages: ServerMessage[] = [];
  private buffer: Buffer = Buffer.alloc(0);
  private readonly waiters: Array<{
    predicate: (msg: ServerMessage) => boolean;
    resolve: (msg: ServerMessage) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  private constructor(private readonly socket: Socket) {
    socket.on("data", (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drainFrames();
    });
  }

  static connect(port: number, cookieHeader: string): Promise<TestWsClient> {
    return new Promise((resolve, reject) => {
      const key = randomBytes(16).toString("base64");
      const req = http.request({
        host: "127.0.0.1",
        port,
        path: "/ws",
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Version": "13",
          "Sec-WebSocket-Key": key,
          Cookie: cookieHeader
        }
      });
      req.on("upgrade", (res, socket, head) => {
        const expectedAccept = createHash("sha1")
          .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
          .digest("base64");
        if (res.headers["sec-websocket-accept"] !== expectedAccept) {
          socket.destroy();
          reject(new Error("Invalid WebSocket accept header"));
          return;
        }
        const client = new TestWsClient(socket);
        if (head.length > 0) {
          client.buffer = Buffer.concat([client.buffer, head]);
          client.drainFrames();
        }
        resolve(client);
      });
      req.on("response", (res) => {
        reject(new Error(`WebSocket upgrade rejected with HTTP ${res.statusCode}`));
      });
      req.on("error", reject);
      req.end();
    });
  }

  send(msg: ClientMessage): void {
    this.socket.write(encodeClientFrame(JSON.stringify(msg)));
  }

  waitFor<T extends ServerMessage>(
    predicate: (msg: ServerMessage) => msg is T,
    timeoutMs = 5000
  ): Promise<T>;
  waitFor(predicate: (msg: ServerMessage) => boolean, timeoutMs?: number): Promise<ServerMessage>;
  waitFor(predicate: (msg: ServerMessage) => boolean, timeoutMs = 5000): Promise<ServerMessage> {
    const existing = this.messages.find(predicate);
    if (existing) {
      return Promise.resolve(existing);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.timer === timer);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for WS message (${this.messages.length} received)`));
      }, timeoutMs);
      this.waiters.push({ predicate, resolve, reject, timer });
    });
  }

  clear(): void {
    this.messages.length = 0;
  }

  close(): void {
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("WebSocket closed"));
    }
    try {
      this.socket.destroy();
    } catch {
      // ignore
    }
  }

  private drainFrames(): void {
    let offset = 0;
    while (offset + 2 <= this.buffer.length) {
      const first = this.buffer[offset]!;
      const second = this.buffer[offset + 1]!;
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let payloadLen = second & 0x7f;
      let pos = offset + 2;
      if (payloadLen === 126) {
        if (pos + 2 > this.buffer.length) break;
        payloadLen = this.buffer.readUInt16BE(pos);
        pos += 2;
      } else if (payloadLen === 127) {
        if (pos + 8 > this.buffer.length) break;
        payloadLen = Number(this.buffer.readBigUInt64BE(pos));
        pos += 8;
      }
      const maskLen = masked ? 4 : 0;
      if (pos + maskLen + payloadLen > this.buffer.length) break;
      const payload = this.buffer.subarray(pos + maskLen, pos + maskLen + payloadLen);
      offset = pos + maskLen + payloadLen;

      if (opcode === 0x09) {
        this.socket.write(encodePongFrame(payload));
      } else if (opcode === 0x01) {
        const parsed = JSON.parse(payload.toString("utf8")) as ServerMessage;
        this.messages.push(parsed);
        for (let i = this.waiters.length - 1; i >= 0; i -= 1) {
          const waiter = this.waiters[i]!;
          if (waiter.predicate(parsed)) {
            this.waiters.splice(i, 1);
            clearTimeout(waiter.timer);
            waiter.resolve(parsed);
          }
        }
      }
    }
    this.buffer = this.buffer.subarray(offset);
  }
}

function extractSessionCookie(setCookieHeader: string | string[] | undefined): string {
  const headers = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = headers.find((h) => h.startsWith("hexagonia_session="));
  assert.ok(match, "Expected hexagonia_session Set-Cookie header");
  return match.split(";")[0]!;
}

async function resetAllTables(pool: Pool): Promise<void> {
  await pool.query("drop table if exists match_events, match_snapshots, matches, rooms, sessions, users cascade");
}

describe("PostgreSQL 16 + Fastify HTTP & WebSocket integration", () => {
  let pool: Pool;

  before(async () => {
    pool = new Pool({ connectionString: DATABASE_URL });
    await resetAllTables(pool);
  });

  after(async () => {
    await pool.end();
  });

  it("persists match transitions transactionally, rolls back on failure, and auto-resets legacy <v12 matches on startup while keeping v12 matches", async () => {
    await resetAllTables(pool);
    const db = new Database(DATABASE_URL!);
    await db.init();

    const u1 = await db.createUser({ username: "LegacyOwner", passwordHash: "hash1", locale: "de" });
    const u2 = await db.createUser({ username: "LegacyP2", passwordHash: "hash2", locale: "en" });
    const u3 = await db.createUser({ username: "LegacyP3", passwordHash: "hash3", locale: "de" });

    // Room 1 with a legacy v11 match
    const legacyRoom = await db.createRoom(u1, "LEG011");
    legacyRoom.seats[1] = { ...legacyRoom.seats[1]!, userId: u2.id, username: u2.username, ready: true };
    legacyRoom.seats[2] = { ...legacyRoom.seats[2]!, userId: u3.id, username: u3.username, ready: true };
    legacyRoom.seats[0] = { ...legacyRoom.seats[0]!, ready: true };
    const legacyMatch = createMatchState({
      matchId: randomUUID(),
      roomId: legacyRoom.id,
      seed: "legacy-seed",
      gameConfig: createGameConfig({ rulesFamily: "seafarers", scenarioId: "seafarers.fog_islands" }),
      players: [
        { id: u1.id, username: u1.username, color: PLAYER_COLORS[0]!, seatIndex: 0 },
        { id: u2.id, username: u2.username, color: PLAYER_COLORS[1]!, seatIndex: 1 },
        { id: u3.id, username: u3.username, color: PLAYER_COLORS[2]!, seatIndex: 2 }
      ]
    });
    const brokenLegacyState = { ...legacyMatch, schemaVersion: CURRENT_MATCH_SCHEMA_VERSION - 1 } as unknown as GameState;
    legacyRoom.status = "in_match";
    legacyRoom.matchId = legacyMatch.matchId;
    await db.saveRoom(legacyRoom);
    await db.createMatch(brokenLegacyState);

    // Room 2 with a current v12 match
    const v12Room = await db.createRoom(u1, "CUR012");
    v12Room.seats[1] = { ...v12Room.seats[1]!, userId: u2.id, username: u2.username, ready: true };
    v12Room.seats[2] = { ...v12Room.seats[2]!, userId: u3.id, username: u3.username, ready: true };
    v12Room.seats[0] = { ...v12Room.seats[0]!, ready: true };
    const v12Match = createMatchState({
      matchId: randomUUID(),
      roomId: v12Room.id,
      seed: "v12-seed",
      gameConfig: createGameConfig({ rulesFamily: "seafarers", scenarioId: "seafarers.wonders_of_catan" }),
      players: [
        { id: u1.id, username: u1.username, color: PLAYER_COLORS[0]!, seatIndex: 0 },
        { id: u2.id, username: u2.username, color: PLAYER_COLORS[1]!, seatIndex: 1 },
        { id: u3.id, username: u3.username, color: PLAYER_COLORS[2]!, seatIndex: 2 }
      ]
    });
    assert.equal(v12Match.schemaVersion, CURRENT_MATCH_SCHEMA_VERSION);
    v12Room.status = "in_match";
    v12Room.matchId = v12Match.matchId;
    await db.saveRoom(v12Room);
    await db.createMatch(v12Match);

    // Verify saveMatchTransition atomicity: forcing a failure on an event insert rolls back version update
    const eventsBefore = (
      await pool.query("select count(*)::int as c from match_events where match_id = $1", [v12Match.matchId])
    ).rows[0]!.c as number;
    await assert.rejects(() =>
      db.saveMatchTransition({ ...v12Match, version: v12Match.version + 99 }, [
        { seq: 999, event: { id: "bad", type: "turn_ended", atTurn: 1, byPlayerId: null, payload: { turn: 1, nextPlayerId: u1.id } } },
        // Inject a non-integer seq to trigger PG error inside the transaction after snapshot update
        { seq: Number.NaN, event: { id: "bad2", type: "turn_ended", atTurn: 1, byPlayerId: null, payload: { turn: 1, nextPlayerId: u1.id } } }
      ])
    );
    const reloadedAfterRollback = await db.loadMatchState(v12Match.matchId);
    assert.equal(reloadedAfterRollback?.version, v12Match.version);
    const eventsAfter = (
      await pool.query("select count(*)::int as c from match_events where match_id = $1", [v12Match.matchId])
    ).rows[0]!.c as number;
    assert.equal(eventsAfter, eventsBefore);
    await db.close();

    // Boot Fastify server -> resetLegacyMatches must reset legacy v11 room to open & keep v12 intact
    const app = await createApp(makeConfig());
    try {
      const legacyRow = (await pool.query("select status, match_id from rooms where id = $1", [legacyRoom.id])).rows[0]!;
      assert.equal(legacyRow.status, "open");
      assert.equal(legacyRow.match_id, null);
      const legacyMatchCount = (await pool.query("select count(*)::int as c from matches where id = $1", [legacyMatch.matchId])).rows[0]!.c;
      assert.equal(legacyMatchCount, 0);

      const v12Row = (await pool.query("select status, match_id from rooms where id = $1", [v12Room.id])).rows[0]!;
      assert.equal(v12Row.status, "in_match");
      assert.equal(v12Row.match_id, v12Match.matchId);
    } finally {
      await app.close();
    }
  });

  it("enforces Auth/Cookies, locale persistence, and reCAPTCHA fail-closed / fail-open / valid flows", async () => {
    await resetAllTables(pool);
    const originalFetch = globalThis.fetch;
    let recaptchaOutcome: "ok" | "reject" = "reject";

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("google.com/recaptcha/api/siteverify")) {
        return new Response(
          JSON.stringify(
            recaptchaOutcome === "ok"
              ? { success: true }
              : { success: false, "error-codes": ["invalid-input-response"] }
          ),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const strictApp = await createApp(
      makeConfig({ RECAPTCHA_SECRET_KEY: "test-secret-key", RECAPTCHA_FAIL_OPEN: false })
    );
    try {
      // Missing token rejected
      const missingRes = await strictApp.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: { username: "CaptRecaptcha", password: "Password1234!" }
      });
      assert.equal(missingRes.statusCode, 400);
      assert.equal(missingRes.json().errorCode, "auth.recaptcha_token_missing");

      // Invalid token rejected
      recaptchaOutcome = "reject";
      const badRes = await strictApp.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: { username: "CaptRecaptcha", password: "Password1234!", recaptchaToken: "bad-token" }
      });
      assert.equal(badRes.statusCode, 400);
      assert.equal(badRes.json().errorCode, "auth.recaptcha_verification_failed");

      // Valid token succeeds & sets HttpOnly cookie
      recaptchaOutcome = "ok";
      const okRes = await strictApp.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: { username: "CaptRecaptcha", password: "Password1234!", recaptchaToken: "good-token", locale: "en" }
      });
      assert.equal(okRes.statusCode, 200);
      const setCookie = String(okRes.headers["set-cookie"]);
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /SameSite=Lax/i);
      const cookie = extractSessionCookie(okRes.headers["set-cookie"]);

      // Duplicate username -> 409
      const dupRes = await strictApp.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: { username: "CaptRecaptcha", password: "Password1234!", recaptchaToken: "good-token" }
      });
      assert.equal(dupRes.statusCode, 409);
      assert.equal(dupRes.json().errorCode, "auth.username_taken");

      // GET & PATCH /api/auth/me persist locale
      const meRes = await strictApp.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
      assert.equal(meRes.statusCode, 200);
      assert.equal(meRes.json().user.locale, "en");

      const patchRes = await strictApp.inject({
        method: "PATCH",
        url: "/api/auth/me",
        headers: { cookie },
        payload: { locale: "de" }
      });
      assert.equal(patchRes.statusCode, 200);
      assert.equal(patchRes.json().user.locale, "de");

      // Logout invalidates session in PG
      const logoutRes = await strictApp.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie } });
      assert.equal(logoutRes.statusCode, 200);
      const afterLogout = await strictApp.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
      assert.equal(afterLogout.statusCode, 401);

      // Wrong password rejected; valid login succeeds
      const badLogin = await strictApp.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "CaptRecaptcha", password: "WrongPassword99!" }
      });
      assert.equal(badLogin.statusCode, 401);
      const goodLogin = await strictApp.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "CaptRecaptcha", password: "Password1234!" }
      });
      assert.equal(goodLogin.statusCode, 200);
      assert.equal(goodLogin.json().user.locale, "de");
    } finally {
      await strictApp.close();
      globalThis.fetch = originalFetch;
    }

    // Verify RECAPTCHA_FAIL_OPEN=true allows registration without token
    const failOpenApp = await createApp(
      makeConfig({ RECAPTCHA_SECRET_KEY: "test-secret-key", RECAPTCHA_FAIL_OPEN: true })
    );
    try {
      const openRes = await failOpenApp.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: { username: "FailOpenCapt", password: "Password1234!" }
      });
      assert.equal(openRes.statusCode, 200);
    } finally {
      await failOpenApp.close();
    }
  });

  it("runs full Room -> Seafarers Match -> WS actions -> match.unsubscribe -> Server Restart WS Reconnect -> Admin Reset against PostgreSQL 16", async () => {
    await resetAllTables(pool);
    const app1 = await createApp(makeConfig());
    await app1.listen({ host: "127.0.0.1", port: 0 });
    const port1 = (app1.server.address() as AddressInfo).port;

    let roomId = "";
    let matchId = "";
    const cookies: string[] = [];
    const userIds: string[] = [];
    let versionAfterSetup = 0;

    try {
      // 1. Register 3 players
      for (const name of ["AdmiralAda", "SailorBjorn", "PilotCleo"]) {
        const res = await app1.inject({
          method: "POST",
          url: "/api/auth/register",
          payload: { username: name, password: "Password1234!" }
        });
        assert.equal(res.statusCode, 200);
        cookies.push(extractSessionCookie(res.headers["set-cookie"]));
        userIds.push(res.json().user.id);
      }

      // Non-admin blocked from admin endpoints
      const forbiddenAdmin = await app1.inject({
        method: "GET",
        url: "/api/admin/users",
        headers: { cookie: cookies[0]! }
      });
      assert.equal(forbiddenAdmin.statusCode, 403);

      // 2. Create room, configure Seafarers Fog Islands, join by code, ready all, start match
      const createRoomRes = await app1.inject({
        method: "POST",
        url: "/api/rooms",
        headers: { cookie: cookies[0]! }
      });
      assert.equal(createRoomRes.statusCode, 200);
      const createdRoom = createRoomRes.json().room as RoomDetails;
      roomId = createdRoom.id;

      const patchSettingsRes = await app1.inject({
        method: "PATCH",
        url: `/api/rooms/${roomId}/settings`,
        headers: { cookie: cookies[0]! },
        payload: {
          rulesPreset: "custom",
          scenarioId: "seafarers.fog_islands",
          startingPlayer: { mode: "manual", seatIndex: 0 }
        }
      });
      assert.equal(patchSettingsRes.statusCode, 200);

      for (const idx of [1, 2]) {
        const byCodeRes = await app1.inject({
          method: "GET",
          url: `/api/rooms/by-code/${createdRoom.code}`,
          headers: { cookie: cookies[idx]! }
        });
        assert.equal(byCodeRes.statusCode, 200);
        const joinRes = await app1.inject({
          method: "POST",
          url: `/api/rooms/${roomId}/join`,
          headers: { cookie: cookies[idx]! },
          payload: {}
        });
        assert.equal(joinRes.statusCode, 200);
      }

      for (const cookie of cookies) {
        const readyRes = await app1.inject({
          method: "POST",
          url: `/api/rooms/${roomId}/ready`,
          headers: { cookie },
          payload: { ready: true }
        });
        assert.equal(readyRes.statusCode, 200);
      }

      const startRes = await app1.inject({
        method: "POST",
        url: `/api/rooms/${roomId}/start`,
        headers: { cookie: cookies[0]! }
      });
      assert.equal(startRes.statusCode, 200);
      matchId = startRes.json().matchId as string;

      // 3. Connect two real WebSockets, play initial placement, verify match.unsubscribe stops broadcasts
      const ws1 = await TestWsClient.connect(port1, cookies[0]!);
      const ws2 = await TestWsClient.connect(port1, cookies[1]!);
      try {
        ws1.send({ type: "match.reconnect", matchId });
        ws2.send({ type: "match.reconnect", matchId });

        const snapMsg1 = await ws1.waitFor(
          (m): m is Extract<ServerMessage, { type: "match.snapshot" }> => m.type === "match.snapshot"
        );
        await ws2.waitFor((m) => m.type === "match.snapshot");

        const firstVertex = snapMsg1.snapshot.allowedMoves.initialSettlementVertexIds[0]!;
        assert.ok(firstVertex);

        // Unsubscribe ws2 via new match.unsubscribe protocol before ws1 acts
        ws2.send({ type: "match.unsubscribe", matchId });
        await ws1.waitFor(
          (m) =>
            m.type === "presence.state" &&
            m.matchId === matchId &&
            m.onlineUserIds.length === 1 &&
            m.onlineUserIds[0] === userIds[0]
        );
        ws1.clear();
        ws2.clear();

        ws1.send({
          type: "match.action",
          matchId,
          action: { type: "place_initial_settlement", vertexId: firstVertex }
        });

        const afterPlace = await ws1.waitFor(
          (m): m is Extract<ServerMessage, { type: "match.snapshot" }> =>
            m.type === "match.snapshot" && m.snapshot.version > snapMsg1.snapshot.version
        );
        versionAfterSetup = afterPlace.snapshot.version;
        assert.equal(
          afterPlace.snapshot.board.vertices.find((v) => v.id === firstVertex)?.building?.ownerId,
          userIds[0]
        );

        // Give any stray broadcast a brief window; ws2 must have received NOTHING
        await new Promise((resolve) => setTimeout(resolve, 60));
        assert.equal(ws2.messages.length, 0);
      } finally {
        ws1.close();
        ws2.close();
      }
    } finally {
      await app1.close();
    }

    // 4. Server Restart -> Boot a completely fresh Fastify instance against the SAME PostgreSQL 16 DB!
    const app2 = await createApp(makeConfig());
    await app2.listen({ host: "127.0.0.1", port: 0 });
    const port2 = (app2.server.address() as AddressInfo).port;

    try {
      const wsReconnect = await TestWsClient.connect(port2, cookies[0]!);
      try {
        wsReconnect.send({ type: "match.reconnect", matchId });
        const restored = await wsReconnect.waitFor(
          (m): m is Extract<ServerMessage, { type: "match.snapshot" }> => m.type === "match.snapshot"
        );
        assert.equal(restored.snapshot.matchId, matchId);
        assert.equal(restored.snapshot.version, versionAfterSetup);
        assert.equal(restored.snapshot.gameConfig.scenarioId, "seafarers.fog_islands");

        // 5. Admin Login, User CRUD guards, and Admin Match Reset -> pushes match.terminated.admin_repair over WS!
        const adminLogin = await app2.inject({
          method: "POST",
          url: "/api/auth/login",
          payload: { username: "BootstrapAdmin", password: "AdminPassword1234!" }
        });
        assert.equal(adminLogin.statusCode, 200);
        const adminCookie = extractSessionCookie(adminLogin.headers["set-cookie"]);
        const adminId = adminLogin.json().user.id as string;

        const adminMatchesRes = await app2.inject({
          method: "GET",
          url: "/api/admin/matches",
          headers: { cookie: adminCookie }
        });
        assert.equal(adminMatchesRes.statusCode, 200);
        assert.equal(adminMatchesRes.json().matches.length, 1);

        // Cannot demote or delete last admin
        const demoteLast = await app2.inject({
          method: "PATCH",
          url: `/api/admin/users/${adminId}`,
          headers: { cookie: adminCookie },
          payload: { role: "user" }
        });
        assert.equal(demoteLast.statusCode, 409);
        const deleteSelf = await app2.inject({
          method: "DELETE",
          url: `/api/admin/users/${adminId}`,
          headers: { cookie: adminCookie }
        });
        assert.equal(deleteSelf.statusCode, 409);

        // Create managed user, update, then delete
        const createManaged = await app2.inject({
          method: "POST",
          url: "/api/admin/users",
          headers: { cookie: adminCookie },
          payload: { username: "ManagedCrew", password: "Password1234!", role: "user" }
        });
        assert.equal(createManaged.statusCode, 200);
        const managedId = createManaged.json().user.id as string;

        wsReconnect.clear();
        const resetMatchRes = await app2.inject({
          method: "DELETE",
          url: `/api/admin/matches/${matchId}`,
          headers: { cookie: adminCookie }
        });
        assert.equal(resetMatchRes.statusCode, 200);
        assert.equal(resetMatchRes.json().room.status, "open");
        assert.equal(resetMatchRes.json().room.matchId, null);

        const termMsg = await wsReconnect.waitFor(
          (m) => m.type === "match.error" && m.errorCode === "match.terminated.admin_repair"
        );
        assert.equal(termMsg.type, "match.error");

        // Close room & delete managed user
        const closeRoomRes = await app2.inject({
          method: "POST",
          url: `/api/admin/rooms/${roomId}/close`,
          headers: { cookie: adminCookie }
        });
        assert.equal(closeRoomRes.statusCode, 200);

        const delManaged = await app2.inject({
          method: "DELETE",
          url: `/api/admin/users/${managedId}`,
          headers: { cookie: adminCookie }
        });
        assert.equal(delManaged.statusCode, 200);
      } finally {
        wsReconnect.close();
      }
    } finally {
      await app2.close();
    }
  });
});
