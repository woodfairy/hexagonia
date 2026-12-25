import { performance } from "node:perf_hooks";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  buildResponseTraceHeaders,
  createPinoMixin,
  getOtel,
  initOtel,
  normalizeHttpMethod,
  parseTraceparent,
  runWithContext,
  type Attributes,
  type OtelInstance,
  type SpanHandle,
  type TraceContext
} from "./otel.js";

export { createPinoMixin };

const REQ_META = Symbol("pwnhub.otel.req");
const MAX_TRACESTATE_LEN = 512;

interface RequestMeta {
  start: number;
  method: string;
  route: string | undefined;
  span: SpanHandle;
  finished: boolean;
}

type DecoratedRequest = FastifyRequest & {
  [REQ_META]?: RequestMeta;
  routerPath?: string;
};

export interface FastifyOtelOptions {
  trustInboundTraceparent?: boolean;
  otel?: OtelInstance;
}

function readHeader(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
  maxLen = 128
): string | undefined {
  const val = headers?.[name] ?? headers?.[name.toLowerCase()];
  const raw = Array.isArray(val) ? val[0] : val;
  return typeof raw === "string" && raw.trim() ? raw.trim().slice(0, maxLen) : undefined;
}

/**
 * Read W3C `tracestate`: drop oversized (> 512 chars) values instead of silently truncating
 * into malformed syntax (L3).
 */
function readTracestate(
  headers: Record<string, string | string[] | undefined> | undefined
): string | undefined {
  const val = headers?.tracestate ?? headers?.TraceState;
  const raw = Array.isArray(val) ? val[0] : val;
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_TRACESTATE_LEN) return undefined;
  return trimmed;
}

const UUID_SEG_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUM_OR_HEX_SEG_RE = /^(?:\d+|[0-9a-f]{16,})$/i;

/**
 * Sanitize an unmatched path so scanner/secret URL segments never pollute span attributes.
 */
function sanitizePathForSpan(rawPath: string): string {
  const clean = String(rawPath || "/").split(/[?#]/)[0] ?? "/";
  const normalized =
    clean
      .split("/")
      .map((seg) =>
        seg.includes("@") || seg.length > 24 || UUID_SEG_RE.test(seg) || NUM_OR_HEX_SEG_RE.test(seg)
          ? ":id"
          : seg
      )
      .join("/") || "/";
  return normalized.slice(0, 128);
}

/**
 * Resolve a Fastify route template cleanly without falling back to raw high-cardinality URLs.
 */
function resolveFastifyRoute(request: DecoratedRequest): string | undefined {
  const route = request?.routeOptions?.url ?? request?.routerPath;
  if (typeof route !== "string" || route.length === 0) return undefined;
  return route === "*" ? "/*" : route;
}

function isWebSocketUpgrade(
  headers: Record<string, string | string[] | undefined> | undefined
): boolean {
  const upgrade = readHeader(headers, "upgrade", 32);
  return upgrade?.toLowerCase() === "websocket";
}

/**
 * Fastify plugin for request tracing, metrics, `cf-ray` / `x-request-id` correlation,
 * `X-Trace-Id` + `Server-Timing` headers, and AsyncLocalStorage context propagation for Pino.
 */
export async function pwnhubOtelFastifyPlugin(
  fastify: FastifyInstance,
  opts: FastifyOtelOptions = {}
): Promise<void> {
  const trustInboundTraceparent = Boolean(opts.trustInboundTraceparent ?? false);
  const otel = opts.otel ?? getOtel() ?? initOtel();

  function finalizeRequest(
    request: DecoratedRequest,
    statusCode: number | undefined,
    aborted: boolean
  ): void {
    const meta = request[REQ_META];
    if (!meta || meta.finished) return;
    meta.finished = true;

    const durationSec = (performance.now() - meta.start) / 1000;
    const route = meta.route ?? resolveFastifyRoute(request);
    if (route && !meta.route) {
      meta.span.setName(`${meta.method} ${route}`);
      meta.span.setAttribute("http.route", route);
      meta.span.setAttribute("url.path", route);
    }

    if (aborted) {
      meta.span.setAttribute("error.type", "request_aborted");
      meta.span.setStatus("ERROR", "client aborted request");
    } else if (statusCode !== undefined) {
      meta.span.setAttribute("http.response.status_code", statusCode);
      if (statusCode >= 500) meta.span.setStatus("ERROR");
    }
    meta.span.end();

    const metricAttrs: Attributes = {
      "http.request.method": meta.method,
      ...(route ? { "http.route": route } : {}),
      ...(statusCode !== undefined ? { "http.response.status_code": statusCode } : {}),
      ...(aborted
        ? { "error.type": "request_aborted" }
        : statusCode !== undefined && statusCode >= 500
          ? { "error.type": String(statusCode) }
          : {})
    };
    otel.recordHistogram("http.server.request.duration", durationSec, metricAttrs, { unit: "s" });
    otel.addUpDownCounter(
      "http.server.active_requests",
      -1,
      { "http.request.method": meta.method },
      "{request}"
    );
  }

  fastify.addHook("onRequest", (request: FastifyRequest, _reply: FastifyReply, done) => {
    const req = request as DecoratedRequest;
    const headers = req.headers as Record<string, string | string[] | undefined>;
    // WebSocket upgrades hijack the socket so onSend/onResponse never run; avoid leaking
    // active_requests or skewing HTTP latency histograms. WS connections are tracked separately.
    if (isWebSocketUpgrade(headers)) {
      done();
      return;
    }

    const start = performance.now();
    const method = normalizeHttpMethod(req.method);
    const route = resolveFastifyRoute(req);
    const urlPath = String(req.url || "/").split("?")[0] ?? "/";
    const cfRay = readHeader(headers, "cf-ray");
    const requestId = readHeader(headers, "x-request-id");

    let parent: TraceContext | null = null;
    if (trustInboundTraceparent) {
      const parsed = parseTraceparent(readHeader(headers, "traceparent"));
      if (parsed) {
        const traceState = readTracestate(headers);
        parent = {
          ...parsed,
          ...(traceState !== undefined ? { traceState } : {})
        };
      }
    }

    const spanName = route ? `${method} ${route}` : `${method} /*`;
    const span = otel.startSpan(spanName, {
      kind: 2,
      parent,
      attributes: {
        "http.request.method": method,
        ...(route ? { "http.route": route } : {}),
        "url.path": route ?? sanitizePathForSpan(urlPath),
        ...(cfRay ? { "cloudflare.ray_id": cfRay } : {}),
        ...(requestId ? { "http.request.header.x_request_id": requestId } : {})
      }
    });

    otel.addUpDownCounter(
      "http.server.active_requests",
      1,
      { "http.request.method": method },
      "{request}"
    );

    req[REQ_META] = { start, method, route, span, finished: false };

    runWithContext(span.context, () => {
      done();
    });
  });

  // IncomingMessage body parsing (`data`/`end` events on POST/PUT) runs in the socket's async
  // context and can drop the `onRequest` AsyncLocalStorage scope. Re-enter the request's trace
  // context cleanly after parsing and around error handling without leaking across keep-alive
  // requests.
  fastify.addHook("preValidation", (request: FastifyRequest, _reply: FastifyReply, done) => {
    const meta = (request as DecoratedRequest)[REQ_META];
    if (meta) {
      runWithContext(meta.span.context, () => done());
      return;
    }
    done();
  });

  fastify.addHook("preHandler", (request: FastifyRequest, _reply: FastifyReply, done) => {
    const meta = (request as DecoratedRequest)[REQ_META];
    if (meta) {
      runWithContext(meta.span.context, () => done());
      return;
    }
    done();
  });

  fastify.addHook("onError", (request: FastifyRequest, reply: FastifyReply, error, done) => {
    const meta = (request as DecoratedRequest)[REQ_META];
    if (meta) {
      const errStatus =
        typeof (error as { statusCode?: unknown })?.statusCode === "number"
          ? (error as { statusCode: number }).statusCode
          : undefined;
      const replyStatus = Number(reply.statusCode ?? 0);
      const statusCode = errStatus ?? (replyStatus >= 400 ? replyStatus : 500);
      if (statusCode >= 500) {
        const errName = error instanceof Error && error.name ? error.name.slice(0, 64) : "Error";
        meta.span.setAttribute("error.type", errName);
        meta.span.setStatus(
          "ERROR",
          error instanceof Error ? error.message.slice(0, 256) : "request error"
        );
      }
      runWithContext(meta.span.context, () => done());
      return;
    }
    done();
  });

  fastify.addHook("onSend", (request: FastifyRequest, reply: FastifyReply, payload, done) => {
    const meta = (request as DecoratedRequest)[REQ_META];
    if (meta) {
      const durationMs = performance.now() - meta.start;
      const existing = reply.getHeader("server-timing");
      const headers = buildResponseTraceHeaders(meta.span.context, durationMs, existing);
      for (const [k, v] of Object.entries(headers)) {
        reply.header(k, v);
      }
      runWithContext(meta.span.context, () => done(null, payload));
      return;
    }
    done(null, payload);
  });

  fastify.addHook("onResponse", (request: FastifyRequest, reply: FastifyReply, done) => {
    finalizeRequest(request as DecoratedRequest, Number(reply.statusCode ?? 200), false);
    done();
  });

  fastify.addHook("onRequestAbort", (request: FastifyRequest, done) => {
    finalizeRequest(request as DecoratedRequest, undefined, true);
    done();
  });
}

// Non-encapsulated Fastify plugin metadata (equivalent to fastify-plugin without extra npm dep).
const pluginRecord = pwnhubOtelFastifyPlugin as unknown as Record<symbol, unknown>;
pluginRecord[Symbol.for("skip-override")] = true;
pluginRecord[Symbol.for("fastify.display-name")] = "@pwnhub/otel/fastify";
