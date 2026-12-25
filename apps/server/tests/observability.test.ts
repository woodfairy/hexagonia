import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { describe, it } from "node:test";
import { gunzipSync } from "node:zlib";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { applyAction, createMatchState, SeededRandom, type GameState } from "@hexagonia/rules";
import {
  PLAYER_COLORS,
  createEmptyResourceMap,
  createGameConfig,
  type AuthUser,
  type MatchEvent,
  type RoomDetails,
  type ServerMessage
} from "@hexagonia/shared";
import {
  CORS_ALLOWED_HEADERS,
  CORS_EXPOSED_HEADERS,
  createFastifyLoggerOptions,
  registerHealthRoutes
} from "../src/app.js";
import { pwnhubOtelFastifyPlugin } from "../src/observability/fastify.js";
import { initOtel } from "../src/observability/otel.js";
import { extractSqlOperation, instrumentPgPool, type PgPoolLike } from "../src/observability/pg.js";
import {
  RealtimeHub,
  type RealtimeHubDatabase,
  type RealtimeHubLogger,
  type RealtimeSocket
} from "../src/realtime.js";

interface MockOtlpReceived {
  url: string;
  headers: http.IncomingHttpHeaders;
  json: Record<string, unknown>;
}

async function startMockOtlpServer(): Promise<{
  endpoint: string;
  received: MockOtlpReceived[];
  close: () => Promise<void>;
}> {
  const received: MockOtlpReceived[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const bodyBuf = req.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw;
      received.push({
        url: req.url ?? "",
        headers: req.headers,
        json: JSON.parse(bodyBuf.toString("utf8")) as Record<string, unknown>
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected TCP address");
  }
  return {
    endpoint: `http://127.0.0.1:${address.port}`,
    received,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  };
}

function extractMetrics(received: MockOtlpReceived[]): Array<Record<string, unknown>> {
  const req = received.find((entry) => entry.url === "/v1/metrics");
  if (!req) return [];
  const rm = (req.json.resourceMetrics as Array<Record<string, unknown>> | undefined)?.[0];
  const sm = (rm?.scopeMetrics as Array<Record<string, unknown>> | undefined)?.[0];
  return (sm?.metrics as Array<Record<string, unknown>> | undefined) ?? [];
}

function extractSpans(received: MockOtlpReceived[]): Array<Record<string, unknown>> {
  return received
    .filter((entry) => entry.url === "/v1/traces")
    .flatMap((entry) => {
      const rs = (entry.json.resourceSpans as Array<Record<string, unknown>> | undefined)?.[0];
      const ss = (rs?.scopeSpans as Array<Record<string, unknown>> | undefined)?.[0];
      return (ss?.spans as Array<Record<string, unknown>> | undefined) ?? [];
    });
}

function createLogCollector(): { stream: Writable; lines: Array<Record<string, unknown>> } {
  const lines: Array<Record<string, unknown>> = [];
  let remainder = "";
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      remainder += chunk.toString("utf8");
      let newlineIdx = remainder.indexOf("\n");
      while (newlineIdx >= 0) {
        const line = remainder.slice(0, newlineIdx).trim();
        remainder = remainder.slice(newlineIdx + 1);
        if (line) {
          try {
            lines.push(JSON.parse(line) as Record<string, unknown>);
          } catch {
            // ignore non-json line
          }
        }
        newlineIdx = remainder.indexOf("\n");
      }
      callback();
    }
  });
  return { stream, lines };
}

class MockSocket implements RealtimeSocket {
  readyState = 1;
  readonly sentMessages: ServerMessage[] = [];
  send(data: string): void {
    this.sentMessages.push(JSON.parse(data) as ServerMessage);
  }
}

class InMemoryDb implements RealtimeHubDatabase {
  readonly matches = new Map<string, GameState>();
  saveDelayMs = 15;
  failNextSave = false;

  async getRoom(_roomId: string): Promise<RoomDetails | null> {
    return null;
  }

  async loadMatchState(matchId: string): Promise<GameState | null> {
    const state = this.matches.get(matchId);
    return state ? structuredClone(state) : null;
  }

  async saveMatchState(state: GameState): Promise<void> {
    await this.saveMatchTransition(state, []);
  }

  async saveMatchTransition(
    state: GameState,
    _events: ReadonlyArray<{ seq: number; event: MatchEvent }>
  ): Promise<void> {
    if (this.saveDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.saveDelayMs));
    }
    if (this.failNextSave) {
      this.failNextSave = false;
      throw new Error("Simulated unexpected database write failure");
    }
    this.matches.set(state.matchId, structuredClone(state));
  }
}

const silentLogger: RealtimeHubLogger = { warn() {} };

function findRandomStateForSeven(): string {
  for (let attempt = 0; attempt < 10_000; attempt += 1) {
    const rng = new SeededRandom(`obs-test-seven-${attempt}`);
    const initial = rng.state;
    if (rng.nextInt(1, 6) + rng.nextInt(1, 6) === 7) {
      return initial;
    }
  }
  throw new Error("Could not find random state for dice roll 7");
}

describe("Deep /api/health & /api/ready probes", () => {
  it("returns 200 on healthy DB and 503 on failing, throwing, or timed-out DB with Cache-Control: no-store", async () => {
    const mock = await startMockOtlpServer();
    try {
      const otel = initOtel({
        endpoint: mock.endpoint,
        serviceName: "hexagonia-health-test",
        traceFlushIntervalMs: 0,
        metricFlushIntervalMs: 0
      });

      let mode: "ok" | "false" | "throw" | "hang" = "ok";
      const app = Fastify({ logger: false });
      await app.register(pwnhubOtelFastifyPlugin, { otel, trustInboundTraceparent: false });
      registerHealthRoutes(app, {
        timeoutMs: 60,
        checkDb: async () => {
          if (mode === "ok") return true;
          if (mode === "false") return false;
          if (mode === "throw") throw new Error("ECONNREFUSED");
          await new Promise((resolve) => setTimeout(resolve, 400));
          return true;
        }
      });

      const okRes = await app.inject({ method: "GET", url: "/api/health" });
      assert.equal(okRes.statusCode, 200);
      assert.deepEqual(okRes.json(), { ok: true, dbOk: true });
      assert.equal(okRes.headers["cache-control"], "no-store");
      assert.ok(okRes.headers["x-trace-id"]);
      assert.ok(okRes.headers["server-timing"]);

      const readyOkRes = await app.inject({ method: "GET", url: "/api/ready" });
      assert.equal(readyOkRes.statusCode, 200);
      assert.deepEqual(readyOkRes.json(), { ok: true, dbOk: true });
      assert.equal(readyOkRes.headers["cache-control"], "no-store");

      mode = "false";
      const failRes = await app.inject({ method: "GET", url: "/api/health" });
      assert.equal(failRes.statusCode, 503);
      assert.deepEqual(failRes.json(), { ok: false, dbOk: false });
      assert.equal(failRes.headers["cache-control"], "no-store");

      mode = "throw";
      const throwRes = await app.inject({ method: "GET", url: "/api/health" });
      assert.equal(throwRes.statusCode, 503);
      assert.deepEqual(throwRes.json(), { ok: false, dbOk: false });

      mode = "hang";
      const start = performance.now();
      const timeoutRes = await app.inject({ method: "GET", url: "/api/health" });
      assert.equal(timeoutRes.statusCode, 503);
      assert.deepEqual(timeoutRes.json(), { ok: false, dbOk: false });
      assert.ok(performance.now() - start < 300, "Health timeout must fail fast");

      await app.close();
      await otel.shutdown();

      // Routine 200 /api/health spans are suppressed, while 503 error spans ARE exported
      const spans = extractSpans(mock.received);
      const healthSpans = spans.filter((s) => s.name === "GET /api/health");
      assert.equal(healthSpans.length, 3, "Only the three 503 health failures should export spans");
    } finally {
      await mock.close();
    }
  });

  it("deduplicates concurrent /api/health probes via single-flight so slow/blackholed DBs do not pile up checks", async () => {
    let checkCalls = 0;
    const app = Fastify({ logger: false });
    registerHealthRoutes(app, {
      timeoutMs: 500,
      checkDb: async () => {
        checkCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 40));
        return true;
      }
    });

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => app.inject({ method: "GET", url: "/api/health" }))
    );
    for (const res of responses) {
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json(), { ok: true, dbOk: true });
    }
    assert.equal(checkCalls, 1, "5 concurrent health probes must share a single in-flight DB check");

    await app.close();
  });
});

describe("Fastify OTel headers, CORS exposure, and Pino trace correlation", () => {
  it("emits Server-Timing + X-Trace-Id, ignores spoofed inbound traceparent, exposes CORS headers, and correlates Pino JSON logs", async () => {
    const mock = await startMockOtlpServer();
    try {
      const otel = initOtel({
        endpoint: mock.endpoint,
        serviceName: "hexagonia-server",
        serviceVersion: "0.1.0",
        traceFlushIntervalMs: 0,
        metricFlushIntervalMs: 0
      });

      const logs = createLogCollector();
      const app = Fastify({
        logger: {
          ...createFastifyLoggerOptions(),
          stream: logs.stream
        }
      });

      await app.register(pwnhubOtelFastifyPlugin, {
        otel,
        trustInboundTraceparent: false
      });

      await app.register(cors, {
        origin: true,
        credentials: true,
        allowedHeaders: CORS_ALLOWED_HEADERS,
        exposedHeaders: CORS_EXPOSED_HEADERS
      });

      app.get("/api/rooms/:roomId", async (request) => {
        request.log.info({ event: "room_lookup" }, "looking up room");
        return { ok: true };
      });

      const spoofedTrace = "4bf92f3577b34da6a3ce929d0e0e4736";
      const res = await app.inject({
        method: "GET",
        url: "/api/rooms/room-secret-uuid-12345?token=hidden",
        headers: {
          origin: "https://hexagonia.example",
          "cf-ray": "9a8b7c6d5e4f3a2b-FRA",
          "x-request-id": "req-hex-42",
          traceparent: `00-${spoofedTrace}-00f067aa0ba902b7-01`
        }
      });

      assert.equal(res.statusCode, 200);
      const traceId = String(res.headers["x-trace-id"] ?? "");
      const serverTiming = String(res.headers["server-timing"] ?? "");
      assert.match(traceId, /^[0-9a-f]{32}$/);
      assert.notEqual(traceId, spoofedTrace, "edge trust boundary must ignore untrusted traceparent");
      assert.match(
        serverTiming,
        new RegExp(`traceparent;desc="00-${traceId}-[0-9a-f]{16}-01", app;dur=`)
      );

      const exposed = String(res.headers["access-control-expose-headers"] ?? "");
      assert.ok(exposed.includes("Server-Timing"), `expected Server-Timing in ${exposed}`);
      assert.ok(exposed.includes("X-Trace-Id"), `expected X-Trace-Id in ${exposed}`);

      const preflight = await app.inject({
        method: "OPTIONS",
        url: "/api/rooms/room-1",
        headers: {
          origin: "https://hexagonia.example",
          "access-control-request-method": "GET",
          "access-control-request-headers": "traceparent,tracestate"
        }
      });
      assert.equal(preflight.statusCode, 204);
      const allowed = String(preflight.headers["access-control-allow-headers"] ?? "");
      assert.ok(allowed.includes("traceparent"));
      assert.ok(allowed.includes("tracestate"));

      const handlerLog = logs.lines.find((line) => line.event === "room_lookup");
      assert.ok(handlerLog, "Expected Pino JSON log line from route handler");
      assert.equal(handlerLog.trace_id, traceId);
      assert.match(String(handlerLog.span_id ?? ""), /^[0-9a-f]{16}$/);

      await app.close();
      await otel.shutdown();

      const spans = extractSpans(mock.received);
      const roomSpan = spans.find((s) => s.name === "GET /api/rooms/:roomId");
      assert.ok(roomSpan, "Expected GET /api/rooms/:roomId span");
      const attrs = roomSpan.attributes as Array<{ key: string; value: { stringValue?: string } }>;
      assert.equal(
        attrs.find((a) => a.key === "cloudflare.ray_id")?.value.stringValue,
        "9a8b7c6d5e4f3a2b-FRA"
      );

      const metrics = extractMetrics(mock.received);
      const httpDur = metrics.find((m) => m.name === "http.server.request.duration");
      assert.ok(httpDur, "Expected http.server.request.duration histogram");
      assert.ok(
        !JSON.stringify(httpDur).includes("room-secret-uuid-12345"),
        "High-cardinality room ID must never appear in HTTP metrics"
      );

      const active = metrics.find((m) => m.name === "http.server.active_requests");
      assert.ok(active, "Expected http.server.active_requests UpDownCounter");
      const activePoints = (active.sum as { dataPoints: Array<{ asInt: string }> }).dataPoints;
      for (const dp of activePoints) {
        assert.equal(dp.asInt, "0", "active_requests must return to 0");
      }
    } finally {
      await mock.close();
    }
  });

  it("preserves AsyncLocalStorage trace context across real TCP POST JSON body parsing for Pino logs and downstream DB spans", async () => {
    const mock = await startMockOtlpServer();
    try {
      const otel = initOtel({
        endpoint: mock.endpoint,
        serviceName: "hexagonia-post-als-test",
        traceFlushIntervalMs: 0,
        metricFlushIntervalMs: 0
      });

      const logs = createLogCollector();
      const app = Fastify({
        logger: {
          ...createFastifyLoggerOptions(),
          stream: logs.stream
        }
      });

      await app.register(pwnhubOtelFastifyPlugin, {
        otel,
        trustInboundTraceparent: false
      });

      const fakePool: PgPoolLike = {
        totalCount: 1,
        idleCount: 1,
        waitingCount: 0,
        async query() {
          return { rows: [{ ok: 1 }] };
        },
        async connect() {
          return { query: async () => ({ rows: [] }), release() {} };
        }
      };
      const poolHandle = instrumentPgPool(fakePool, { poolName: "hexagonia", otel });

      app.post("/api/post-als", async (request) => {
        const body = request.body as { seq?: number };
        request.log.info({ event: "post_handler_log", seq: body.seq }, "handling JSON POST");
        await fakePool.query("INSERT INTO rooms (id) VALUES ($1)", [body.seq]);
        return { ok: true, seq: body.seq };
      });

      await app.listen({ host: "127.0.0.1", port: 0 });
      const { port } = app.server.address() as AddressInfo;

      try {
        const traceIds: string[] = [];
        for (const seq of [1, 2]) {
          const res = await fetch(`http://127.0.0.1:${port}/api/post-als`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ seq, padding: "a".repeat(4096) })
          });
          assert.equal(res.status, 200);
          const xTraceId = res.headers.get("x-trace-id") ?? "";
          assert.match(xTraceId, /^[0-9a-f]{32}$/);
          traceIds.push(xTraceId);
        }

        assert.notEqual(
          traceIds[0],
          traceIds[1],
          "Keep-alive POST requests must not bleed ALS trace context across requests"
        );

        await app.close();
        await otel.shutdown();
        poolHandle.dispose();

        const spans = extractSpans(mock.received);
        for (const [idx, seq] of [1, 2].entries()) {
          const expectedTraceId = traceIds[idx]!;
          const handlerLog = logs.lines.find(
            (line) => line.event === "post_handler_log" && line.seq === seq
          );
          assert.ok(handlerLog, `Expected Pino JSON log for POST seq=${seq}`);
          assert.equal(
            handlerLog.trace_id,
            expectedTraceId,
            `Pino log inside POST handler seq=${seq} must carry request trace_id`
          );
          assert.match(String(handlerLog.span_id ?? ""), /^[0-9a-f]{16}$/);

          const dbSpan = spans.find(
            (s) => s.name === "pg.INSERT" && s.traceId === expectedTraceId
          );
          assert.ok(dbSpan, `Expected pg.INSERT span correlated to POST trace_id seq=${seq}`);
          assert.equal(
            dbSpan.parentSpanId,
            handlerLog.span_id,
            `pg.INSERT span must be parented by POST request span seq=${seq}`
          );
        }
      } finally {
        await app.close().catch(() => undefined);
      }
    } finally {
      await mock.close();
    }
  });
});

describe("pg.Pool OTel instrumentation", () => {
  it("reports db.client.connection.usage (used|idle), pending_requests, query duration/errors, and wraps pooled clients once", async () => {
    assert.equal(extractSqlOperation("  -- comment\n  select 1 from users"), "SELECT");
    assert.equal(extractSqlOperation({ text: "INSERT INTO rooms VALUES ($1)" }), "INSERT");
    assert.equal(extractSqlOperation("EXPLAIN ANALYZE SELECT 1"), "OTHER");

    const mock = await startMockOtlpServer();
    try {
      const otel = initOtel({
        endpoint: mock.endpoint,
        serviceName: "hexagonia-pg-test",
        traceFlushIntervalMs: 0,
        metricFlushIntervalMs: 0
      });

      const emitter = new EventEmitter();
      let clientQueryCalls = 0;
      const sharedClient = {
        async query(sql: unknown) {
          clientQueryCalls += 1;
          if (String(sql).includes("FAIL_TX")) {
            const err = Object.assign(new Error("unique violation"), { code: "23505" });
            throw err;
          }
          return { rows: [{ ok: 1 }] };
        },
        release() {}
      };

      const fakePool: PgPoolLike & {
        totalCount: number;
        idleCount: number;
        waitingCount: number;
      } = {
        totalCount: 5,
        idleCount: 2,
        waitingCount: 1,
        on: (ev, fn) => emitter.on(ev, fn),
        off: (ev, fn) => emitter.off(ev, fn),
        async query(sql: unknown) {
          if (String(sql).includes("BROKEN")) {
            const err = Object.assign(new Error("duplicate key"), { code: "23505" });
            throw err;
          }
          return { rows: [{ ok: 1 }] };
        },
        async connect() {
          return sharedClient;
        }
      };

      const handle = instrumentPgPool(fakePool, { poolName: "hexagonia", otel });

      await otel.withSpan("test.parent", async () => {
        await fakePool.query("SELECT id FROM users WHERE id = $1", ["secret-user-uuid"]);
        await assert.rejects(() => fakePool.query("INSERT INTO users VALUES ('BROKEN')"));

        // First checkout wraps client.query; second checkout must NOT double-wrap
        const c1 = (await fakePool.connect()) as typeof sharedClient;
        await c1.query("BEGIN");
        await c1.query("UPDATE matches SET status = 'done' WHERE id = 'secret-match-id'");
        await c1.query("COMMIT");

        const c2 = (await fakePool.connect()) as typeof sharedClient;
        await c2.query("SELECT 1");
      });

      assert.equal(clientQueryCalls, 4);
      emitter.emit("release");

      await otel.shutdown();
      handle.dispose();

      const metrics = extractMetrics(mock.received);
      const usage = metrics.find((m) => m.name === "db.client.connection.usage");
      assert.ok(usage, "Expected db.client.connection.usage gauge");
      const usagePoints = (
        usage.gauge as {
          dataPoints: Array<{
            asDouble: number;
            attributes: Array<{ key: string; value: { stringValue?: string } }>;
          }>;
        }
      ).dataPoints;

      const usedDp = usagePoints.find((dp) =>
        dp.attributes.some((a) => a.key === "state" && a.value.stringValue === "used")
      );
      const idleDp = usagePoints.find((dp) =>
        dp.attributes.some((a) => a.key === "state" && a.value.stringValue === "idle")
      );
      assert.equal(usedDp?.asDouble, 3);
      assert.equal(idleDp?.asDouble, 2);

      const pending = metrics.find((m) => m.name === "db.client.connection.pending_requests");
      assert.ok(pending, "Expected db.client.connection.pending_requests gauge");
      assert.equal(
        (pending.gauge as { dataPoints: Array<{ asDouble: number }> }).dataPoints[0]?.asDouble,
        1
      );

      const opDur = metrics.find((m) => m.name === "db.client.operation.duration");
      assert.ok(opDur, "Expected db.client.operation.duration histogram");
      const opDurJson = JSON.stringify(opDur);
      assert.ok(opDurJson.includes("SELECT"));
      assert.ok(opDurJson.includes("UPDATE"));
      assert.ok(!opDurJson.includes("secret-user-uuid"), "Must never leak SQL params to metrics");
      assert.ok(!opDurJson.includes("secret-match-id"), "Must never leak match IDs to metrics");

      // Verify SELECT count === 2 (1 on pool + 1 on c2; not 3 from double-wrapping)
      const selectDp = (
        opDur.histogram as {
          dataPoints: Array<{
            count: string;
            attributes: Array<{ key: string; value: { stringValue?: string } }>;
          }>;
        }
      ).dataPoints.find((dp) =>
        dp.attributes.some((a) => a.key === "db.operation.name" && a.value.stringValue === "SELECT")
      );
      assert.equal(selectDp?.count, "2");

      const opErrors = metrics.find((m) => m.name === "db.client.operation.errors");
      assert.ok(opErrors, "Expected db.client.operation.errors counter");
      assert.ok(JSON.stringify(opErrors).includes("23505"));
    } finally {
      await mock.close();
    }
  });

  it("records exactly 1 span and 1 histogram sample per pool.query() when Pool.query delegates to connect() -> client.query() like pg-pool, and logs pool errors", async () => {
    const mock = await startMockOtlpServer();
    try {
      const otel = initOtel({
        endpoint: mock.endpoint,
        serviceName: "hexagonia-pg-dedup-test",
        traceFlushIntervalMs: 0,
        metricFlushIntervalMs: 0
      });

      const emitter = new EventEmitter();
      const warnings: Array<{ obj: Record<string, unknown>; msg?: string }> = [];
      let rawClientQueries = 0;
      const pooledClient = {
        query(sql: unknown, valuesOrCb?: unknown, maybeCb?: unknown) {
          rawClientQueries += 1;
          const cb =
            typeof valuesOrCb === "function"
              ? (valuesOrCb as (err: unknown, res: unknown) => void)
              : typeof maybeCb === "function"
                ? (maybeCb as (err: unknown, res: unknown) => void)
                : null;
          const res = { rows: [{ sql }] };
          if (cb) {
            setImmediate(() => cb(null, res));
            return;
          }
          return Promise.resolve(res);
        },
        release() {
          emitter.emit("release", undefined, pooledClient);
        }
      };

      // Mimic pg-pool 3.x: Pool.prototype.query calls this.connect(cb) -> client.query(..., cb)
      // including asynchronous connect callbacks (e.g. queued waiters in _pendingQueue).
      const pgPoolFaithful: PgPoolLike = {
        totalCount: 1,
        idleCount: 1,
        waitingCount: 0,
        on: (ev, fn) => emitter.on(ev, fn),
        off: (ev, fn) => emitter.off(ev, fn),
        connect(cb?: (err: unknown, client: typeof pooledClient, done: () => void) => void) {
          if (typeof cb === "function") {
            setTimeout(() => cb(null, pooledClient, () => pooledClient.release()), 5);
            return;
          }
          return new Promise<typeof pooledClient>((resolve) => {
            setTimeout(() => resolve(pooledClient), 5);
          });
        },
        query(this: PgPoolLike, text: unknown, values?: unknown) {
          return new Promise((resolve, reject) => {
            this.connect((err: unknown, client: typeof pooledClient) => {
              if (err) {
                reject(err);
                return;
              }
              client.query(text, values, (qErr: unknown, res: unknown) => {
                client.release();
                if (qErr) reject(qErr);
                else resolve(res);
              });
            });
          });
        }
      };

      const handle = instrumentPgPool(pgPoolFaithful, {
        poolName: "hexagonia",
        otel,
        logger: {
          warn(obj, msg) {
            warnings.push({ obj, ...(msg !== undefined ? { msg } : {}) });
          }
        }
      });

      await otel.withSpan("pg.dedup.parent", async () => {
        // 1) pool.query() on a fresh client -> must record exactly 1 span + 1 sample
        await pgPoolFaithful.query("SELECT 1");

        // 2) Direct pool.connect() -> client.query() wraps the pooled client -> 1 span + 1 sample
        const directClient = (await pgPoolFaithful.connect()) as typeof pooledClient;
        await directClient.query("UPDATE rooms SET status = 'open'");
        directClient.release();

        // 3) pool.query() reusing the ALREADY-WRAPPED pooled client -> must STILL record exactly 1 span + 1 sample!
        await pgPoolFaithful.query("SELECT 2");
      });

      // Verify idle client pool errors emit a structured warning (never swallowed silently)
      emitter.emit("error", Object.assign(new Error("terminating connection"), { code: "57P01" }));
      assert.equal(warnings.length, 1);
      assert.equal(warnings[0]?.obj.pool, "hexagonia");
      assert.equal(warnings[0]?.obj.errorType, "57P01");

      assert.equal(rawClientQueries, 3);

      await otel.shutdown();
      handle.dispose();

      const spans = extractSpans(mock.received);
      const selectSpans = spans.filter((s) => s.name === "pg.SELECT");
      const updateSpans = spans.filter((s) => s.name === "pg.UPDATE");
      assert.equal(selectSpans.length, 2, "2 pool.query(SELECT) calls must emit exactly 2 spans, not 4");
      assert.equal(updateSpans.length, 1, "1 direct client.query(UPDATE) must emit exactly 1 span");

      const metrics = extractMetrics(mock.received);
      const opDur = metrics.find((m) => m.name === "db.client.operation.duration");
      const durPoints = (
        opDur?.histogram as {
          dataPoints: Array<{
            count: string;
            attributes: Array<{ key: string; value: { stringValue?: string } }>;
          }>;
        }
      ).dataPoints;

      const selectDp = durPoints.find((dp) =>
        dp.attributes.some((a) => a.key === "db.operation.name" && a.value.stringValue === "SELECT")
      );
      const updateDp = durPoints.find((dp) =>
        dp.attributes.some((a) => a.key === "db.operation.name" && a.value.stringValue === "UPDATE")
      );
      assert.equal(selectDp?.count, "2", "2 pool.query(SELECT) calls must record exactly 2 histogram samples");
      assert.equal(updateDp?.count, "1", "1 client.query(UPDATE) call must record exactly 1 histogram sample");
    } finally {
      await mock.close();
    }
  });
});

describe("RealtimeHub low-cardinality domain metrics", () => {
  it("records ws.connections, matches.active, match.lock.wait.duration, and match.action.duration with zero ID labels", async () => {
    const mock = await startMockOtlpServer();
    try {
      const otel = initOtel({
        endpoint: mock.endpoint,
        serviceName: "hexagonia-realtime-test",
        traceFlushIntervalMs: 0,
        metricFlushIntervalMs: 0
      });

      const db = new InMemoryDb();
      const hub = new RealtimeHub(db, silentLogger, otel);
      const users: AuthUser[] = [
        { id: "user-secret-1", username: "Alice", role: "user", locale: "en" },
        { id: "user-secret-2", username: "Bob", role: "user", locale: "en" },
        { id: "user-secret-3", username: "Cara", role: "user", locale: "en" }
      ];

      const matchId = "match-secret-9999";
      const roomId = "room-secret-8888";
      const base = createMatchState({
        matchId,
        roomId,
        seed: "obs-domain-seed",
        gameConfig: createGameConfig({
          setupMode: "official_variable",
          startingPlayer: { mode: "manual", seatIndex: 0 }
        }),
        players: users.map((user, idx) => ({
          id: user.id,
          username: user.username,
          color: PLAYER_COLORS[idx]!,
          seatIndex: idx
        }))
      });
      base.phase = "turn_roll";
      base.setupState = null;
      base.currentPlayerIndex = 0;
      base.turn = 2;
      base.players[0]!.resources = { brick: 4, lumber: 4, ore: 0, grain: 0, wool: 0 };
      base.players[1]!.resources = { brick: 3, lumber: 3, ore: 1, grain: 1, wool: 0 };
      base.players[2]!.resources = createEmptyResourceMap();
      base.randomState = findRandomStateForSeven();

      const robberState = applyAction(base, "user-secret-1", { type: "roll_dice" });
      db.matches.set(matchId, structuredClone(robberState));

      const s1 = new MockSocket();
      const s2 = new MockSocket();
      const c1 = hub.registerConnection(s1, users[0]!);
      const c2 = hub.registerConnection(s2, users[1]!);
      await hub.subscribeMatch(c1, matchId);
      await hub.subscribeMatch(c2, matchId);

      // Run two concurrent actions to exercise match lock wait & action duration histograms
      await Promise.all([
        hub.applyMatchAction("user-secret-1", matchId, {
          type: "discard_resources",
          resources: { brick: 4, lumber: 0, ore: 0, grain: 0, wool: 0 }
        }),
        hub.applyMatchAction("user-secret-2", matchId, {
          type: "discard_resources",
          resources: { brick: 3, lumber: 1, ore: 0, grain: 0, wool: 0 }
        })
      ]);

      // Exercise expected domain rejection (non-member -> outcome=rejected, span status NOT ERROR)
      await assert.rejects(() =>
        hub.applyMatchAction("outsider-user", matchId, { type: "roll_dice" })
      );

      // Exercise unexpected internal DB failure (outcome=error, span status IS ERROR)
      db.failNextSave = true;
      await assert.rejects(() =>
        hub.applyMatchAction("user-secret-1", matchId, {
          type: "move_robber",
          tileId: robberState.board.tiles.find((t) => !t.robber)!.id
        })
      );

      await otel.forceFlush();

      const metrics = extractMetrics(mock.received);
      const serializedMetrics = JSON.stringify(metrics);
      assert.ok(!serializedMetrics.includes(matchId), "match_id must NEVER appear in metrics");
      assert.ok(!serializedMetrics.includes(roomId), "room_id must NEVER appear in metrics");
      assert.ok(!serializedMetrics.includes("user-secret-1"), "user_id must NEVER appear in metrics");

      const wsConn = metrics.find((m) => m.name === "hexagonia.ws.connections");
      assert.equal(
        (wsConn?.gauge as { dataPoints: Array<{ asDouble: number }> })?.dataPoints[0]?.asDouble,
        2
      );

      const matchesActive = metrics.find((m) => m.name === "hexagonia.matches.active");
      assert.equal(
        (matchesActive?.gauge as { dataPoints: Array<{ asDouble: number }> })?.dataPoints[0]
          ?.asDouble,
        1
      );

      const lockWait = metrics.find((m) => m.name === "hexagonia.match.lock.wait.duration");
      assert.ok(lockWait, "Expected hexagonia.match.lock.wait.duration histogram");
      const lockCount = Number(
        (lockWait.histogram as { dataPoints: Array<{ count: string }> }).dataPoints[0]?.count ?? 0
      );
      assert.ok(lockCount >= 2);

      const actionDur = metrics.find((m) => m.name === "hexagonia.match.action.duration");
      assert.ok(actionDur, "Expected hexagonia.match.action.duration histogram");
      const actionPoints = (
        actionDur.histogram as {
          dataPoints: Array<{
            count: string;
            attributes: Array<{ key: string; value: { stringValue?: string } }>;
          }>;
        }
      ).dataPoints;

      const hasOutcome = (actionName: string, outcome: string) =>
        actionPoints.some(
          (dp) =>
            dp.attributes.some((a) => a.key === "action" && a.value.stringValue === actionName) &&
            dp.attributes.some((a) => a.key === "outcome" && a.value.stringValue === outcome)
        );
      assert.equal(hasOutcome("discard_resources", "ok"), true);
      assert.equal(hasOutcome("roll_dice", "rejected"), true);
      assert.equal(hasOutcome("move_robber", "error"), true);

      const spans = extractSpans(mock.received);
      const rejectedSpan = spans.find(
        (s) =>
          s.name === "hexagonia.match.action" &&
          (s.attributes as Array<{ key: string; value: { stringValue?: string } }>).some(
            (a) => a.key === "hexagonia.action.outcome" && a.value.stringValue === "rejected"
          )
      );
      assert.ok(rejectedSpan, "Expected rejected domain action span");
      assert.equal(
        (rejectedSpan.status as { code?: number })?.code,
        0,
        "Expected domain rejection span must NOT be marked ERROR"
      );

      const errorSpan = spans.find(
        (s) =>
          s.name === "hexagonia.match.action" &&
          (s.attributes as Array<{ key: string; value: { stringValue?: string } }>).some(
            (a) => a.key === "hexagonia.action.type" && a.value.stringValue === "move_robber"
          )
      );
      assert.ok(errorSpan, "Expected unexpected DB failure action span");
      assert.equal(
        (errorSpan.status as { code?: number })?.code,
        2,
        "Unexpected server exception span MUST be marked ERROR"
      );

      hub.dispose();
      await otel.shutdown();
    } finally {
      await mock.close();
    }
  });
});

describe("OTel fail-open zero-config behavior", () => {
  it("stays fail-open and fast when OTEL_EXPORTER_OTLP_ENDPOINT is unset", async () => {
    const start = performance.now();
    const otel = initOtel({ env: {}, serviceName: "hexagonia-local" });
    assert.equal(otel.enabled, false);
    assert.ok(performance.now() - start < 100);
    await otel.shutdown();
  });
});

describe("Server span hygiene & monotonic OTLP metric timestamps", () => {
  it("emits route-templated server spans, uses '<METHOD> /*' fallback without bare methods, and keeps nanosecond span duration > 0", async () => {
    const mock = await startMockOtlpServer();
    try {
      const otel = initOtel({
        endpoint: mock.endpoint,
        serviceName: "hexabeta",
        traceFlushIntervalMs: 0,
        metricFlushIntervalMs: 0
      });

      const app = Fastify({ logger: false });
      await app.register(pwnhubOtelFastifyPlugin, { otel, trustInboundTraceparent: false });
      await app.register(cors, {
        origin: true,
        credentials: true,
        allowedHeaders: CORS_ALLOWED_HEADERS,
        exposedHeaders: CORS_EXPOSED_HEADERS
      });

      app.get("/api/auth/me", async (_req, reply) => reply.code(401).send({ ok: false }));
      app.get("/api/boom", async () => {
        throw new Error("boom-500");
      });

      const okAuth = await app.inject({ method: "GET", url: "/api/auth/me" });
      assert.equal(okAuth.statusCode, 401);

      const notFound = await app.inject({
        method: "GET",
        url: "/api/unknown/550e8400-e29b-41d4-a716-446655440000"
      });
      assert.equal(notFound.statusCode, 404);

      const preflight = await app.inject({
        method: "OPTIONS",
        url: "/api/auth/me",
        headers: {
          origin: "https://hexabeta.pwnhub.me",
          "access-control-request-method": "GET"
        }
      });
      assert.equal(preflight.statusCode, 204);

      const boom = await app.inject({ method: "GET", url: "/api/boom" });
      assert.equal(boom.statusCode, 500);

      await app.close();
      await otel.shutdown();

      const spans = extractSpans(mock.received);
      const authSpan = spans.find((s) => s.name === "GET /api/auth/me");
      assert.ok(authSpan, "Expected GET /api/auth/me server span");
      assert.equal(authSpan.kind, 2);
      assert.ok(
        BigInt(String(authSpan.endTimeUnixNano)) > BigInt(String(authSpan.startTimeUnixNano)),
        "Sub-ms server spans must have strictly positive nanosecond duration"
      );

      const fallback404 = spans.find((s) => s.name === "GET /*");
      assert.ok(fallback404, "Unmatched 404 must emit 'GET /*' rather than bare 'GET'");
      assert.equal(fallback404.kind, 2);
      const fallbackAttrs = fallback404.attributes as Array<{
        key: string;
        value: { stringValue?: string };
      }>;
      assert.equal(
        fallbackAttrs.find((a) => a.key === "url.path")?.value.stringValue,
        "/api/unknown/:id",
        "Unmatched url.path must sanitize dynamic UUID segments"
      );

      const preflightSpan = spans.find((s) => s.name === "OPTIONS /*");
      assert.ok(preflightSpan, "CORS preflight must emit 'OPTIONS /*' rather than bare 'OPTIONS'");
      assert.equal(preflightSpan.kind, 2);

      assert.equal(
        spans.some((s) => s.name === "GET" || s.name === "OPTIONS" || s.name === "HEAD"),
        false,
        "Bare HTTP method span names must never be emitted"
      );

      const boomSpan = spans.find((s) => s.name === "GET /api/boom");
      assert.ok(boomSpan, "Expected GET /api/boom server span");
      assert.equal((boomSpan.status as { code?: number })?.code, 2);
      assert.equal((boomSpan.status as { message?: string })?.message, "boom-500");
    } finally {
      await mock.close();
    }
  });

  it("refreshes cumulative metric timeUnixNano monotonically across flushes and preserves dirty gauges on export failure", async () => {
    const exported: Array<Record<string, unknown>> = [];
    let failExport = true;
    const fetchImpl: typeof fetch = async (_url, init) => {
      if (failExport) {
        return new Response("unavailable", { status: 503 });
      }
      const raw = Buffer.from(init?.body as Uint8Array);
      exported.push(JSON.parse(gunzipSync(raw).toString("utf8")) as Record<string, unknown>);
      return new Response("{}", { status: 200 });
    };

    const otel = initOtel({
      endpoint: "http://127.0.0.1:4319",
      serviceName: "hexabeta",
      traceFlushIntervalMs: 0,
      metricFlushIntervalMs: 0,
      fetchImpl
    });

    otel.recordGauge("startup.once", 1, { phase: "boot" }, "1");
    otel.addCounter("db.client.operation.errors", 1, { "db.operation.name": "SELECT" }, "{error}");
    otel.recordHistogram("http.server.request.duration", 0.012, { "http.route": "/api/auth/me" });

    // Failed flush must retain dirty flag on one-shot gauge
    await otel.flushMetrics();
    assert.equal(exported.length, 0);

    // Succeeding flush #1 exports startup.once + cumulative series
    failExport = false;
    await otel.flushMetrics();
    assert.equal(exported.length, 1);

    // Succeeding flush #2 omits clean one-shot gauge and advances cumulative timeUnixNano monotonically
    await otel.flushMetrics();
    assert.equal(exported.length, 2);

    const metricsOf = (payload: Record<string, unknown>) => {
      const rm = (payload.resourceMetrics as Array<Record<string, unknown>>)[0]!;
      const sm = (rm.scopeMetrics as Array<Record<string, unknown>>)[0]!;
      return new Map(
        (sm.metrics as Array<Record<string, unknown>>).map((m) => [String(m.name), m])
      );
    };

    const m1 = metricsOf(exported[0]!);
    const m2 = metricsOf(exported[1]!);
    assert.equal(m1.has("startup.once"), true, "Failed flush must retry one-shot gauge");
    assert.equal(m2.has("startup.once"), false, "Clean one-shot gauge must not re-export stale point");

    const h1 = (m1.get("http.server.request.duration")?.histogram as {
      dataPoints: Array<{ startTimeUnixNano: string; timeUnixNano: string }>;
    }).dataPoints[0]!;
    const h2 = (m2.get("http.server.request.duration")?.histogram as {
      dataPoints: Array<{ startTimeUnixNano: string; timeUnixNano: string }>;
    }).dataPoints[0]!;
    assert.equal(h1.startTimeUnixNano, h2.startTimeUnixNano);
    assert.ok(
      BigInt(h2.timeUnixNano) > BigInt(h1.timeUnixNano),
      "Consecutive metric flushes must advance cumulative histogram timeUnixNano"
    );

    const c1 = (m1.get("db.client.operation.errors")?.sum as {
      dataPoints: Array<{ startTimeUnixNano: string; timeUnixNano: string }>;
    }).dataPoints[0]!;
    const c2 = (m2.get("db.client.operation.errors")?.sum as {
      dataPoints: Array<{ startTimeUnixNano: string; timeUnixNano: string }>;
    }).dataPoints[0]!;
    assert.equal(c1.startTimeUnixNano, c2.startTimeUnixNano);
    assert.ok(
      BigInt(c2.timeUnixNano) > BigInt(c1.timeUnixNano),
      "Consecutive metric flushes must advance cumulative counter timeUnixNano"
    );

    await otel.shutdown();
  });
});
